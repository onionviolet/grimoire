import { createHash } from 'crypto';
import { existsSync, promises as fs } from 'fs';
import { basename, dirname, join } from 'path';
import { setImmediate as yieldToEventLoop } from 'timers/promises';
import { buildAssetClaimsIndex, type AssetClaimsIndex } from '../../../src/lib/assetClaims';
import type { LaunchBrokenDependency, LaunchCrashSuspect, LaunchPatchRisk, LaunchPreflight, LaunchUnverified, PanoramaUpdateNotice } from '../../../src/types/launchPreflight';
import { getUserDataPath } from '../utils/paths';
import { dismissCrashAdvisory, getCrashAdvisories, refreshCrashAdvisories } from './crashAdvisories';
import { indexPatchChanges, reviewPatchChanges } from './compatibility';
import { getCitadelPath, isReservedPriorityVpkPath } from './deadlock';
import { foundryBuildDiff, foundryBuildFingerprintKey } from './foundryCatalog';
import { managedMounts } from './gameinfoSearchPaths';
import { getModMetadata } from './metadata';
import { scanModsReadOnly, type Mod } from './mods';
import { doubleStyleLoads, entryReferences, panelTypeNamedIn, type PanoramaPanelUse, panoramaPanelUses, type PanoramaReference, panoramaReferences, vpkmergeProblem } from './panoramaDependencies';
import { checkOutdatedVdata, outdatedVdataSnapshot, staleModelsSnapshot, vdataCheckState } from './vdataCheck';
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

interface Scan { mods: Mod[]; providers: Mod[]; disabled: Mod[]; claims: AssetClaimsIndex }

/**
 * Enabled user mods, plus every enabled package that can supply a file. Locker
 * artifacts are Grimoire-built: they are not user choices and are not reviewed,
 * but a layout they ship still satisfies another mod's include.
 */
export async function activeScan(deadlockPath: string): Promise<Scan> {
    const all = await scanModsReadOnly(deadlockPath);
    const content = await fs.readFile(join(getCitadelPath(deadlockPath), 'gameinfo.gi'), 'utf8').catch(() => null);
    const roots = managedMounts(content);
    const rank = (mod: Mod) => roots.indexOf(`citadel/${basename(dirname(mod.path)).toLowerCase()}`);
    // Keep the conservative scan for stock, missing or unreadable configs.
    // Stable sort preserves the scanner's pak order within each mounted root.
    const providers = all.filter(mod => mod.enabled && (!roots.length || rank(mod) >= 0));
    if (roots.length) providers.sort((a, b) => rank(a) - rank(b));
    // Position in that order is the priority, so the one written-down rule,
    // "lowest enabled priority wins", picks the copy of a shared file that loads.
    // Engine mount order itself is Grimoire's model, not observed in game here.
    const claims = buildAssetClaimsIndex([], providers.map((mod, index) => ({ id: mod.id, enabled: true, priority: index,
        entries: parseVpkDirectoryCached(mod.path) ?? [] })));
    return { mods: providers.filter(mod => !isReservedPriorityVpkPath(mod.path)), providers, disabled: all.filter(mod => !mod.enabled), claims };
}

/** True when this mod's copy of a path is not the one the game loads, because another enabled mod outranks it. */
function masked(scan: Scan, mod: Mod, path: string): boolean {
    const winner = scan.claims.winnerOf(path);
    return winner !== null && winner !== mod.id;
}

interface StockIndex { paths: Set<string>; citadel: Set<string> }
let stock: { buildKey: string; root: string; index: StockIndex } | undefined;

/** Keep the provider for each stock path. An empty decoded file is not a reason to try a lower mount. */
function stockPaths(deadlockPath: string, buildKey: string): StockIndex | null {
    if (stock?.buildKey === buildKey && stock.root === deadlockPath) return stock.index;
    const entries = parseVpkEntryIndex(join(getCitadelPath(deadlockPath), 'pak01_dir.vpk'));
    const corePath = join(deadlockPath, 'game', 'core', 'pak01_dir.vpk');
    const core = existsSync(corePath) ? parseVpkEntryIndex(corePath) : [];
    if (!entries || !core) return null;
    const citadel = new Set(entries.map(entry => entry.path.toLowerCase()));
    const paths = new Set(citadel);
    for (const entry of core) paths.add(entry.path.toLowerCase());
    stock = { buildKey, root: deadlockPath, index: { paths, citadel } };
    return stock.index;
}

interface GameBinaries { buildKey: string; root: string; binaries: Buffer[]; named: Map<string, boolean> }
let gameBinaries: GameBinaries | undefined;

/**
 * The binaries that register Panorama panel types, cached per build. Null when
 * the registration files are unavailable. Retry failures on the next review.
 */
async function panelTypeBinaries(deadlockPath: string, buildKey: string): Promise<GameBinaries | null> {
    if (gameBinaries?.buildKey === buildKey && gameBinaries.root === deadlockPath) return gameBinaries;
    const paths = [join(getCitadelPath(deadlockPath), 'bin', 'win64', 'client.dll'),
        join(deadlockPath, 'game', 'bin', 'win64', 'panorama.dll'), join(deadlockPath, 'game', 'bin', 'win64', 'panoramauiclient.dll')];
    try {
        const binaries = await Promise.all(paths.map(path => fs.readFile(path)));
        if (binaries.some(binary => !binary.length)) return null;
        return gameBinaries = { buildKey, root: deadlockPath, binaries, named: new Map() };
    } catch { return null; }
}

/**
 * Whether the game names each type. One lookup scans about 70 MB and a HUD mod
 * uses over a hundred types, so searching them in one go froze the app for more
 * than a second on each of a launch's three reviews. Answers are kept for the
 * build, and the event loop runs between lookups.
 */
async function lookUpPanelTypes(types: Iterable<string>, { binaries, named }: GameBinaries): Promise<ReadonlyMap<string, boolean>> {
    for (const type of new Set(types)) {
        if (named.has(type)) continue;
        named.set(type, panelTypeNamedIn(type, binaries));
        await yieldToEventLoop();
    }
    return named;
}

// Steam AppState bits (appmanifest StateFlags). 4 alone is a ready install; 64 (running) is not a problem.
const STEAM_UPDATE_REQUIRED = 2, STEAM_FILES_MISSING = 32, STEAM_FILES_CORRUPT = 128;
const STEAM_BUSY = 256 | 512 | 1024 | 0x20000 | 0x40000 | 0x80000 | 0x100000 | 0x200000 | 0x400000;

/**
 * Steam's own record of the install. After the December 14 crash Steam set
 * StateFlags to 132 (files corrupt): the next modded launch would run a verify
 * that resets gameinfo.gi, or start mods against files Steam is about to
 * replace. Null when the manifest cannot be read (another layout): no finding.
 */
export async function steamInstallPending(deadlockPath: string): Promise<'damaged' | 'update' | 'busy' | null> {
    let text: string;
    try { text = await fs.readFile(join(deadlockPath, '..', '..', 'appmanifest_1422450.acf'), 'utf8'); } catch { return null; }
    const match = /"StateFlags"\s+"(\d+)"/.exec(text);
    if (!match) return null;
    const flags = Number(match[1]);
    if (flags & (STEAM_FILES_CORRUPT | STEAM_FILES_MISSING)) return 'damaged';
    if (flags & STEAM_UPDATE_REQUIRED) return 'update';
    if (flags & STEAM_BUSY) return 'busy';
    return null;
}

/** The layout the game cannot start without: when it fails to load, Deadlock stops at startup. */
const REQUIRED_LAYOUT = 'panorama/layout/hud.vxml_c';

/**
 * Style files hud.xml reaches through its includes and their @imports, each
 * followed in the copy that loads: a mod's winning copy, otherwise the base
 * game's, read entry by entry (a few seconds once per build, then cached). If
 * a read fails, retain known dependencies and report the incomplete walk.
 */
async function hudStyleChain(deadlockPath: string, scan: Scan, base: StockIndex, winners: PanoramaReference[], unverified: LaunchUnverified[]): Promise<Set<string>> {
    const modRefs = new Map<string, PanoramaReference[]>();
    for (const ref of winners) modRefs.set(ref.from, [...(modRefs.get(ref.from) ?? []), ref]);
    const citadel = join(getCitadelPath(deadlockPath), 'pak01_dir.vpk');
    const core = join(deadlockPath, 'game', 'core', 'pak01_dir.vpk');
    const chain = new Set([REQUIRED_LAYOUT]);
    let frontier = [REQUIRED_LAYOUT];
    while (frontier.length) {
        const fromBase = frontier.filter(file => !scan.claims.winnerOf(file) && base.paths.has(file));
        const primary = fromBase.filter(file => base.citadel.has(file));
        const secondary = fromBase.filter(file => !base.citadel.has(file));
        const inCitadel = primary.length ? await entryReferences(citadel, primary) : [];
        const inCore = secondary.length ? await entryReferences(core, secondary) : [];
        if ((!inCitadel || !inCore) && !unverified.some(item => item.reason === 'hud-incomplete')) {
            unverified.push({ reason: 'hud-incomplete' });
        }
        const baseRefs = [...(inCitadel ?? []), ...(inCore ?? [])];
        const next: string[] = [];
        for (const file of frontier) {
            const refs = scan.claims.winnerOf(file) ? modRefs.get(file) ?? [] : baseRefs.filter(ref => ref.from === file);
            for (const ref of refs) {
                if ((ref.kind === 'include' || ref.kind === 'import') && ref.to.endsWith('.vcss_c') && !chain.has(ref.to)) {
                    chain.add(ref.to);
                    next.push(ref.to);
                }
            }
        }
        frontier = next;
    }
    return chain;
}

/** A loose file under citadel/ or core/ also satisfies a load (both are Game search paths). */
function looseFile(deadlockPath: string, path: string): boolean {
    return existsSync(join(getCitadelPath(deadlockPath), path)) || existsSync(join(deadlockPath, 'game', 'core', path));
}

interface DependencyReview {
    broken: LaunchBrokenDependency[];
    /** Mod id to files a reference cannot find, where the evidence is weaker than a block. */
    probable: Map<string, string[]>;
    unverified: LaunchUnverified[];
    /** Mods whose Panorama files could not be decoded. Turned into findings once the reader itself is checked. */
    unreadable: Mod[];
}

/**
 * Follows what each reviewed mod's Panorama files load and checks that the
 * current game (citadel and core packs, loose files) or an enabled mod provides
 * it. Only the copy of a file that wins load order is judged: a mod whose
 * layout another enabled mod outranks never has that layout loaded, so its
 * references cannot break anything. A missing include or script in a winning
 * file that replaces a base-game file is confirmed, and the finding names the
 * mods it outranks. A base-game layout whose nested style imports a file the
 * layout already includes is confirmed too: Deadlock rejects that import and
 * the layout fails. Inside hud.xml's style chain any failed include, import or
 * self-import is confirmed, because one failure there stops the game at
 * startup. Elsewhere a missing style import, tooltip layout or particle, or a
 * file nothing in the base game loads, is only probable.
 */
async function reviewDependencies(deadlockPath: string, scan: Scan, buildKey: string): Promise<DependencyReview> {
    const review: DependencyReview = { broken: [], probable: new Map(), unverified: [], unreadable: [] };
    const withCode = scan.mods.filter(mod => {
        const paths = parseVpkDirectoryCached(mod.path);
        if (!paths) review.unreadable.push(mod);
        return paths?.some(isPanoramaCode);
    });
    if (!withCode.length) return review;
    const index = stockPaths(deadlockPath, buildKey);
    if (!index) return { ...review, unverified: [{ reason: 'build-unreadable' }] };
    const base = index.paths;
    const names = new Map(scan.providers.map(mod => [mod.id, modName(mod)]));
    const winners: PanoramaReference[] = [];
    const sources = new Map<string, Mod>();
    for (const mod of withCode) {
        const refs = await panoramaReferences(mod.path, (parseVpkDirectoryCached(mod.path) ?? []).filter(path => isPanoramaCode(path) && !masked(scan, mod, path)));
        if (!refs) { review.unreadable.push(mod); continue; }
        for (const ref of refs) {
            if (masked(scan, mod, ref.from)) continue;
            winners.push(ref);
            sources.set(ref.from, mod);
        }
    }
    const chain = await hudStyleChain(deadlockPath, scan, index, winners, review.unverified);
    for (const ref of winners) {
        const mod = sources.get(ref.from)!;
        const resolved = base.has(ref.to) || scan.claims.winnerOf(ref.to) || looseFile(deadlockPath, ref.to);
        if (resolved && ref.kind !== 'self') continue;
        // In the HUD's style chain a failed include or import fails hud.xml, and the game stops at startup
        // (2026-12-14: "Unable to @import style file" in hud.css, then "Failed to add include" in hud.xml).
        const inChain = chain.has(ref.from) && ref.kind !== 'layout' && ref.kind !== 'particle';
        if (inChain || ((ref.kind === 'include' || ref.kind === 'script') && base.has(ref.from))) {
            const supplier = ref.kind === 'self' ? undefined
                : scan.disabled.find(other => (parseVpkDirectoryCached(other.path) ?? []).some(path => path.toLowerCase() === ref.to));
            const outranks = (scan.claims.byPath.get(ref.from)?.enabledClaimants ?? []).filter(id => id !== mod.id).map(id => names.get(id) ?? id);
            review.broken.push({ modId: mod.id, modName: modName(mod), entry: ref.from, missing: ref.to,
                ...(supplier ? { disabledSupplier: modName(supplier) } : {}), ...(outranks.length ? { outranks } : {}) });
        } else {
            review.probable.set(mod.id, [...new Set([...(review.probable.get(mod.id) ?? []), ref.to])].sort());
        }
    }
    // A layout, its stylesheet and a nested import can come from different packs.
    // Attribute the failure to the pack supplying the second import.
    for (const twice of doubleStyleLoads(winners)) {
        const mod = sources.get(twice.via)!;
        if (twice.includedFirst && base.has(twice.layout)) {
            review.broken.push({ modId: mod.id, modName: modName(mod), entry: twice.via, missing: twice.style, doubleLoadLayout: twice.layout });
        } else {
            review.probable.set(mod.id, [...new Set([...(review.probable.get(mod.id) ?? []), twice.style])].sort());
        }
    }
    // A panel type the game no longer defines. Below the layout's top panel the engine builds each element by type
    // name, and an unknown one fails the layout ("Unrecognized panel type"); in the HUD that stops the game.
    const uses: Array<[Mod, PanoramaPanelUse]> = [];
    for (const mod of withCode) {
        if (review.unreadable.includes(mod)) continue;
        const panels = await panoramaPanelUses(mod.path);
        if (!panels) { review.unreadable.push(mod); continue; }
        for (const use of panels) if (!masked(scan, mod, use.from)) uses.push([mod, use]);
    }
    const needsTypes = uses.some(([, use]) => !use.root && base.has(use.from));
    const binaries = needsTypes ? await panelTypeBinaries(deadlockPath, buildKey) : null;
    if (needsTypes && !binaries) review.unverified.push({ reason: 'panels-incomplete' });
    if (binaries) {
        const defined = new Set(uses.filter(([, use]) => use.root).map(([, use]) => use.type));
        const named = await lookUpPanelTypes(uses.filter(([, use]) => !use.root && base.has(use.from) && !defined.has(use.type)).map(([, use]) => use.type), binaries);
        const known = (type: string) => defined.has(type) || named.get(type) === true;
        const reported = new Set<string>();
        for (const [mod, use] of uses) {
            if (use.root || !base.has(use.from) || known(use.type) || reported.has(`${use.from}|${use.type}`)) continue;
            reported.add(`${use.from}|${use.type}`);
            if (use.from === REQUIRED_LAYOUT) {
                review.broken.push({ modId: mod.id, modName: modName(mod), entry: use.from, missing: use.type, unknownPanelType: { line: use.line } });
            } else {
                review.probable.set(mod.id, [...new Set([...(review.probable.get(mod.id) ?? []), `${use.from} (${use.type})`])].sort());
            }
        }
    }
    review.broken = review.broken.slice(0, 50);
    return review;
}

/** Entries the game-data and hero-model check reads. A mod with neither needs no result from it. */
const needsDataCheck = (path: string): boolean => /\.vdata_c$/i.test(path) || /^models\/.+\.vmdl_c$/i.test(path);

/**
 * Unknowns from the readers, reported once. If vpkmerge itself does not run,
 * every decode and data check failed for the same reason: one finding with the
 * tool's error, not a defect blamed on each mod. Otherwise each mod that could
 * not be read or checked is named, so it can be disabled.
 */
async function readerFindings(undecodable: Mod[], unchecked: Mod[]): Promise<LaunchUnverified[]> {
    if (!undecodable.length && !unchecked.length) return [];
    const problem = await vpkmergeProblem();
    if (problem) return [{ reason: 'reader-unavailable', detail: problem }];
    return [
        ...undecodable.map(mod => ({ reason: 'dependencies-unreadable' as const, modId: mod.id, modName: modName(mod) })),
        ...unchecked.filter(mod => !undecodable.includes(mod)).map(mod => ({ reason: 'data-check-incomplete' as const, modId: mod.id, modName: modName(mod) })),
    ];
}

async function crashSuspects(scan: Scan): Promise<LaunchCrashSuspect[]> {
    // Pick up a crash dump written moments ago without letting diagnostics stall the launch.
    await waitAtMost(refreshCrashAdvisories(), CRASH_REFRESH_WAIT_MS);
    const enabled = new Map(scan.mods.map(mod => [mod.id, mod]));
    // Advisories already require the current build and the same file content. Confirmed adds a launch-recorded mod set
    // and a copy of the crashed file that wins load order: the December 12 HUD crash was exactly this, and launching
    // it again only repeats the crash.
    return getCrashAdvisories()
        .filter(advisory => advisory.kind === 'crash' && enabled.has(advisory.modId))
        .map(({ id, modId, modName, entry, crashedAt, gameBuild, attribution }) => ({ id, modId, modName, entry, crashedAt, gameBuild, attribution,
            confirmed: attribution === 'recorded' && !masked(scan, enabled.get(modId)!, entry) }));
}

interface PatchReview { risks: LaunchPatchRisk[]; unchecked: Mod[] }

async function patchRisks(deadlockPath: string, scan: Scan, buildKey: string, probable: Map<string, string[]>): Promise<PatchReview> {
    const mods = scan.mods;
    await waitAtMost(checkOutdatedVdata(deadlockPath, mods.map(mod => mod.path), { retryFailed: true }), VDATA_CHECK_WAIT_MS);
    const index = await currentPatchIndex(deadlockPath, buildKey);
    const acknowledged = new Set((await loadAcks(buildKey)).keys);
    const risks: LaunchPatchRisk[] = [];
    const unchecked: Mod[] = [];
    // A finding about a file this mod ships but does not win is about a copy the game never loads.
    const loads = (mod: Mod) => (path: string) => !masked(scan, mod, path);
    for (const mod of mods) {
        if (vdataCheckState(mod.path) !== 'done' && (parseVpkDirectoryCached(mod.path) ?? []).some(needsDataCheck)) unchecked.push(mod);
        const vdataPaths = (outdatedVdataSnapshot(mod.path) ?? []).map(item => item.entry).filter(loads(mod));
        const modelPaths = (staleModelsSnapshot(mod.path) ?? []).map(item => item.entry).filter(loads(mod)).sort();
        let panoramaPaths: string[] = [];
        if (index) {
            const review = reviewPatchChanges(parseVpkDirectoryCached(mod.path), index);
            panoramaPaths = [...new Set([...review.changedPaths, ...review.relatedPaths])].filter(isPanoramaCode).filter(loads(mod)).sort();
        }
        const missingPaths = probable.get(mod.id) ?? [];
        if (vdataPaths.length || panoramaPaths.length || missingPaths.length || modelPaths.length) {
            const key = patchRiskKey(buildKey, mods, mod, [...panoramaPaths, ...vdataPaths, ...missingPaths, ...modelPaths]);
            if (acknowledged.has(key)) continue;
            risks.push({ key, modId: mod.id, modName: modName(mod), panoramaPaths: panoramaPaths.slice(0, 20), vdataPaths: vdataPaths.slice(0, 20),
                missingPaths: missingPaths.slice(0, 20), ...(modelPaths.length ? { modelPaths: modelPaths.slice(0, 20) } : {}) });
        }
    }
    return { risks, unchecked };
}

export async function getLaunchPreflight(deadlockPath: string): Promise<LaunchPreflight> {
    const scan = await activeScan(deadlockPath);
    if (scan.mods.length === 0) return { crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] };
    const steam = await steamInstallPending(deadlockPath);
    const pending: LaunchUnverified[] = steam ? [{ reason: 'steam-install-pending', detail: steam }] : [];
    const buildKey = await foundryBuildFingerprintKey(deadlockPath).catch(() => '');
    // Without a build there is nothing to compare against. That is unknown, never clear.
    if (!buildKey) return { crashSuspects: await crashSuspects(scan), patchRisks: [], brokenDependencies: [], unverified: [...pending, { reason: 'build-unreadable' }] };
    const dependencies = await reviewDependencies(deadlockPath, scan, buildKey);
    const patch = await patchRisks(deadlockPath, scan, buildKey, dependencies.probable);
    return {
        crashSuspects: await crashSuspects(scan),
        patchRisks: patch.risks,
        brokenDependencies: dependencies.broken,
        unverified: [...pending, ...dependencies.unverified, ...await readerFindings(dependencies.unreadable, patch.unchecked)],
    };
}

/** The promise is kept, so callers that overlap share one review. */
let updateNotice: { signature: string; notice: Promise<PanoramaUpdateNotice> } | undefined;

async function reviewPanoramaUpdate(deadlockPath: string, build: string, older: Set<string>): Promise<PanoramaUpdateNotice> {
    const review = await getLaunchPreflight(deadlockPath);
    const found = new Map<string, string>();
    for (const { modId, modName } of [...review.brokenDependencies, ...review.patchRisks.filter(risk => risk.panoramaPaths.length)]) {
        if (older.has(modId)) found.set(modId, modName);
    }
    return { build, mods: [...found].map(([modId, modName]) => ({ modId, modName })) };
}

/**
 * The gate's Panorama findings for players who have not pressed Launch Modded,
 * or who start the game from Steam and never meet the gate. Limited to mod
 * files older than the installed game pak: a mod installed or updated after the
 * game update is not something that update broke, and the gate still reviews it.
 * Null means "ask again later": Steam is still writing the update, or the build
 * cannot be read. The renderer asks on every focus, so an unchanged setup
 * answers from the last result.
 */
export async function getPanoramaUpdateNotice(deadlockPath: string): Promise<PanoramaUpdateNotice | null> {
    if (await steamInstallPending(deadlockPath)) return null;
    const build = await foundryBuildFingerprintKey(deadlockPath).catch(() => '');
    if (!build) return null;
    // Nothing to compare until Grimoire has seen two builds.
    if (!await currentPatchIndex(deadlockPath, build)) return { build, mods: [] };
    const citadel = getCitadelPath(deadlockPath);
    const modified = (path: string) => fs.stat(path).then(stat => stat.mtimeMs, () => 0);
    // An unreadable date must not hide every mod.
    const updatedAt = await modified(join(citadel, 'pak01_dir.vpk')) || Infinity;
    const mods = await scanModsReadOnly(deadlockPath);
    const signature = JSON.stringify([deadlockPath, build, await modified(join(citadel, 'gameinfo.gi')),
        mods.map(mod => [mod.id, mod.path, mod.size, mod.installedAt, mod.enabled, mod.priority])]);
    if (updateNotice?.signature === signature) return updateNotice.notice;
    const older = new Set(mods.filter(mod => !(Date.parse(mod.installedAt) > updatedAt)).map(mod => mod.id));
    const notice = reviewPanoramaUpdate(deadlockPath, build, older);
    updateNotice = { signature, notice };
    notice.catch(() => { if (updateNotice?.notice === notice) updateNotice = undefined; });
    return notice;
}

/** Launch anyway. Only findings the gate reports right now can be acknowledged. */
export async function acknowledgeLaunchPreflight(
    deadlockPath: string,
    selection: { crashSuspectIds: string[]; patchRiskKeys: string[] },
): Promise<LaunchPreflight> {
    const current = await getLaunchPreflight(deadlockPath);
    for (const suspect of current.crashSuspects) {
        // A confirmed culprit is never dismissed from the launch review, whatever the renderer sends.
        if (!suspect.confirmed && selection.crashSuspectIds.includes(suspect.id)) await dismissCrashAdvisory(suspect.id);
    }
    const keys = current.patchRisks.map(risk => risk.key).filter(key => selection.patchRiskKeys.includes(key));
    if (keys.length) {
        const buildKey = await foundryBuildFingerprintKey(deadlockPath);
        const state = await loadAcks(buildKey);
        state.keys = [...new Set([...state.keys, ...keys])].slice(-MAX_ACKNOWLEDGED);
        updateNotice = undefined;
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
    updateNotice = undefined;
    acks = undefined;
    stock = undefined;
    gameBinaries = undefined;
}
