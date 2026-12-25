import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { app } from 'electron';
import { z } from 'zod';
import { jointName, poseRequest, type PoseRequest, type PoseResult } from '../../../src/types/skinDoctor';
import { withHeroSkinSource, heroSkinSourceFingerprint } from './heroPoseModels';
import { allocateGlobalOverlayPath, allocateEnabledVpkPath, disableModUnlocked, runExclusiveModMutation, scanMods, type Mod } from './mods';
import { metaKeyFor, isPriorityFolderPath } from './deadlock';
import { getModMetadata, removeModMetadata, setModMetadataWithHash, type ModMetadata } from './metadata';
import { retargetProfileModSha } from './profiles';
import { invalidateVpkParseCache, parseVpkDirectoryCached, readVpkEntryBytes } from './vpk';
import { writeNativeVpk } from './nativeVpk';
import { assertVpkSafety } from './modSafety';
import { notifyModChanges } from './modChangeObservation';
import { exportVpkFileName, exportVpkViaDialog } from './foundryExport';
import { isDeadlockRunning } from './launch';
import { buildHeroTemplate } from './skinTemplate';

const execute = promisify(execFile);
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const recipe = z.object({
    version: z.literal(1), joint: jointName.optional(), entry: z.string(), clip: z.string(), degrees: z.number().positive().max(15),
    fingerprint: hash, stock: hash, path: z.string(),
}).strict();
const modelRecipe = z.object({
    version: z.literal(2), entry: z.string(), path: z.string(), part: z.enum(['body','gun','both']),
    fingerprint: hash, stock: hash, model: hash,
}).strict();
type Recipe = z.infer<typeof recipe>;
type Replacement = z.infer<typeof modelRecipe>;
type Source = { vpk: string; base: string; entry: string; fingerprint: string };
type Receipt = { recipe: Recipe | Replacement; previous?: string; metadata?: ModMetadata };
const originalTrial = 'c03c5ad8585067758983ac888009cab2be03e302949a167559c2b500fbd4f767';
const archive = () => join(app.getPath('userData'), 'skin-doctor');
const receiptFile = (id: string) => join(archive(), hash.parse(id) + '.json');
const backupFile = (id: string) => join(archive(), hash.parse(id) + '.vpk');

async function receipt(id: string): Promise<Receipt | null> {
    const text = await fs.readFile(receiptFile(id), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
    });
    if (!text) return null;
    const saved = JSON.parse(text);
    return { recipe: z.union([recipe, modelRecipe]).parse(saved.recipe), previous: hash.optional().parse(saved.previous), metadata: saved.metadata };
}

export function posePath(entry: string, name: string): string | null {
    if (!/^models\/heroes[\w]*\/[\w/.-]+\.vmdl_c$/.test(entry) || entry.includes('..')) return null;
    const base = name === 'movement_cornerLean' ? 'corner_lean_stand'
        : name === 'movement_standing' ? 'weapon_stand_idle'
        : name === 'movement_weaponRun' ? 'weapon_run_n' : name;
    if (!/^(?:weapon|item|lasso|out_of_combat|primary)_(?:stand_idle|crouch_idle|idle|run_[nsew]{1,2})$|^corner_lean_stand$/.test(base)) return null;
    return entry.slice(0, entry.lastIndexOf('/')) + '/clips/' + base + '.vnmclip_c';
}

async function mounted(mods: Mod[], path: string, link?: PoseRequest) {
    const providers = mods.filter(mod => {
        if (!mod.enabled) return false;
        const entries = parseVpkDirectoryCached(mod.path);
        if (!entries) throw new Error('unreadable');
        return entries.includes(path);
    });
    // Only an owned Global model can mask ordinary providers. Never replace a third-party winner.
    const priority = path.endsWith('.vmdl_c') ? providers.filter(m => isPriorityFolderPath(m.path)) : [];
    if (link?.nativeMaterials && path.endsWith('.vmdl_c')) {
        const source = providers.filter(m => !isPriorityFolderPath(m.path) && (m.mountOrder ?? -1) >= 0)
            .sort((a,b) => a.mountOrder! - b.mountOrder! || a.priority - b.priority)[0];
        if (!source || link.skinSources.length !== 1 || source.metaKey !== link.skinSources[0].metaKey) throw new Error('conflict');
        if (!priority.length) return null;
    }
    if ((priority.length || providers.length) > 1) throw new Error('conflict');
    const mod = priority[0] ?? providers[0];
    if (!mod) return null;
    if ((await fs.stat(mod.path)).size > (path.endsWith('.vmdl_c') ? 96 : 32) * 1024 * 1024) throw new Error('conflict');
    const data = await fs.readFile(mod.path);
    const id = digest(data);
    const saved = await receipt(id);
    if (saved ? saved.recipe.path !== path : id !== originalTrial) throw new Error('conflict');
    return { mod, data, id, saved };
}

function worker() {
    return join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'vpkmerge',
        process.platform === 'win32' ? 'skin-doctor.exe' : 'skin-doctor');
}
async function compare(source: Source, path: string, dir: string, joint?: string) {
    const { stdout } = await execute(worker(), [source.base, source.vpk, source.entry, path, '0', join(dir, 'probe'), ...(joint ? [joint] : [])],
        { windowsHide: true, timeout: 30000, maxBuffer: 65536 });
    const [stockPeak, difference, writable] = stdout.trim().split(/\s+/).map(Number);
    return Number.isFinite(stockPeak + difference) ? { stockPeak, difference, writable: writable !== 0 } : { writable: false };
}

async function compile(source: Source, r: Recipe, dir: string) {
    const binary = worker();
    const raw = join(dir, 'pose_dir.vpk');
    const { stdout } = await execute(binary, [source.base, source.vpk, r.entry, r.path, String(r.degrees), raw, ...(r.joint ? [r.joint] : [])],
        { windowsHide: true, timeout: 90000, maxBuffer: 65536 });
    const [peak, corrected, frames] = stdout.trim().split(/\s+/).map(Number);
    const clip = readVpkEntryBytes(raw, r.path);
    if (!clip || !Number.isInteger(frames) || frames < 1 || !Number.isFinite(peak + corrected)
        || Math.abs(Math.max(0, peak - r.degrees) - corrected) > 0.12) throw new Error('validation');
    const result = writeNativeVpk(new Map([[r.path, clip], ['skin_doctor/recipe.json', Buffer.from(JSON.stringify({ ...r, revision: randomUUID() }))]]));
    const out = join(dir, 'doctor_dir.vpk');
    await fs.writeFile(out, result, { flag: 'wx' });
    if (!readVpkEntryBytes(out, r.path)?.equals(clip)) throw new Error('validation');
    await assertVpkSafety(out, { context: 'installation', name: 'Skin Doctor' });
    return { out, result, peak, corrected, frames };
}

// Backups are keyed by their bytes. A moved slot is found by the winning clip, never by a stale filename.
async function commitBytes(dest: string, data: Buffer, metadata: ModMetadata, previous: Awaited<ReturnType<typeof mounted>>) {
    const key = metaKeyFor(dest);
    const old = getModMetadata(key);
    const tmp = join(dirname(dest), '.' + randomUUID() + '.tmp');
    await fs.writeFile(tmp, data, { flag: 'wx' });
    try {
        if (previous) {
            if (digest(await fs.readFile(dest)) !== previous.id) throw new Error('changed');
            await fs.rename(tmp, dest);
        } else {
            await fs.copyFile(tmp, dest, constants.COPYFILE_EXCL);
        }
        invalidateVpkParseCache(dest);
        try {
            removeModMetadata(key);
            await setModMetadataWithHash(key, metadata, dest);
            if (previous) retargetProfileModSha(old?.sha256 ?? previous.id, getModMetadata(key)?.sha256);
        } catch (error) {
            if (previous) await fs.writeFile(dest, previous.data);
            else await fs.unlink(dest);
            invalidateVpkParseCache(dest);
            removeModMetadata(key);
            if (old && previous) await setModMetadataWithHash(key, old, dest);
            throw error;
        }
    } finally { await fs.rm(tmp, { force: true }); }
}

async function mutate(dl: string, req: PoseRequest, r: Recipe | Replacement, bytes?: Buffer): Promise<PoseResult> {
    const result = await runExclusiveModMutation(async (): Promise<PoseResult> => {
        if (await isDeadlockRunning()) throw new Error('running');
        const active = await mounted(await scanMods(dl), r.path, bytes && r.version === 2 ? req : undefined);
        if ((active?.id ?? null) !== req.expected) throw new Error('changed');
        if (!bytes) {
            if (!active) throw new Error('changed');
            const previous = active.saved?.previous;
            if (!previous) await disableModUnlocked(dl, active.mod.id);
            else {
                const backup = await fs.readFile(backupFile(previous));
                if (digest(backup) !== previous) throw new Error('backup');
                await commitBytes(active.mod.path, backup, active.saved?.metadata ?? {}, active);
            }
            return { state: 'undone' };
        }
        if (await heroSkinSourceFingerprint(dl, req.skinSources, r.entry) !== r.fingerprint) throw new Error('changed');
        const id = digest(bytes);
        if (active?.id === id || (active?.saved && JSON.stringify(active.saved.recipe) === JSON.stringify(r))) return { state: 'installed', hash: active.id, degrees: r.version === 1 ? r.degrees : undefined };
        const dest = active?.mod.path ?? (r.version === 2 && req.nativeMaterials
            ? await allocateGlobalOverlayPath(dl) : await allocateEnabledVpkPath(dl));
        await fs.mkdir(archive(), { recursive: true });
        if (active) await fs.writeFile(backupFile(active.id), active.data);
        const record: Receipt = { recipe: r, previous: active?.id, metadata: active ? getModMetadata(active.mod.metaKey) : undefined };
        const file = receiptFile(id);
        const pending = file + '.' + randomUUID();
        await fs.writeFile(pending, JSON.stringify(record), { flag: 'wx' });
        await fs.rename(pending, file);
        await commitBytes(dest, bytes, { modUid: record.metadata?.modUid, priorityMod: isPriorityFolderPath(dest) || undefined, modName: r.version === 2
            ? req.heroName + ' · Model Forge · ' + r.part
            : req.heroName + ' · Skin Doctor · ' + r.degrees + '° ' + (req.joint ?? 'head') + ' ' + req.clip }, active);
        return { state: 'installed', hash: id, degrees: r.version === 1 ? r.degrees : undefined };
    }, { healPath: dl });
    notifyModChanges();
    return result;
}

async function replacement(dl: string, source: Source, req: PoseRequest, dir: string): Promise<PoseResult> {
    const { base, entry, fingerprint } = source;
    const part = req.part ?? 'body';
    const mods = await scanMods(dl);
    if (req.action !== 'modelExport') {
        const active = await mounted(mods, entry, req.action === 'modelUndo' ? undefined : req);
        if (req.action === 'modelStatus') return active ? { state: 'installed', hash: active.id } : { state: 'ready' };
        if ((active?.id ?? null) !== req.expected) throw new Error('changed');
        if (req.action === 'modelUndo') {
            if (active?.saved?.recipe.version !== 2) throw new Error('changed');
            return mutate(dl, req, active.saved.recipe);
        }
    }
    const report = await buildHeroTemplate(source, req, dir);
    if (report.state === 'cancelled') return report;
    const out = join(dir, 'replacement_dir.vpk');
    const { stdout } = await execute(worker(), ['replace', base, entry, part, join(dir,'fit.glb'), out, ...(req.nativeMaterials ? [source.vpk] : [])],
        { windowsHide: true, timeout: 180000, maxBuffer: 65536 });
    const [triangles, materials, atlas] = z.tuple([z.number().int().positive(), z.number().int().positive(),
        z.number().int().nonnegative()]).parse(stdout.trim().split(/\s+/).map(Number));
    const prefix = entry.slice(0,entry.lastIndexOf('/')) + '/materials/forge_';
    const parts = part === 'both' ? ['body', 'gun'] : [part];
    const extras = parts.flatMap(p => [prefix + p + '.vmat_c', prefix + p + '.vtex_c', prefix + p + '_surface.vtex_c']);
    const expected = req.nativeMaterials ? [entry] : [entry, ...extras];
    const entries = parseVpkDirectoryCached(out);
    if (entries?.length !== expected.length || !expected.every(path =>
        entries.includes(path) && readVpkEntryBytes(out, path)?.length)) throw new Error('validation');
    await assertVpkSafety(out, { context: 'installation', name: 'Model Forge' });
    const result = { ...report, triangles, materials, atlas };
    if (req.action === 'modelExport') {
        const saved = await exportVpkViaDialog(out, exportVpkFileName(req.heroName + '_' + part), [base, ...mods.map(m => m.path)]);
        return saved.exported ? { ...result, state: 'exported', path: saved.path } : { state: 'cancelled' };
    }
    if (req.action !== 'modelInstall') throw new Error('action');
    const payload = new Map(entries.map(path => [path, readVpkEntryBytes(out, path)!]));
    payload.set('model_forge/revision.json', Buffer.from(JSON.stringify({ revision: randomUUID() })));
    const bytes = writeNativeVpk(payload);
    const stock = readVpkEntryBytes(base, entry);
    if (!stock || bytes.length > 96 * 1024 * 1024) throw new Error('validation');
    const staged = join(dir, 'install_dir.vpk');
    await fs.writeFile(staged, bytes, { flag: 'wx' });
    await assertVpkSafety(staged, { context: 'installation', name: 'Model Forge' });
    for (const [path, data] of payload) {
        if (!readVpkEntryBytes(staged, path)?.equals(data)) throw new Error('validation');
    }
    const record: Replacement = { version: 2, entry, path: entry, part, fingerprint, stock: digest(stock), model: digest(await fs.readFile(out)) };
    return { ...result, ...await mutate(dl, req, record, bytes) };
}

export async function runSkinDoctor(dl: string, input: unknown): Promise<PoseResult> {
    const req = poseRequest.parse(input);
    const dir = await fs.mkdtemp(join(tmpdir(), 'grimoire-doctor-'));
    try {
        return await withHeroSkinSource(dl, req.heroName, req.skinSources, async (source): Promise<PoseResult> => {
            if (source.fingerprint !== req.fingerprint) throw new Error('changed');
            if (req.action === 'template' || req.action === 'fit') return buildHeroTemplate(source, req, dir);
            if (req.action.startsWith('model')) return replacement(dl, source, req, dir);
            const path = posePath(source.entry, req.clip);
            if (!path) return { state: 'unsupported' };
            const stock = readVpkEntryBytes(source.base, path);
            const mods = await scanMods(dl);
            const active = await mounted(mods, path);
            const saved = active?.saved?.recipe;
            if (saved?.version === 2) throw new Error('conflict');
            const r: Recipe = { version: 1, joint: req.joint, entry: source.entry, clip: req.clip, degrees: req.degrees,
                fingerprint: source.fingerprint, stock: stock ? digest(stock) : '', path };
            if (req.action === 'undo') return mutate(dl, req, r);
            if (!stock) return { state: 'unsupported', hash: active?.id };
            if (req.action === 'status') {
                const comparison = await compare(source, path, dir, req.joint).catch(() => ({ writable: false }));
                if (comparison.writable === false) return { state: 'unsupported', hash: active?.id, ...comparison };
                if (!active) return { state: 'ready', ...comparison };
                return { state: !saved || saved.stock !== r.stock || saved.fingerprint !== r.fingerprint ? 'stale' : 'installed',
                    hash: active.id, degrees: saved?.degrees ?? 10, joint: saved?.joint, ...comparison };
            }
            if (req.action === 'rebuild') {
                if (!active || active.id !== req.expected) throw new Error('changed');
                if (saved?.joint !== req.joint) throw new Error('changed');
                r.degrees = saved?.degrees ?? 10;
            }
            recipe.parse(r);
            const built = await compile(source, r, dir);
            const { peak, corrected, frames } = built;
            if (Math.abs(peak - req.peak) > 0.25) throw new Error('changed');
            if (req.action === 'rebuild') return { state: 'validated', peak, corrected, frames, degrees: r.degrees, hash: active?.id };
            if (req.action === 'export') {
                const output = await exportVpkViaDialog(built.out, exportVpkFileName(req.heroName + '_' + req.clip), [source.base, ...mods.map(m => m.path)]);
                return { state: output.exported ? 'exported' : 'cancelled', path: output.path, peak, corrected, frames };
            }
            return { ...await mutate(dl, req, r, built.result), peak, corrected, frames };
        });
    } catch (error) {
        if (error instanceof Error && error.message === 'conflict') return { state: 'conflict' };
        throw error;
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
