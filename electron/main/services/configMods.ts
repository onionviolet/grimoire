import { createHash, randomUUID } from 'crypto';
import { existsSync, promises as fs } from 'fs';
import { basename, dirname, join } from 'path';
import type { ConfigMod, ConfigModFile, ConfigModsResult } from '../../../src/types/configMods';
import { getUserDataPath } from '../utils/paths';
import { getAutoexecPath, isAutoexecMarker, readAutoexec, writeAutoexec } from './autoexec';
import { extractArchive, isArchive, type ExtractedVpk } from './extract';
import { runExclusiveModMutation } from './mods';

/**
 * Config mods ship loose .cfg files instead of a VPK. autoexec.cfg is merged
 * into the user's own file as a marked section. Any other .cfg is copied into
 * game/citadel/cfg, with the file it replaces kept here and put back later.
 * gameinfo.gi and video.txt belong to the performance presets and are skipped.
 */
interface AppliedFile { hash: string; hadOriginal: boolean }
interface StoredMod extends Omit<ConfigMod, 'active'> {
    /** Null while off. Keyed by file name; autoexec.cfg is tracked by its section instead. */
    applied: Record<string, AppliedFile> | null;
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 32;
const AUTOEXEC = 'autoexec.cfg';
const CFG_NAME = /^[\w .()+-]+\.cfg$/i;
const SKIPPED_NAMES = new Set(['gameinfo.gi', 'video.txt']);

const rootDir = () => join(getUserDataPath(), 'config-mods');
const statePath = () => join(rootDir(), 'state.json');
const filesDir = (id: string) => join(rootDir(), id, 'files');
const originalsDir = (id: string) => join(rootDir(), id, 'originals');
const cfgDir = (deadlockPath: string) => dirname(getAutoexecPath(deadlockPath));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
}

// An unreadable state file must fail rather than look empty: it records which
// game files have to be restored.
async function loadState(): Promise<StoredMod[]> {
    try {
        return (JSON.parse(await fs.readFile(statePath(), 'utf8')) as { mods?: StoredMod[] }).mods ?? [];
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
    }
}

async function writeAtomic(path: string, content: string | Uint8Array): Promise<void> {
    await fs.mkdir(dirname(path), { recursive: true });
    const temp = `${path}.grimoire.tmp`;
    await fs.writeFile(temp, content);
    await fs.rename(temp, path);
}

const saveState = (mods: StoredMod[]) => writeAtomic(statePath(), JSON.stringify({ mods }, null, 2));
const toPublic = (mods: StoredMod[]): ConfigMod[] => mods.map(({ applied, ...mod }) => ({ ...mod, active: applied !== null }));

const isConfigCandidate = (name: string) => CFG_NAME.test(name) || SKIPPED_NAMES.has(name.toLowerCase());

export async function listConfigMods(): Promise<ConfigMod[]> {
    return toPublic(await loadState());
}

function requireMod(mods: StoredMod[], id: string): StoredMod {
    const mod = mods.find(entry => entry.id === id);
    if (!mod) throw new Error('That config mod is no longer installed.');
    return mod;
}

/** Full contents, so the user can read every command before turning a mod on. */
export async function readConfigMod(deadlockPath: string | null, id: string): Promise<ConfigModFile[]> {
    const mod = requireMod(await loadState(), id);
    return Promise.all(mod.files.map(async name => ({
        name,
        content: await fs.readFile(join(filesDir(id), name), 'utf8'),
        replaces: name !== AUTOEXEC && !!deadlockPath && existsSync(join(cfgDir(deadlockPath), name)),
    })));
}

async function turnOn(deadlockPath: string, mods: StoredMod[], mod: StoredMod): Promise<void> {
    if (mod.applied) return;
    const loose = mod.files.filter(name => name !== AUTOEXEC);
    for (const other of mods) {
        const clash = other.applied && loose.find(name => other.applied![name]);
        if (clash) throw new Error(`${other.name} already replaces ${clash}. Turn it off first.`);
    }
    const dir = cfgDir(deadlockPath);
    const incoming = new Map<string, Buffer>();
    for (const name of loose) incoming.set(name, await fs.readFile(join(filesDir(mod.id), name)));
    const autoexecBody = mod.files.includes(AUTOEXEC) ? await fs.readFile(join(filesDir(mod.id), AUTOEXEC), 'utf8') : null;

    const applied: Record<string, AppliedFile> = {};
    for (const [name, bytes] of incoming) {
        const target = join(dir, name);
        const hadOriginal = existsSync(target);
        if (hadOriginal) {
            await fs.mkdir(originalsDir(mod.id), { recursive: true });
            await fs.copyFile(target, join(originalsDir(mod.id), name));
        }
        applied[name] = { hash: sha256(bytes), hadOriginal };
    }
    // Record first. After a failed write, turning the mod off still knows every original.
    mod.applied = applied;
    await saveState(mods);
    for (const [name, bytes] of incoming) await writeAtomic(join(dir, name), bytes);
    if (autoexecBody !== null) {
        const data = readAutoexec(deadlockPath);
        const lines = autoexecBody.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => !isAutoexecMarker(line));
        data.configMods = [...(data.configMods ?? []).filter(section => section.id !== mod.id),
            { id: mod.id, name: mod.name.replace(/[\r\n]+/g, ' '), body: lines.join('\n').trim() }];
        writeAutoexec(deadlockPath, data);
    }
}

async function turnOff(deadlockPath: string, mods: StoredMod[], mod: StoredMod): Promise<string[]> {
    if (!mod.applied) return [];
    const kept: string[] = [];
    const dir = cfgDir(deadlockPath);
    for (const [name, record] of Object.entries(mod.applied)) {
        const target = join(dir, name);
        const original = join(originalsDir(mod.id), name);
        const current = existsSync(target) ? sha256(await fs.readFile(target)) : null;
        // Absent: the write never landed or the user deleted it. Put the original back either way.
        if (current !== null && current !== record.hash) {
            const untouched = record.hadOriginal && existsSync(original) && sha256(await fs.readFile(original)) === current;
            if (!untouched) kept.push(name);
            continue;
        }
        if (record.hadOriginal) await writeAtomic(target, await fs.readFile(original));
        else await fs.rm(target, { force: true });
    }
    if (mod.files.includes(AUTOEXEC)) {
        const data = readAutoexec(deadlockPath);
        if (data.configMods?.some(section => section.id === mod.id)) {
            data.configMods = data.configMods.filter(section => section.id !== mod.id);
            writeAutoexec(deadlockPath, data);
        }
    }
    mod.applied = null;
    await saveState(mods);
    return kept;
}

export function setConfigModActive(deadlockPath: string | null, id: string, active: boolean): Promise<ConfigModsResult> {
    if (!deadlockPath) throw new Error('No Deadlock path configured.');
    return exclusive(() => runExclusiveModMutation(async () => {
        const mods = await loadState();
        const mod = requireMod(mods, id);
        if (active) await turnOn(deadlockPath, mods, mod);
        const kept = active ? [] : await turnOff(deadlockPath, mods, mod);
        return { mods: toPublic(mods), kept };
    }));
}

export function deleteConfigMod(deadlockPath: string | null, id: string): Promise<ConfigModsResult> {
    return exclusive(() => runExclusiveModMutation(async () => {
        const mods = await loadState();
        const mod = requireMod(mods, id);
        if (mod.applied && !deadlockPath) throw new Error('No Deadlock path configured.');
        const kept = mod.applied ? await turnOff(deadlockPath!, mods, mod) : [];
        const remaining = mods.filter(entry => entry.id !== id);
        await saveState(remaining);
        // A kept file may still be covering an original, so those backups stay on disk.
        await fs.rm(kept.length ? filesDir(id) : join(rootDir(), id), { recursive: true, force: true });
        return { mods: toPublic(remaining), kept };
    }));
}

export interface ConfigModSource { name: string; gameBananaId?: number; gameBananaFileId?: number }

/** Folders that repeat a file name are alternatives (Low/High). Otherwise the archive is one mod. */
function groupFiles(files: readonly ExtractedVpk[]): Array<{ variant?: string; files: ExtractedVpk[] }> {
    const cfgs = files.filter(file => CFG_NAME.test(file.fileName));
    const names = cfgs.map(file => file.fileName.toLowerCase());
    if (new Set(names).size === names.length) return cfgs.length ? [{ files: cfgs }] : [];
    const byFolder = new Map<string, ExtractedVpk[]>();
    for (const file of cfgs) {
        // The whole folder path, so a/x/autoexec.cfg and b/x/autoexec.cfg stay apart.
        const folder = (file.archivePath ?? '').split('/').slice(0, -1).join('/') || (file.archiveFolder ?? '');
        byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
    }
    return [...byFolder].map(([folder, group]) => ({ variant: folder || undefined, files: group }));
}

/**
 * Keep the .cfg files of a download that shipped no VPK. Nothing reaches the
 * game folder here: the user turns the mod on from Config after reading it.
 */
export async function installConfigDownload(path: string, workDir: string, source: ConfigModSource): Promise<ConfigMod[]> {
    let files: ExtractedVpk[];
    if (isArchive(path)) {
        const extractDir = join(workDir, 'configs');
        await fs.mkdir(extractDir, { recursive: true });
        files = await extractArchive(path, extractDir, isConfigCandidate);
    } else {
        files = isConfigCandidate(basename(path)) ? [{ path, fileName: basename(path) }] : [];
    }
    const skipped = [...new Set(files.map(file => file.fileName.toLowerCase()).filter(name => SKIPPED_NAMES.has(name)))];
    const groups = groupFiles(files);
    if (!groups.length) return [];
    return exclusive(async () => {
        let mods = await loadState();
        const installed: StoredMod[] = [];
        for (const group of groups) {
            const contents = new Map<string, Buffer>();
            for (const file of group.files.slice(0, MAX_FILES)) {
                if ((await fs.stat(file.path)).size > MAX_FILE_BYTES) continue;
                const bytes = await fs.readFile(file.path);
                if (bytes.length && !bytes.includes(0)) contents.set(file.fileName.toLowerCase(), bytes);
            }
            if (!contents.size) continue;
            const name = group.variant ? `${source.name} (${group.variant})` : source.name;
            // Downloading the same file again refreshes its copy, unless it is on:
            // its recorded hashes describe what is in the game folder right now.
            const previous = source.gameBananaFileId === undefined ? undefined
                : mods.find(mod => mod.gameBananaFileId === source.gameBananaFileId && mod.name === name && !mod.applied);
            const mod: StoredMod = {
                id: previous?.id ?? randomUUID(), name, files: [...contents.keys()].sort(), skipped,
                installedAt: new Date().toISOString(), applied: null,
                gameBananaId: source.gameBananaId, gameBananaFileId: source.gameBananaFileId,
            };
            await fs.rm(filesDir(mod.id), { recursive: true, force: true });
            for (const [file, bytes] of contents) await writeAtomic(join(filesDir(mod.id), file), bytes);
            mods = [...mods.filter(entry => entry.id !== mod.id), mod];
            installed.push(mod);
        }
        if (installed.length) await saveState(mods);
        return toPublic(installed);
    });
}

