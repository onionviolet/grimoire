import { BrowserWindow } from 'electron';
import { getModMetadata, withMetadataSnapshot } from './metadata';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { join, dirname, relative, resolve } from 'path';
import { z } from 'zod';
import { getUserDataPath } from '../utils/paths';
import { getActiveDeadlockPath } from './settings';
import { getSteamRoots } from './steamRoots';
import { scanModsReadOnly, type Mod } from './mods';
import { isReservedPriorityVpkPath } from './deadlock';
import { parseVpkDirectoriesAsync, parseVpkEntryStats, readVpkEntryBytes } from './vpk';
import { gameSearchPaths } from './gameinfoSearchPaths';
import { observeModChanges } from './modChangeObservation';
import { crashResourceOwners, configurationForCrash, steamBuildAt, type CrashProvider, type CrashResourceOwner, type CrashSlot } from './crashConfiguration';
import { fatalResourceError, parseScriptError, readCrashDiagnostics, readSteamGameSessions, readTail, sessionForCrash } from './crashEvidence';
import type { CrashAdvisory } from '../../../src/types/crashAdvisory';

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const ownerSchema = z.object({ fingerprint: z.string().max(64), entryHash: z.string().max(64), name: z.string().max(300) });
const configurationSchema = z.object({ observedAt: z.number(), gameBuild: z.string().max(40),
    source: z.enum(['observed', 'launch']), owners: z.record(ownerSchema),
    slots: z.record(z.object({ signature: z.string().max(64), name: z.string().max(300) })).optional() });
const incidentSchema = z.object({ id: z.string().max(64), entry: z.string().max(300), error: z.string().max(2000),
    crashedAt: z.number(), gameBuild: z.string().max(40), attribution: z.enum(['recorded', 'last-known']),
    // A script error has no resource hash: entryHash holds the VPK's file signature.
    owner: ownerSchema, dismissed: z.boolean(), kind: z.enum(['crash', 'script-error']).optional() });
const stateSchema = z.object({ version: z.literal(1), gamePath: z.string(), baseline: z.number(),
    configurations: z.array(configurationSchema).max(64), incidents: z.array(incidentSchema).max(200) });
type State = z.infer<typeof stateSchema>;
type CatalogMod = CrashProvider & { id: string; enabled: boolean; signature: string };

let state: State | undefined;
let catalog: CatalogMod[] = [];
let currentBuild = '';
let active: CrashAdvisory[] = [];
let refreshing: Promise<void> | undefined;
let pendingChange = false;
let started = false;
let persistenceQueue: Promise<void> = Promise.resolve();
let savedBytes = '';
let steamRoots: string[] | undefined;
let captured: { signature: string; owners: Record<string, CrashResourceOwner>; slots: Record<string, CrashSlot> } | undefined;
// `mods: null` is a vanilla launch: user mods are stashed, so no user mod owns anything.
const launchObservations: { gamePath: string; mods: Mod[] | null; observedAt: number }[] = [];
const inspected = new Map<string, string>();
const fileCache = new Map<string, { signature: string; files: Record<string, string>; fingerprint: string }>();

const digest = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const statePath = (): string => join(getUserDataPath(), 'crash-advisories.json');

async function loadState(gamePath: string): Promise<State> {
    if (state?.gamePath === gamePath) return state;
    inspected.clear();
    savedBytes = '';
    catalog = [];
    captured = undefined;
    try {
        const bytes = await fs.readFile(statePath());
        if (bytes.length > MAX_STATE_BYTES) throw new Error('Diagnostic history is too large');
        const parsed = stateSchema.parse(JSON.parse(bytes.toString('utf8')));
        if (parsed.gamePath === gamePath) return state = parsed;
    } catch { /* Missing or damaged diagnostics establish a new quiet baseline. */ }
    return state = { version: 1, gamePath, baseline: Date.now(), configurations: [], incidents: [] };
}

function saveState(value: State): Promise<void> {
    const bytes = JSON.stringify(value);
    if (Buffer.byteLength(bytes) > MAX_STATE_BYTES) return Promise.resolve();
    const path = statePath();
    persistenceQueue = persistenceQueue.catch(() => {}).then(async () => {
        if (bytes === savedBytes) return;
        const temp = `${path}.tmp`;
        await fs.mkdir(dirname(path), { recursive: true });
        await fs.writeFile(temp, bytes, 'utf8');
        await fs.rename(temp, path);
        savedBytes = bytes;
    });
    return persistenceQueue;
}

type ChunkIndex = Map<string, string[]>;

/** Data files (`<name>_000.vpk`) per folder, keyed by the lowercase name before
 *  the number. Built once per capture: listing the folder again for every mod
 *  made each capture quadratic in library size. */
async function indexChunks(dirs: Iterable<string>): Promise<Map<string, ChunkIndex>> {
    return new Map(await Promise.all([...new Set(dirs)].map(async (dir): Promise<[string, ChunkIndex]> => {
        const chunks: ChunkIndex = new Map();
        for (const name of await fs.readdir(dir)) {
            const stem = /^(.*)_\d+\.vpk$/i.exec(name)?.[1].toLowerCase();
            if (stem === undefined) continue;
            const list = chunks.get(stem);
            if (list) list.push(name); else chunks.set(stem, [name]);
        }
        return [dir, chunks];
    })));
}

async function modResources(mod: Mod, chunks: ChunkIndex | undefined): Promise<{ files: Record<string, string>; fingerprint: string }> {
    const siblings = [mod.fileName, ...(chunks?.get(mod.fileName.replace(/_dir\.vpk$/i, '').toLowerCase()) ?? [])].sort();
    const signatureForFiles = async (): Promise<string> => JSON.stringify(await Promise.all(siblings.map(async name => {
        const stat = await fs.stat(join(dirname(mod.path), name));
        return [name, stat.size, stat.mtimeMs];
    })));
    const signature = await signatureForFiles();
    const cached = fileCache.get(mod.path);
    if (cached?.signature === signature) return cached;
    const stats = parseVpkEntryStats(mod.path);
    if (!stats) throw new Error('Unreadable mod index');
    const files: Record<string, string> = {};
    for (const entry of stats) {
        const path = entry.path.replace(/\\/g, '/').toLowerCase();
        if (!/^(panorama\/layout\/.+\.vxml_c|scripts\/.+\.vdata_c)$/.test(path)) continue;
        const bytes = entry.size <= MAX_ENTRY_BYTES ? readVpkEntryBytes(mod.path, entry.path) : null;
        files[path] = bytes ? digest(bytes) : '';
        // Let mod actions and the main event loop progress between resource reads.
        await new Promise<void>(done => setImmediate(done));
    }
    if (signature !== await signatureForFiles()) throw new Error('Mod changed during diagnostic read');
    // Resource identity survives slot renames and metadata enrichment. Identical
    // installed resource sets remain ambiguous and never select a culprit.
    const fingerprint = digest(JSON.stringify(Object.entries(files).sort()));
    const result = { signature, files, fingerprint };
    fileCache.set(mod.path, result);
    return result;
}

async function readBuild(gamePath: string): Promise<string> {
    try {
        const manifest = await fs.readFile(join(gamePath, '..', '..', 'appmanifest_1422450.acf'), 'utf8');
        return manifest.match(/"buildid"\s+"(\d+)"/i)?.[1] ?? '';
    } catch { return ''; }
}

async function readGameinfo(gamePath: string): Promise<string | null> {
    try { return await fs.readFile(join(gamePath, 'game/citadel/gameinfo.gi'), 'utf8'); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

function recordConfiguration(value: State, configuration: State['configurations'][number], force: boolean): void {
    const last = value.configurations[value.configurations.length - 1];
    if (force || last?.gameBuild !== configuration.gameBuild || JSON.stringify(last.owners) !== JSON.stringify(configuration.owners) ||
        JSON.stringify(last.slots) !== JSON.stringify(configuration.slots)) {
        value.configurations.push(configuration);
        value.configurations = value.configurations.sort((a, b) => a.observedAt - b.observedAt).slice(-64);
    }
}

async function captureConfiguration(gamePath: string, value: State, launch?: { mods: Mod[]; observedAt: number }): Promise<void> {
    const observedAt = launch?.observedAt ?? Date.now();
    const mods = await scanModsReadOnly(gamePath);
    if (launch && launch.mods.some(mod => !mods.some(current => current.path === mod.path && current.enabled === mod.enabled))) return;
    const gameinfo = await readGameinfo(gamePath);
    const mounts = gameinfo === null ? null : gameSearchPaths(gameinfo);
    currentBuild = await readBuild(gamePath);
    const names = withMetadataSnapshot(() => new Map(mods.map(mod => [mod, getModMetadata(mod.metaKey)?.modName ?? mod.name])));
    const signature = JSON.stringify([currentBuild, gameinfo, await Promise.all(mods.map(async mod => [mod.id, mod.path, mod.enabled,
        mod.priority, mod.size, (await fs.stat(mod.path)).mtimeMs, names.get(mod)]))]);
    if (captured?.signature !== signature) {
        // Warm indexes in the existing worker pool rather than parsing VPK trees
        // synchronously on the main thread.
        const stockPath = join(gamePath, 'game/citadel/pak01_dir.vpk');
        const paths = await parseVpkDirectoriesAsync([...mods.map(mod => mod.path), stockPath]);
        const next: CatalogMod[] = [];
        const slots: Record<string, CrashSlot> = {};
        const chunks = await indexChunks(mods.map(mod => dirname(mod.path)));
        for (const mod of mods) {
            const resources = await modResources(mod, chunks.get(dirname(mod.path)));
            const stat = await fs.stat(mod.path);
            const file = `${stat.size}:${stat.mtimeMs}`;
            const name = names.get(mod)!.slice(0, 300);
            if (mod.enabled && !isReservedPriorityVpkPath(mod.path)) {
                slots[relative(join(gamePath, 'game'), mod.path).replace(/\\/g, '/').replace(/_dir\.vpk$/i, '').toLowerCase()] = { signature: file, name };
            }
            next.push({ ...resources, signature: file, fingerprint: isReservedPriorityVpkPath(mod.path) ? '' : resources.fingerprint, id: mod.id, enabled: mod.enabled, priority: mod.priority,
                root: relative(join(gamePath, 'game'), dirname(mod.path)).replace(/\\/g, '/').replace(/\/\.disabled$/, '').toLowerCase(),
                name });
        }
        // A concurrent rename/update invalidates this observation. Retry on the next
        // refresh instead of recording a mixture of two installations.
        if (gameinfo !== await readGameinfo(gamePath)) return;
        const after = await scanModsReadOnly(gamePath);
        const beforeSignature = JSON.stringify(mods.map(mod => [mod.path, mod.enabled, mod.priority, mod.size]));
        if (beforeSignature !== JSON.stringify(after.map(mod => [mod.path, mod.enabled, mod.priority, mod.size]))) return;
        catalog = next;
        const stock = new Set((paths.get(stockPath) ?? []).map(entry => entry.replace(/\\/g, '/').toLowerCase()));
        // An unknown or unreadable stock mount cannot establish precedence.
        captured = { signature, owners: mounts && paths.get(stockPath) ? crashResourceOwners(next.filter(mod => mod.enabled), mounts, stock) : {}, slots };
    }
    const owners = { ...captured.owners };
    // Loose files can override VPK resources. Do not assign those to a VPK mod.
    // They are not part of the signature, so check them on every capture.
    await Promise.all(Object.keys(owners).map(async entry => {
        for (const root of mounts ?? []) {
            if (await fs.access(join(gamePath, 'game', root, entry)).then(() => true, () => false)) { delete owners[entry]; return; }
        }
    }));
    recordConfiguration(value, { observedAt, gameBuild: currentBuild, source: launch ? 'launch' : 'observed', owners, slots: captured.slots }, !!launch);
}

async function discoverReports(gamePath: string): Promise<string[]> {
    const roots = [...(steamRoots ??= getSteamRoots()).map(root => join(root, 'dumps')), join(gamePath, 'game/bin/win64')];
    const files: { path: string; modified: number }[] = [];
    for (const root of roots) {
        try {
            for (const name of await fs.readdir(root)) {
                if (!/^crash_deadlock\.exe_.*\.dmp$/i.test(name) && !/^deadlock_.*\.mdmp$/i.test(name)) continue;
                const path = join(root, name);
                const stat = await fs.stat(path);
                // Give the crash reporter time to finish; incomplete streams retry later.
                if (Date.now() - stat.mtimeMs < 2000 || stat.mtimeMs < Date.now() - RETENTION_MS) continue;
                const signature = `${stat.size}:${stat.mtimeMs}`;
                if (inspected.get(path) === signature) continue;
                files.push({ path, modified: stat.mtimeMs });
            }
        } catch { /* Missing report folders are normal. */ }
    }
    return files.sort((a, b) => b.modified - a.modified).slice(0, 32).map(file => file.path);
}

function sameScriptError(incident: State['incidents'][number], other: Pick<State['incidents'][number], 'error' | 'owner'>): boolean {
    return incident.kind === 'script-error' && incident.error === other.error && incident.owner.entryHash === other.owner.entryHash;
}

async function inspectReports(gamePath: string, value: State): Promise<void> {
    value.incidents = value.incidents.filter(incident => incident.crashedAt >= Date.now() - RETENTION_MS);
    const reports = await discoverReports(gamePath);
    if (reports.length === 0) return;
    const roots = steamRoots ??= getSteamRoots();
    const contentLogs = await Promise.all(roots.map(root => readTail(join(root, 'logs/content_log.txt')).catch(() => '')));
    const sessions = await readSteamGameSessions(roots);
    const content = contentLogs.join('\n');
    for (const path of reports) {
        try {
            const before = await fs.stat(path);
            const evidence = await readCrashDiagnostics(path);
            const script = evidence && parseScriptError(evidence.comments);
            const fatal = evidence && fatalResourceError(evidence.comments);
            const after = await fs.stat(path);
            if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) continue;
            if (evidence && (script || fatal) && evidence.createdAt >= value.baseline && evidence.createdAt >= Date.now() - RETENTION_MS && evidence.createdAt <= Date.now() + 5000) {
                const session = sessionForCrash(evidence, sessions);
                const configuration = configurationForCrash(value.configurations, session?.startedAt ?? evidence.createdAt);
                const slot = script?.pack ? configuration?.slots?.[script.pack] : undefined;
                const owner = fatal ? configuration?.owners[fatal.entry]
                    : slot && { fingerprint: '', entryHash: slot.signature, name: slot.name };
                const entry = fatal?.entry ?? script!.script;
                const error = fatal?.error ?? script!.error;
                if (owner && configuration) {
                    const id = digest(JSON.stringify([evidence.pid, session?.startedAt ?? Math.floor(evidence.createdAt / 10000), entry]));
                    if (!value.incidents.some(incident => incident.id === id)) value.incidents.push({
                        id, entry, error, crashedAt: evidence.createdAt,
                        gameBuild: steamBuildAt(content, session?.startedAt ?? evidence.createdAt) ?? configuration.gameBuild,
                        attribution: session && configuration.source === 'launch' &&
                            session.startedAt - configuration.observedAt < 60000 ? 'recorded' : 'last-known',
                        owner, kind: fatal ? 'crash' : 'script-error',
                        // The same error repeats every session until the mod changes. One dismissal covers it.
                        dismissed: !fatal && value.incidents.some(incident => incident.dismissed && sameScriptError(incident, { error, owner })),
                    });
                }
            }
            inspected.set(path, `${after.size}:${after.mtimeMs}`);
        } catch { /* An incomplete or unreadable report never becomes a warning. */ }
    }
    value.incidents = value.incidents.slice(-200);
}

function projectAdvisories(value: State): CrashAdvisory[] {
    const findings: CrashAdvisory[] = [];
    // A mod shows one finding, and a crash outranks a script error.
    const newest = [...value.incidents].reverse();
    const ranked = [...newest.filter(item => item.kind !== 'script-error'), ...newest.filter(item => item.kind === 'script-error')];
    for (const incident of ranked) {
        if (incident.dismissed || !currentBuild || incident.gameBuild !== currentBuild) continue;
        const matches = catalog.filter(mod => incident.kind === 'script-error' ? mod.signature === incident.owner.entryHash : mod.fingerprint === incident.owner.fingerprint && mod.files[incident.entry] === incident.owner.entryHash);
        if (matches.length !== 1 || findings.some(finding => finding.modId === matches[0].id)) continue;
        const mod = matches[0];
        findings.push({ id: incident.id, kind: incident.kind ?? 'crash', entry: incident.entry, error: incident.error, crashedAt: incident.crashedAt,
            gameBuild: incident.gameBuild, attribution: incident.attribution, modId: mod.id, modName: mod.name, enabled: mod.enabled });
    }
    return findings;
}

/** Recorded context survives dismissal and installation of an updated mod. */
export async function getCrashReportContext(gamePath: string, crashedAt: number, entry: string): Promise<{
    gameBuild: string; suspectedMod: string; attribution: 'recorded' | 'last-known';
} | null> {
    const value = await loadState(gamePath);
    const incident = value.incidents.find(item => item.crashedAt === crashedAt && item.entry === entry);
    return incident ? { gameBuild: incident.gameBuild, suspectedMod: incident.owner.name, attribution: incident.attribution } : null;
}

function publishFindings(next: CrashAdvisory[]): void {
    if (JSON.stringify(next) === JSON.stringify(active)) return;
    active = next;
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('crash-advisories-changed', active);
    }
}

function publish(value: State): void { publishFindings(projectAdvisories(value)); }

/** Never await this from a launch or mod mutation. It writes diagnostics only. */
export function refreshCrashAdvisories(): Promise<void> {
    if (refreshing) { pendingChange = true; return refreshing; }
    refreshing = (async () => {
        do {
            pendingChange = false;
            const path = getActiveDeadlockPath();
            if (!path) { publishFindings([]); return; }
            const gamePath = resolve(path);
            const value = await loadState(gamePath);
            for (const launch of launchObservations.splice(0)) {
                if (launch.gamePath !== gamePath) continue;
                if (launch.mods) await captureConfiguration(gamePath, value, { mods: launch.mods, observedAt: launch.observedAt });
                else recordConfiguration(value, { observedAt: launch.observedAt, gameBuild: await readBuild(gamePath), source: 'launch', owners: {} }, true);
            }
            // Inspect against history BEFORE recording Steam's post-crash mount reset.
            await inspectReports(gamePath, value);
            await captureConfiguration(gamePath, value);
            publish(value);
            await saveState(value);
            // Deleted files should not accumulate in a long-running app's cache.
            if (fileCache.size > 2000) fileCache.clear();
            if (inspected.size > 500) inspected.clear();
        } while (pendingChange);
    })().catch(error => {
        console.warn('[crash-advisories] Diagnostic refresh skipped:', error instanceof Error ? error.message : 'Unknown error');
    }).finally(() => {
        refreshing = undefined;
    });
    return refreshing;
}

export function getCrashAdvisories(): CrashAdvisory[] { return active; }

/** Queue the prelaunch configuration without waiting on diagnostic I/O. */
export function recordCrashLaunchConfiguration(gamePath: string, mods: Mod[]): void {
    launchObservations.push({ gamePath: resolve(gamePath), mods: mods.map(mod => ({ ...mod })), observedAt: Date.now() });
    void refreshCrashAdvisories();
}

/** A crash in a vanilla session must not inherit the last modded setup's owners. */
export function recordVanillaCrashLaunch(gamePath: string): void {
    launchObservations.push({ gamePath: resolve(gamePath), mods: null, observedAt: Date.now() });
    void refreshCrashAdvisories();
}

export async function dismissCrashAdvisory(id: string): Promise<CrashAdvisory[]> {
    // Serializing with refresh prevents a stale disk write resurrecting dismissals.
    if (refreshing) await refreshing;
    if (state) {
        const incident = state.incidents.find(candidate => candidate.id === id);
        if (incident) {
            for (const item of state.incidents) if (item === incident || sameScriptError(item, incident)) item.dismissed = true;
        }
        publish(state);
        await saveState(state).catch(() => { /* Session dismissal remains effective. */ });
    }
    return active;
}

export function startCrashAdvisories(): void {
    if (started) return;
    started = true;
    observeModChanges(() => { void refreshCrashAdvisories(); });
    const timer = setInterval(() => { void refreshCrashAdvisories(); }, 15000);
    timer.unref();
    void refreshCrashAdvisories();
}
