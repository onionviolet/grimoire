import { app } from 'electron';
import { createHash } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { compatibilityFindingsSchema, compatibilityBatchSchema, type CompatibilityReview, type CompatibilityRepairResult } from '../../../src/lib/modCompatibility';
import { getCitadelPath, metaKeyFor } from './deadlock';
import { assertCanMoveLoadedGameMod, syncRunningGameModSnapshotFromMods } from './gameSessionMods';
import { freezeLegacyVpkIndexes } from './imprintMods';
import { getModMetadata, setModMetadataWithHash } from './metadata';
import { runVpkmergeStdout } from './modMerger';
import { runExclusiveModMutation, scanMods } from './mods';
import { copyVpkWithout } from './nativeVpk';
import { assertVpkSafety, carryVpkSafety, moveSafetySnapshot } from './modSafety';
import { modTempPath } from './modTemps';
import { retargetProfileModSha } from './profiles';
import { findChunkSiblingNames, parseVpkDirectoriesAsync, parseVpkEntryIndex, parseVpkEntryStats, type VpkEntryIndex } from './vpk';

/** Any competing animation provider makes rig repair uncertain. Data repairs
 * remain available. Scan again under the mutation lock rather than trusting UI. */
export async function hasOtherAnimationOverrides(modPaths: string[], targetPath: string): Promise<boolean> {
    const trees = await parseVpkDirectoriesAsync(modPaths.filter((path) => path !== targetPath));
    return [...trees.values()].some((paths) => (paths === null || paths.some((path) => /\.(?:vnmskel|vnmclip|vnmgraph|vanmgrph|vanim|vagrp)_c$/i.test(path))));
}

const SKELETON = /\.vnmskel_c$/i;
const ANIMATION = /\.(?:vnmclip|vnmgraph|vanmgrph|vanim|vagrp)_c$/i;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1).toLowerCase();

/**
 * Skeletons a skin ships that differ from the installed game's and that nothing
 * needs. The game's own clips are made for the game's skeleton, so an older copy
 * can bend the hero. A mod with its own clips or graphs beside the skeleton was
 * built as a set and is left alone, and so is one another mod animates.
 */
export function replaceableSkeletons(mod: VpkEntryIndex[], game: ReadonlyMap<string, VpkEntryIndex>, others: string[]): string[] {
    const animated = [...mod.map(entry => entry.path), ...others].filter(path => ANIMATION.test(path)).map(path => path.toLowerCase());
    const otherSkeletons = new Set(others.filter(path => SKELETON.test(path)).map(path => path.toLowerCase()));
    return mod.filter(entry => {
        if (!SKELETON.test(entry.path)) return false;
        const path = entry.path.toLowerCase();
        const stock = game.get(path);
        return !!stock && stock.crc !== entry.crc && !otherSkeletons.has(path)
            && !animated.some(other => other.startsWith(folderOf(path)));
    }).map(entry => entry.path);
}

function gameEntries(deadlockPath: string): Map<string, VpkEntryIndex> {
    const entries = parseVpkEntryIndex(join(getCitadelPath(deadlockPath), 'pak01_dir.vpk'));
    if (!entries) throw new Error('The game files could not be read.');
    return new Map(entries.filter(entry => SKELETON.test(entry.path)).map(entry => [entry.path.toLowerCase(), entry]));
}

export async function fileHash(path: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(path)) hash.update(bytes);
    return hash.digest('hex');
}

export async function buildCompatibilityRepair(base: string, source: string, staged: string, overrides: boolean) {
    return compatibilityFindingsSchema.parse(JSON.parse(await runVpkmergeStdout([
        'compatibility', 'heal', '--base', base,
        '--output', staged, '--json', ...(overrides ? ['--animation-overrides'] : []), source,
    ])));
}

/** Issued only by the main-process review queue. Never accept paths or hashes over IPC. */
export interface ReviewedRepair {
    sourceHash: string;
    resultHash: string;
    sound?: { staged: string; entry: string };
    validate: (path: string) => Promise<void>;
}

/** Remove a skin's outdated skeleton so the game's own is used. Same backup and checks as any repair. */
export function applyGameSkeleton(deadlockPath: string, modId: string): Promise<CompatibilityRepairResult> {
    return repairModCompatibility(deadlockPath, modId, undefined, true);
}

export function repairModCompatibility(deadlockPath: string, modId: string, approved?: ReviewedRepair, gameSkeleton = false): Promise<CompatibilityRepairResult> {
    return runExclusiveModMutation(async () => {
        const installed = await scanMods(deadlockPath);
        const mod = installed.find((entry) => entry.id === modId);
        if (!mod) throw new Error(`Mod not found: ${modId}`);
        await approved?.validate(mod.path);
        await syncRunningGameModSnapshotFromMods(installed);
        assertCanMoveLoadedGameMod(mod);
        freezeLegacyVpkIndexes(installed);
        if (findChunkSiblingNames(mod.fileName, await fs.readdir(dirname(mod.path))).length > 0) {
            throw new Error('Split archives must be combined before repairing them.');
        }
        const overrides = await hasOtherAnimationOverrides(installed.filter((entry) => entry.enabled).map((entry) => entry.path), mod.path);
        const base = join(getCitadelPath(deadlockPath), 'pak01_dir.vpk');
        const baseStamp = await fs.stat(base);
        const staged = modTempPath(dirname(mod.path), 'compatibility');
        const originalHash = await fileHash(mod.path);
        try {
            if (approved && originalHash !== approved.sourceHash) throw new Error('The selected mod changed.');
            // Rebuild compatibility edits from current game data (including loose files).
            // Sound edits use the exact temporary VPK the player heard.
            let removed: string[] = [];
            if (gameSkeleton) {
                const others = await parseVpkDirectoriesAsync(installed.filter((entry) => entry.enabled && entry.path !== mod.path).map((entry) => entry.path));
                if ([...others.values()].includes(null)) throw new Error('Another enabled mod could not be read, so this cannot be checked.');
                removed = replaceableSkeletons(parseVpkEntryIndex(mod.path) ?? [], gameEntries(deadlockPath), [...others.values()].flatMap((paths) => paths ?? []));
                if (removed.length === 0) return { kind: 'unchanged' };
                await copyVpkWithout(mod.path, staged, new Set(removed));
            }
            const reports = gameSkeleton
                ? removed.map((entry) => ({ status: 'repairable', entry }))
                : approved?.sound
                ? await fs.copyFile(approved.sound.staged, staged, constants.COPYFILE_EXCL).then(() => [
                    { status: 'repairable', entry: approved.sound!.entry },
                ])
                : await buildCompatibilityRepair(base, mod.path, staged, overrides);
            const currentBase = await fs.stat(base);
            if (currentBase.size !== baseStamp.size || currentBase.mtimeMs !== baseStamp.mtimeMs) throw new Error('Deadlock updated during the repair. Try again.');
            const repaired = reports.filter((report) => report.status === 'repairable');
            if (repaired.length === 0) return { kind: 'unchanged' };
            const before = parseVpkEntryStats(mod.path);
            const after = parseVpkEntryStats(staged);
            if (!before || !after) throw new Error('Cannot verify the repaired archive.');
            const changed = new Set(repaired.map((report) => report.entry.toLowerCase()));
            const sizes = new Map(after.map((entry) => [entry.path.toLowerCase(), entry.size]));
            const gone = new Set(removed.map((entry) => entry.toLowerCase()));
            const kept = before.filter((entry) => !gone.has(entry.path.toLowerCase()));
            if (sizes.size !== new Set(kept.map((entry) => entry.path.toLowerCase())).size
                || kept.some((entry) => !sizes.has(entry.path.toLowerCase()) || (!changed.has(entry.path.toLowerCase()) && sizes.get(entry.path.toLowerCase()) !== entry.size))) {
                throw new Error('The repaired archive changed unrelated files.');
            }
            if (await carryVpkSafety([mod.path], staged) === 'differs') await assertVpkSafety(staged, { name: mod.name });
            if (await fileHash(mod.path) !== originalHash) throw new Error('The mod changed during repair. Try again.');
            const folder = join(app.getPath('userData'), 'mod-repair-backups');
            await fs.mkdir(folder, { recursive: true });
            const backupPath = join(folder, `${originalHash}.vpk`);
            try {
                await fs.copyFile(mod.path, backupPath, constants.COPYFILE_EXCL);
            } catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
                if (await fileHash(backupPath) !== originalHash) throw new Error('The saved backup is damaged.', { cause: error });
            }
            if (await fileHash(backupPath) !== originalHash || await fileHash(mod.path) !== originalHash) {
                throw new Error('The mod changed while its backup was being saved. Try again.');
            }
            const repairedHash = await fileHash(staged);
            if (approved) {
                if (repairedHash !== approved.resultHash) throw new Error('The reviewed output changed.');
                await approved.validate(mod.path);
            }
            const metaKey = metaKeyFor(mod.path);
            const previous = getModMetadata(metaKey);
            const previousSha = previous?.sha256 ?? originalHash;
            const prior = previous?.compatibilityRepair;
            const compatibilityRepair = {
                original: prior?.repaired === originalHash && prior.gameSize === baseStamp.size && prior.gameMtime === baseStamp.mtimeMs
                    ? prior.original : originalHash,
                repaired: repairedHash,
                gameSize: baseStamp.size,
                gameMtime: baseStamp.mtimeMs,
            };
            let replacementSha: string | undefined;
            let retargetStarted = false;
            await fs.rename(staged, mod.path);
            try {
                await setModMetadataWithHash(metaKey, { compatibilityRepair }, mod.path);
                replacementSha = getModMetadata(metaKey)?.sha256;
                retargetStarted = true;
                retargetProfileModSha(previousSha, replacementSha);
                moveSafetySnapshot(staged, mod.path);
                return { kind: 'repaired', count: changed.size, backupPath };
            } catch (error) {
                try {
                    await fs.copyFile(backupPath, mod.path);
                    await setModMetadataWithHash(metaKey, { compatibilityRepair: previous?.compatibilityRepair }, mod.path);
                    if (retargetStarted && replacementSha) retargetProfileModSha(replacementSha, previousSha);
                } catch (rollbackError) {
                    throw new AggregateError([error, rollbackError], `Repair could not finish. The original backup is saved at ${backupPath}`, { cause: rollbackError });
                }
                throw new Error('The repair could not be saved. The original mod was restored.', { cause: error });
            }
        } finally {
            await fs.rm(staged, { force: true });
        }
    }, { healPath: deadlockPath });
}

/** Read-only review. Re-run for every open so order, selection and external
 * changes cannot reuse a plan from an earlier library state. */
export async function reviewModCompatibility(deadlockPath: string): Promise<CompatibilityReview[]> {
    const mods = (await scanMods(deadlockPath)).filter((mod) => mod.enabled);
    const trees = await parseVpkDirectoriesAsync(mods.map((mod) => mod.path));
    const animations = new Set([...trees].filter(([, entries]) => (entries === null || entries.some((path) => /\.(?:vnmskel|vnmclip|vnmgraph|vanmgrph|vanim|vagrp)_c$/i.test(path)))).map(([path]) => path));
    const output: CompatibilityReview[] = [];
    let game: Map<string, VpkEntryIndex> | undefined;
    const unreadable = [...trees.values()].includes(null);
    const replaced = (mod: (typeof mods)[number]): string[] => {
        if (unreadable || !trees.get(mod.path)?.some((path) => SKELETON.test(path))) return [];
        game ??= gameEntries(deadlockPath);
        const others = mods.filter((other) => other.path !== mod.path).flatMap((other) => trees.get(other.path) ?? []);
        return replaceableSkeletons(parseVpkEntryIndex(mod.path) ?? [], game, others);
    };
    for (const overrides of [false, true]) {
        const targets = mods.filter((mod) => [...animations].some((path) => path !== mod.path) === overrides);
        for (let i = 0; i < targets.length; i += 40) {
            const batch = targets.slice(i, i + 40);
            const results = compatibilityBatchSchema.parse(JSON.parse(await runVpkmergeStdout([
                'compatibility', 'check', '--base', join(getCitadelPath(deadlockPath), 'pak01_dir.vpk'),
                '--json', ...(overrides ? ['--animation-overrides'] : []), ...batch.map((mod) => mod.path),
            ])));
            for (const mod of batch) {
                const result = results.find((entry) => entry.mod === mod.path);
                if (!result) throw new Error('The repair check returned an incomplete report.');
                if ('reports' in result) {
                    // Prefer the engine's own repair where it has one.
                    const declined = new Set(result.reports.filter((finding) => finding.kind === 'skeleton' && finding.status === 'unsupported').map((finding) => finding.entry.toLowerCase()));
                    const replacedSkeletons = declined.size ? replaced(mod).filter((path) => declined.has(path.toLowerCase())) : [];
                    output.push({ kind: 'checked', modId: mod.id, findings: result.reports, ...(replacedSkeletons.length ? { replacedSkeletons } : {}) });
                } else output.push({ kind: 'failed', modId: mod.id, error: result.error });
            }
        }
    }
    return output;
}
