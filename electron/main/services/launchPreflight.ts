import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import type { LaunchCrashSuspect, LaunchPatchRisk, LaunchPreflight, LaunchUnverified } from '../../../src/types/launchPreflight';
import { getUserDataPath } from '../utils/paths';
import { dismissCrashAdvisory, getCrashAdvisories, refreshCrashAdvisories } from './crashAdvisories';
import { indexPatchChanges, reviewPatchChanges } from './compatibility';
import { isReservedPriorityVpkPath } from './deadlock';
import { foundryBuildDiff, foundryBuildFingerprintKey } from './foundryCatalog';
import { getModMetadata } from './metadata';
import { scanModsReadOnly, type Mod } from './mods';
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

/** Enabled user mods. Locker artifacts are Grimoire-built and are not user choices. */
async function activeMods(deadlockPath: string): Promise<Mod[]> {
    return (await scanModsReadOnly(deadlockPath)).filter(mod => mod.enabled && !isReservedPriorityVpkPath(mod.path));
}

async function crashSuspects(mods: Mod[]): Promise<LaunchCrashSuspect[]> {
    // Pick up a crash dump written moments ago without letting diagnostics stall the launch.
    await waitAtMost(refreshCrashAdvisories(), CRASH_REFRESH_WAIT_MS);
    const enabled = new Set(mods.map(mod => mod.id));
    return getCrashAdvisories()
        .filter(advisory => enabled.has(advisory.modId))
        .map(({ id, modId, modName, entry, crashedAt, gameBuild }) => ({ id, modId, modName, entry, crashedAt, gameBuild }));
}

async function patchRisks(deadlockPath: string, mods: Mod[], buildKey: string): Promise<LaunchPatchRisk[]> {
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
        if (vdataPaths.length || panoramaPaths.length) {
            const key = patchRiskKey(buildKey, mods, mod, [...panoramaPaths, ...vdataPaths]);
            if (acknowledged.has(key)) continue;
            risks.push({ key, modId: mod.id, modName: modName(mod), panoramaPaths: panoramaPaths.slice(0, 20), vdataPaths: vdataPaths.slice(0, 20) });
        }
    }
    return risks;
}

export async function getLaunchPreflight(deadlockPath: string): Promise<LaunchPreflight> {
    const mods = await activeMods(deadlockPath);
    if (mods.length === 0) return { crashSuspects: [], patchRisks: [], unverified: [] };
    const buildKey = await foundryBuildFingerprintKey(deadlockPath).catch(() => '');
    // Without a build there is nothing to compare against. That is unknown, never clear.
    const unverified: LaunchUnverified[] = buildKey ? [] : [{ reason: 'build-unreadable' }];
    return {
        crashSuspects: await crashSuspects(mods),
        patchRisks: buildKey ? await patchRisks(deadlockPath, mods, buildKey) : [],
        unverified,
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
    if (result.crashSuspects.length || result.patchRisks.length || result.unverified.length) throw new Error(LAUNCH_PREFLIGHT_REQUIRED);
}

export function resetLaunchPreflightForTests(): void {
    patchIndex = undefined;
    acks = undefined;
}
