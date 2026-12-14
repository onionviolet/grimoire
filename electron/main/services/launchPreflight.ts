import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import type { LaunchBrokenDependency, LaunchCrashSuspect, LaunchPatchRisk, LaunchPreflight, LaunchUnverified } from '../../../src/types/launchPreflight';
import { getUserDataPath } from '../utils/paths';
import { dismissCrashAdvisory, getCrashAdvisories, refreshCrashAdvisories } from './crashAdvisories';
import { indexPatchChanges, reviewPatchChanges } from './compatibility';
import { getCitadelPath, isReservedPriorityVpkPath } from './deadlock';
import { foundryBuildDiff, foundryBuildFingerprintKey } from './foundryCatalog';
import { getModMetadata } from './metadata';
import { scanModsReadOnly, type Mod } from './mods';
import { panoramaReferences } from './panoramaDependencies';
import { checkOutdatedVdata, outdatedVdataSnapshot } from './vdataCheck';
import { parseVpkDirectoryCached, parseVpkEntryIndex } from './vpk';

/**
 * The modded launch gate. Deadlock loads a broken Panorama layout or game data
 * file, crashes, and Steam then resets the mounts, which sends the player to
 * Verify Files. This gate refuses a launch while an enabled mod is known to
 * have crashed the current build, and asks once per build about mods that the
 * latest update probably broke.
 */

export const LAUNCH_PREFLIGHT_REQUIRED = 'LAUNCH_PREFLIGHT_REQUIRED: Review the mods flagged before launch, then launch again.';

const CRASH_REFRESH_WAIT_MS = 3000;
const VDATA_CHECK_WAIT_MS = 15000;
const MAX_ACKNOWLEDGED = 500;

interface PatchIndex { buildKey: string; index: ReturnType<typeof indexPatchChanges> | null }
interface AckState { buildKey: string; keys: string[] }

let patchIndex: PatchIndex | undefined;
let acks: AckState | undefined;

const ackPath = (): string => join(getUserDataPath(), 'launch-preflight.json');

function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>(done => { timer = setTimeout(done, ms); });
    return Promise.race([work.then(() => undefined, () => undefined), timeout]).finally(() => clearTimeout(timer));
}

function modName(mod: Mod): string {
    return (getModMetadata(mod.metaKey)?.modName ?? mod.name).slice(0, 300);
}

/** Panorama layouts, scripts and styles only. Images survive a game update. */
function isPanoramaCode(path: string): boolean {
    return /^panorama\/(?:layout|scripts|styles)\/.+\.(?:vxml_c|vjs_c|vts_c|vcss_c)$/i.test(path);
}

async function currentPatchIndex(deadlockPath: string, buildKey: string): Promise<PatchIndex['index']> {
    if (patchIndex?.buildKey === buildKey) return patchIndex.index;
    let index: PatchIndex['index'] = null;
    try {
        const diff = await foundryBuildDiff(deadlockPath);
        // The first build Grimoire sees has nothing to compare against.
        // Same-content entries (resized-only) and removed files cannot break a mod's override.
        if (!diff.baseline) index = indexPatchChanges(diff.changes.filter(change => change.kind === 'changed'));
    } catch (error) {
        console.warn('[launch-preflight] Patch comparison skipped:', error instanceof Error ? error.message : error);
    }
    patchIndex = { buildKey, index };
    return index;
}

async function loadAcks(buildKey: string): Promise<AckState> {
    if (acks?.buildKey === buildKey) return acks;
    try {
        const value = JSON.parse(await fs.readFile(ackPath(), 'utf8')) as Partial<AckState>;
        if (value.buildKey === buildKey && Array.isArray(value.keys)) {
            return acks = { buildKey, keys: value.keys.filter((key): key is string => typeof key === 'string').slice(-MAX_ACKNOWLEDGED) };
        }
    } catch { /* Missing or damaged: nothing acknowledged for this build yet. */ }
    // A new game build clears earlier acknowledgements.
    return acks = { buildKey, keys: [] };
}

async function saveAcks(value: AckState): Promise<void> {
    const path = ackPath();
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(`${path}.tmp`, JSON.stringify(value), 'utf8');
    await fs.rename(`${path}.tmp`, path);
}

/** Entries a review depends on: the mod's Panorama code and game data. */
const isReviewedEntry = (path: string): boolean => isPanoramaCode(path) || /\.vdata_c$/i.test(path);

/**
 * Digest of what the finding is about: the flagged entries and every Panorama
 * or game-data entry the mod ships, as the VPK directory records them (path,
 * CRC, size). The directory is read from the file itself, not a cache keyed on
 * size and mtime, so a same-size replacement changes the digest.
 */
function contentDigest(mod: Mod, flagged: string[]): string {
    const index = parseVpkEntryIndex(mod.path);
    const rows = (index ?? []).filter(entry => isReviewedEntry(entry.path))
        .map(entry => `${entry.path.toLowerCase()}:${entry.crc}:${entry.size}`).sort();
    return createHash('sha256').update(JSON.stringify([index ? 'read' : 'unreadable', flagged, rows])).digest('hex');
}

/**
 * Ids of the enabled mods that ship any of the same Panorama or data paths as
 * this mod, in load order, this mod included. Those mods decide which copy of a
 * shared file wins, so their order and membership matter to the finding. A mod
 * with no shared paths does not: enabling unrelated art keeps an acknowledgement.
 */
function overlapOrder(mods: Mod[], mod: Mod): string[] {
    const own = new Set((parseVpkDirectoryCached(mod.path) ?? []).filter(isReviewedEntry).map(path => path.toLowerCase()));
    return mods.filter(other => other === mod
        || (parseVpkDirectoryCached(other.path) ?? []).some(path => own.has(path.toLowerCase()))).map(other => other.id);
}

/**
 * Acknowledgement key. It binds the build, the mod, its file content, the
 * findings and the load order among mods that share its files, so a swapped
 * file, a new finding or a reorder that changes a winner asks again.
 */
function patchRiskKey(buildKey: string, mods: Mod[], mod: Mod, flagged: string[]): string {
    return createHash('sha256')
        .update(JSON.stringify([buildKey, mod.id, mod.size, overlapOrder(mods, mod), contentDigest(mod, flagged)])).digest('hex');
}

interface Scan { mods: Mod[]; providers: Mod[]; disabled: Mod[] }

/**
 * Enabled user mods, plus every enabled package that can supply a file. Locker
 * artifacts are Grimoire-built: they are not user choices and are not reviewed,
 * but a layout they ship still satisfies another mod's include.
 */
async function activeScan(deadlockPath: string): Promise<Scan> {
    const all = await scanModsReadOnly(deadlockPath);
    const providers = all.filter(mod => mod.enabled);
    return { mods: providers.filter(mod => !isReservedPriorityVpkPath(mod.path)), providers, disabled: all.filter(mod => !mod.enabled) };
}

let stock: { buildKey: string; paths: Set<string> | null } | undefined;

/** Entry paths of the current base pack, cached per build. Null: unreadable, so unknown. */
function stockPaths(deadlockPath: string, buildKey: string): Set<string> | null {
    if (stock?.buildKey === buildKey) return stock.paths;
    const index = parseVpkEntryIndex(join(getCitadelPath(deadlockPath), 'pak01_dir.vpk'));
    stock = { buildKey, paths: index ? new Set(index.map(entry => entry.path.toLowerCase())) : null };
    return stock.paths;
}

interface DependencyReview {
    broken: LaunchBrokenDependency[];
    /** Mod id to files a reference cannot find, where the evidence is weaker than a block. */
    probable: Map<string, string[]>;
    unverified: LaunchUnverified[];
}

/**
 * Follows what each reviewed mod's Panorama files load and checks that the
 * current game or an enabled mod provides it. A missing include or script in a
 * file that replaces a base-game file, with no other mod shipping the same path,
 * is confirmed. A missing style import, a file nothing in the base game loads,
 * or a path another mod also ships (so the winner is unknown) is only probable.
 */
async function reviewDependencies(deadlockPath: string, scan: Scan, buildKey: string): Promise<DependencyReview> {
    const review: DependencyReview = { broken: [], probable: new Map(), unverified: [] };
    const withCode = scan.mods.filter(mod => (parseVpkDirectoryCached(mod.path) ?? []).some(isPanoramaCode));
    if (!withCode.length) return review;
    const base = stockPaths(deadlockPath, buildKey);
    if (!base) return { ...review, unverified: [{ reason: 'build-unreadable' }] };
    const shippers = new Map<string, string[]>();
    for (const mod of scan.providers) {
        for (const path of parseVpkDirectoryCached(mod.path) ?? []) {
            const key = path.toLowerCase();
            shippers.set(key, [...(shippers.get(key) ?? []), mod.id]);
        }
    }
    for (const mod of withCode) {
        const refs = await panoramaReferences(mod.path);
        if (!refs) { review.unverified.push({ reason: 'dependencies-unreadable', modId: mod.id, modName: modName(mod) }); continue; }
        for (const ref of refs) {
            if (base.has(ref.to) || shippers.has(ref.to)) continue;
            const replacesBase = base.has(ref.from);
            const shared = (shippers.get(ref.from)?.length ?? 0) > 1;
            if (ref.kind !== 'import' && replacesBase && !shared) {
                const supplier = scan.disabled.find(other => (parseVpkDirectoryCached(other.path) ?? []).some(path => path.toLowerCase() === ref.to));
                review.broken.push({ modId: mod.id, modName: modName(mod), entry: ref.from, missing: ref.to,
                    ...(supplier ? { disabledSupplier: modName(supplier) } : {}) });
            } else {
                review.probable.set(mod.id, [...new Set([...(review.probable.get(mod.id) ?? []), ref.to])].sort());
            }
        }
    }
    review.broken = review.broken.slice(0, 50);
    return review;
}

async function crashSuspects(mods: Mod[]): Promise<LaunchCrashSuspect[]> {
    // Pick up a crash dump written moments ago without letting diagnostics stall the launch.
    await waitAtMost(refreshCrashAdvisories(), CRASH_REFRESH_WAIT_MS);
    const enabled = new Set(mods.map(mod => mod.id));
    return getCrashAdvisories()
        .filter(advisory => enabled.has(advisory.modId))
        .map(({ id, modId, modName, entry, crashedAt, gameBuild }) => ({ id, modId, modName, entry, crashedAt, gameBuild }));
}

async function patchRisks(deadlockPath: string, mods: Mod[], buildKey: string, probable: Map<string, string[]>): Promise<LaunchPatchRisk[]> {
    await waitAtMost(checkOutdatedVdata(deadlockPath, mods.map(mod => mod.path)), VDATA_CHECK_WAIT_MS);
    const index = await currentPatchIndex(deadlockPath, buildKey);
    const acknowledged = new Set((await loadAcks(buildKey)).keys);
    const risks: LaunchPatchRisk[] = [];
    for (const mod of mods) {
        const vdataPaths = (outdatedVdataSnapshot(mod.path) ?? []).map(item => item.entry);
        let panoramaPaths: string[] = [];
        if (index) {
            const review = reviewPatchChanges(parseVpkDirectoryCached(mod.path), index);
            panoramaPaths = [...new Set([...review.changedPaths, ...review.relatedPaths])].filter(isPanoramaCode).sort();
        }
        const missingPaths = probable.get(mod.id) ?? [];
        if (vdataPaths.length || panoramaPaths.length || missingPaths.length) {
            const key = patchRiskKey(buildKey, mods, mod, [...panoramaPaths, ...vdataPaths, ...missingPaths]);
            if (acknowledged.has(key)) continue;
            risks.push({ key, modId: mod.id, modName: modName(mod), panoramaPaths: panoramaPaths.slice(0, 20), vdataPaths: vdataPaths.slice(0, 20),
                missingPaths: missingPaths.slice(0, 20) });
        }
    }
    return risks;
}

export async function getLaunchPreflight(deadlockPath: string): Promise<LaunchPreflight> {
    const scan = await activeScan(deadlockPath);
    if (scan.mods.length === 0) return { crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] };
    const buildKey = await foundryBuildFingerprintKey(deadlockPath).catch(() => '');
    // Without a build there is nothing to compare against. That is unknown, never clear.
    if (!buildKey) return { crashSuspects: await crashSuspects(scan.mods), patchRisks: [], brokenDependencies: [], unverified: [{ reason: 'build-unreadable' }] };
    const dependencies = await reviewDependencies(deadlockPath, scan, buildKey);
    return {
        crashSuspects: await crashSuspects(scan.mods),
        patchRisks: await patchRisks(deadlockPath, scan.mods, buildKey, dependencies.probable),
        brokenDependencies: dependencies.broken,
        unverified: dependencies.unverified,
    };
}

/** Launch anyway. Only findings the gate reports right now can be acknowledged. */
export async function acknowledgeLaunchPreflight(
    deadlockPath: string,
    selection: { crashSuspectIds: string[]; patchRiskKeys: string[] },
): Promise<LaunchPreflight> {
    const current = await getLaunchPreflight(deadlockPath);
    for (const suspect of current.crashSuspects) {
        if (selection.crashSuspectIds.includes(suspect.id)) await dismissCrashAdvisory(suspect.id);
    }
    const keys = current.patchRisks.map(risk => risk.key).filter(key => selection.patchRiskKeys.includes(key));
    if (keys.length) {
        const buildKey = await foundryBuildFingerprintKey(deadlockPath);
        const state = await loadAcks(buildKey);
        state.keys = [...new Set([...state.keys, ...keys])].slice(-MAX_ACKNOWLEDGED);
        await saveAcks(state).catch(error => console.warn('[launch-preflight] Could not save acknowledgement:', error));
    }
    return getLaunchPreflight(deadlockPath);
}

/** The main-process half of the gate. The renderer reviews first, so this only trips on a stale review. */
export async function assertLaunchPreflightClear(deadlockPath: string): Promise<void> {
    const result = await getLaunchPreflight(deadlockPath);
    if (result.crashSuspects.length || result.patchRisks.length || result.brokenDependencies.length || result.unverified.length) throw new Error(LAUNCH_PREFLIGHT_REQUIRED);
}

export const LAUNCH_CONFIRMED_BREAK = 'LAUNCH_CONFIRMED_BREAK: A mod needs a file that nothing provides. Disable it or restore the file, then try again.';

/**
 * The part of the gate a one-launch trial keeps. A trial exists to try a suspect,
 * so it skips the review of probable risks, but a confirmed missing file in the
 * staged set cannot teach anything: stop before process creation and restore.
 */
export async function assertNoConfirmedBreak(deadlockPath: string): Promise<void> {
    const scan = await activeScan(deadlockPath);
    if (scan.mods.length === 0) return;
    const buildKey = await foundryBuildFingerprintKey(deadlockPath).catch(() => '');
    if (!buildKey) return;
    if ((await reviewDependencies(deadlockPath, scan, buildKey)).broken.length) throw new Error(LAUNCH_CONFIRMED_BREAK);
}

export function resetLaunchPreflightForTests(): void {
    patchIndex = undefined;
    acks = undefined;
    stock = undefined;
}
