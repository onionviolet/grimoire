import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { app } from 'electron';
import { forgeReplacementName } from '../../../src/lib/forgeReplacementName';
import { forgeFileLabel } from '../../../src/lib/forgeIdentity';
import { z } from 'zod';
import { correctionList, jointName, poseRequest, type PoseRequest, type PoseResult } from '../../../src/types/skinDoctor';
import { withHeroSkinSource, heroSkinSourceFingerprint } from './heroPoseModels';
import { allocateGlobalOverlayPath, allocateEnabledVpkPath, disableModUnlocked, runExclusiveModMutation, scanMods, scanModsReadOnly, type Mod } from './mods';
import { metaKeyFor, isPriorityFolderPath } from './deadlock';
import { getModMetadata, removeModMetadata, setModMetadataWithHash, type ModMetadata } from './metadata';
import { retargetProfileModSha } from './profiles';
import { invalidateVpkParseCache, parseVpkDirectoryCached, readVpkEntryBytes } from './vpk';
import { writeNativeVpk } from './nativeVpk';
import { assertVpkSafety } from './modSafety';
import { notifyModChanges } from './modChangeObservation';
import { exportVpkFileName, exportVpkViaDialog } from './foundryExport';
import { isDeadlockRunning } from './launch';
import { reviewModel } from './forgeReview';
import { buildHeroTemplate, type ForgeIO } from './skinTemplate';

const execute = promisify(execFile);
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const recipe = z.object({
    version: z.literal(1), also: correctionList.optional(), joint: jointName.optional(), entry: z.string(), clip: z.string(), degrees: z.number().positive().max(15),
    fingerprint: hash, stock: hash, path: z.string(),
}).strict();
const modelRecipe = z.object({
    version: z.literal(2), entry: z.string(), path: z.string(), part: z.enum(['body','gun','both']),
    fingerprint: hash, stock: hash, model: hash,
}).strict();
type Recipe = z.infer<typeof recipe>;
type Identity = NonNullable<PoseResult['replacement']>;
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

export function worker() {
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
    const extra = r.also?.map(c => c.joint + ':' + c.degrees).join(',');
    const { stdout, stderr } = await execute(binary, [source.base, source.vpk, r.entry, r.path, String(r.degrees), raw,
        r.joint ?? 'head', ...(extra ? [extra] : [])],
        { windowsHide: true, timeout: 90000, maxBuffer: 65536 });
    const [peak, corrected, frames] = stdout.trim().split(/\s+/).map(Number);
    const clip = readVpkEntryBytes(raw, r.path);
    if (!clip || !Number.isInteger(frames) || frames < 1 || !Number.isFinite(peak + corrected)
        || Math.abs(Math.max(0, peak - r.degrees) - corrected) > 0.12) throw new Error('validation');
    const result = writeNativeVpk(new Map([[r.path, clip], ['skin_doctor/recipe.json', Buffer.from(JSON.stringify({ ...r, revision: randomUUID() }))]]));
    const out = join(dir, 'doctor_dir.vpk');
    await fs.writeFile(out, result, { flag: 'wx' });
    if (!readVpkEntryBytes(out, r.path)?.equals(clip)) throw new Error('validation');
    await assertVpkSafety(out, { context: 'installation', prompt: false, name: 'Skin Doctor' });
    const verified = Array.from(stderr.matchAll(/^verified (\w+) ([\d.e+-]+) ([\d.e+-]+)/gm),
        ([, joint, from, to]) => ({ joint, before: Number(from), after: Number(to) }));
    if (extra && verified.length !== (r.also?.length ?? 0) + 1) throw new Error('validation');
    return { out, result, peak, corrected, frames, verified };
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

function installedIdentity(active: NonNullable<Awaited<ReturnType<typeof mounted>>>): Identity | undefined {
    const saved = active.saved?.recipe;
    if (saved?.version !== 2) return;
    const metadata = getModMetadata(active.mod.metaKey);
    if (metadata?.sha256 !== active.id || !metadata.modName) return;
    const image = metadata.thumbnailUrl;
    const thumbnailUrl = image && image.length <= 128 * 1024 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
        ? image : undefined;
    return { name: metadata.modName, part: saved.part, thumbnailUrl, nsfw: metadata.nsfw };
}

// skin-doctor-review.py renders two columns at 200 px per world unit.
// Crop the PACKED subject of the first row, excluding stock and captions.
async function packedThumbnail(dir: string, review: PoseResult['review']) {
    if (!review?.image || !review.rows?.length || review.rows.length > 3) return;
    const file = join(dir, 'review.png');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 24 || stat.size > 12 * 1024 * 1024) return;
    const bytes = await fs.readFile(file);
    const height = review.rows.length * 630;
    if (digest(bytes) + '.png' !== review.image || bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452'
        || bytes.readUInt32BE(16) !== 1000 || bytes.readUInt32BE(20) !== height) return;
    const { nativeImage } = await import('electron');
    const sheet = nativeImage.createFromBuffer(bytes);
    if (sheet.isEmpty() || sheet.getSize().width !== 1000 || sheet.getSize().height !== height) return;
    const thumb = sheet.crop({ x: 500, y: 55, width: 480, height: 480 }).resize({ width: 192, height: 192 });
    if (thumb.isEmpty()) return;
    const png = thumb.toPNG();
    if (png.length && png.length <= 90 * 1024) return 'data:image/png;base64,' + png.toString('base64');
}

async function mutate(dl: string, req: PoseRequest, r: Recipe | Replacement, bytes?: Buffer, current?: () => boolean,
    replacement?: Identity): Promise<PoseResult> {
    const result = await runExclusiveModMutation(async (): Promise<PoseResult> => {
        if (await isDeadlockRunning()) throw new Error('running');
        const active = await mounted(await scanMods(dl), r.path, bytes && r.version === 2 ? req : undefined);
        if ((active?.id ?? null) !== req.expected || (current && !current())) throw new Error('changed');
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
        if (active?.id === id || (active?.saved && JSON.stringify(active.saved.recipe) === JSON.stringify(r))) {
            return { state: 'installed', hash: active.id, degrees: r.version === 1 ? r.degrees : undefined,
                replacement: installedIdentity(active) };
        }
        const dest = active?.mod.path ?? (r.version === 2 && req.nativeMaterials
            ? await allocateGlobalOverlayPath(dl) : await allocateEnabledVpkPath(dl));
        await fs.mkdir(archive(), { recursive: true });
        if (active) await fs.writeFile(backupFile(active.id), active.data);
        const record: Receipt = { recipe: r, previous: active?.id, metadata: active ? getModMetadata(active.mod.metaKey) : undefined };
        const file = receiptFile(id);
        const pending = file + '.' + randomUUID();
        await fs.writeFile(pending, JSON.stringify(record), { flag: 'wx' });
        await fs.rename(pending, file);
        if (current && !current()) throw new Error('changed');
        const identity: ModMetadata = r.version === 2
            ? { modName: replacement?.name ?? forgeReplacementName(undefined, req.heroName, r.part),
                thumbnailUrl: replacement?.thumbnailUrl, nsfw: replacement?.nsfw,
                lockerHero: req.heroName, lockerHeroSource: 'manual' }
            : { modName: req.heroName + ' · Skin Doctor · ' + r.degrees + '° ' + (req.joint ?? 'head') + ' ' + req.clip };
        await commitBytes(dest, bytes, { ...identity, modUid: record.metadata?.modUid,
            priorityMod: isPriorityFolderPath(dest) || undefined }, active);
        return { state: 'installed', hash: id, degrees: r.version === 1 ? r.degrees : undefined, replacement };
    }, { healPath: dl });
    notifyModChanges();
    return result;
}

// The renderer cannot supply these capabilities through the strict IPC schema.
export interface BackgroundForge extends ForgeIO {
    replacementSource?: string;
    replacementNsfw?: boolean;
    current: () => boolean;
    capture: (record: Recipe | Replacement, data: Buffer, apply: (bytes: Buffer, expected: string | null) => Promise<PoseResult>) => Promise<string>;
}
type Staging = Omit<BackgroundForge, 'capture'> & {
    capture: (recipe: Recipe | Replacement, bytes: Buffer, identity?: Identity) => Promise<string>;
};
async function dress(source: Source, dir: string, input: string, out: string, outfit: NonNullable<ForgeIO['outfit']>) {
    const { entry, vpk } = source;
    const firtho = entry === 'models/heroes_wip/nurse/nurse.vmdl_c';
    if (firtho ? outfit.socket !== 'belt' : entry !== 'models/heroes_staging/astro/astro.vmdl_c') throw new Error('source');
    const { socket, trigger, tint } = outfit;
    const rig = trigger === 'off' ? out : join(dir,'motion_dir.vpk');
    await execute(worker(), firtho ? ['refit',vpk,entry,rig] : ['rig',input,entry,rig,...(socket === 'none' ? [] : [socket])],
        { windowsHide: true, timeout: 120000 });
    if (trigger === 'off') return [];
    const { runVpkmerge } = await import('./modMerger');
    const styled = join(dir,'theme_dir.vpk');
    const paths = firtho ? [1,4].map(i => `models/heroes_wip/nurse/firtho/firtho_body${i}.vmat_c`) : ['cloth','capcap'].map(name => entry.slice(0,entry.lastIndexOf('/')) + '/materials/' + name + '.vmat_c');
    const factor = {
        steady: '1', speed: 'clamp(length($ent_abs_velocity)/400,0,1)',
        health: 'clamp(1-$ent_health,0,1)', pulse: '(0.5+0.5*sin($ent_gametime*3))',
    }[trigger];
    const rgb = [1,3,5].map(i => (parseInt(tint.slice(i,i+2),16)/255).toFixed(4)).join(',');
    const expr = 'g_vColorTint1=lerp(float3(1,1,1),float3(' + rgb + '),' + factor + ')';
    await runVpkmerge(['vmat','--vpk',vpk,...paths.flatMap(path => ['--entry',path]),'--set-expr',expr,'--encode-vpk',styled]);
    const payload = new Map<string,Buffer>();
    for (const path of [entry,...paths]) {
        const bytes = readVpkEntryBytes(path === entry ? rig : styled,path);
        if (!bytes?.length) throw new Error('validation');
        payload.set(path,bytes);
    }
    await fs.writeFile(out,writeNativeVpk(payload),{flag:'wx'});
    return paths;
}

async function replacement(dl: string, source: Source, req: PoseRequest, dir: string, io?: Staging, current?: () => boolean): Promise<PoseResult> {
    const { base, entry } = source;
    const part = req.part ?? 'body';
    const mods = current ? await scanModsReadOnly(dl) : await scanMods(dl);
    if (!io && req.action !== 'modelExport') {
        const active = await mounted(mods, entry, req.action === 'modelUndo' ? undefined : req);
        if (req.action === 'modelStatus') return active
            ? { state: 'installed', hash: active.id, replacement: installedIdentity(active) } : { state: 'ready' };
        if ((active?.id ?? null) !== req.expected) throw new Error('changed');
        if (req.action === 'modelUndo') {
            if (active?.saved?.recipe.version !== 2) throw new Error('changed');
            return mutate(dl, req, active.saved.recipe, undefined, current);
        }
    }
    if (io?.outfit && req.heroName === 'Nurse Harrow') {
        if (!io.nativeRig || !req.nativeMaterials || part !== 'both' || io.input) throw new Error('source');
        const out = join(dir,'replacement_dir.vpk');
        const styles = await dress(source,dir,source.vpk,out,io.outfit);
        const entries = [entry,...styles];
        await assertVpkSafety(out, { context: 'installation', prompt: false, name: 'Model Forge' });
        const { runVpkmerge } = await import('./modMerger');
        await runVpkmerge(['model','export','--vpk',source.vpk,'--entry',entry,'--max-texture','128',
            '--clip','cloak_idle_looping','--clip','out_of_combat_run_n','--clip','ability_lurking_terror','--out',join(dir,'rig.glb')]);
        const review = await reviewModel(dir,source.vpk,entry,out,current,false,true);
        if (!review.rows || review.independent === 'unavailable') throw new Error('review '+review.failedAt);
        return packageReplacement(dl,req,source,dir,out,entries,{state:'validated',review},io);
    }
    let picked: string | undefined;
    const report = await buildHeroTemplate(source, req, dir, io, name => { picked = forgeFileLabel(name); });
    if (report.state === 'cancelled') return report;
    const out = join(dir, 'replacement_dir.vpk');
    const nativeRig = io?.nativeRig === true;
    if (io?.outfit && !nativeRig) throw new Error('source');
    const intermediate = io?.outfit ? join(dir,'wardrobe_dir.vpk') : out;
    if (nativeRig && (!req.nativeMaterials || part !== 'both')) throw new Error('source');
    const { stdout } = await execute(worker(), nativeRig
        ? ['wardrobe', source.vpk, entry, join(dir, 'input.glb'), intermediate, join(dir, 'repair.txt')]
        : ['replace', base, entry, part, join(dir,'fit.glb'), out, ...(req.nativeMaterials ? [source.vpk] : [])],
        { windowsHide: true, timeout: 180000, maxBuffer: 65536 });
    const stats = stdout.trim().split(/\s+/).map(Number);
    const physics = nativeRig ? z.tuple([z.number().int().positive(), z.number().int().nonnegative(),
        z.number().int().nonnegative()]).parse(stats.slice(3)) : undefined;
    const [triangles, materials, atlas] = z.tuple([z.number().int().positive(), z.number().int().positive(),
        z.number().int().nonnegative()]).parse(stats.slice(0,3));
    const prefix = entry.slice(0,entry.lastIndexOf('/')) + '/materials/forge_';
    const parts = part === 'both' ? ['body', 'gun'] : [part];
    const extras = parts.flatMap(p => [prefix + p + '.vmat_c', prefix + p + '.vtex_c', prefix + p + '_surface.vtex_c']);
    const styles = io?.outfit ? await dress(source,dir,intermediate,out,io.outfit) : [];
    const expected = req.nativeMaterials ? [entry,...styles] : [entry, ...extras];
    const entries = parseVpkDirectoryCached(out);
    if (entries?.length !== expected.length || !expected.every(path =>
        entries.includes(path) && readVpkEntryBytes(out, path)?.length)) throw new Error('validation');
    await assertVpkSafety(out, { context: 'installation', prompt: false, name: 'Model Forge' });
    const result = { ...report, triangles, materials, atlas,
        physics: physics && { hair: physics[0], moved: physics[1], lod: physics[2] },
        review: await reviewModel(dir, base, entry, out, current, nativeRig) };
    if (req.action === 'modelExport') {
        const saved = await exportVpkViaDialog(out, exportVpkFileName(req.heroName + '_' + part), [base, ...mods.map(m => m.path)]);
        return saved.exported ? { ...result, state: 'exported', path: saved.path } : { state: 'cancelled' };
    }
    if (req.action !== 'modelInstall') throw new Error('action');
    return packageReplacement(dl,req,source,dir,out,entries,result,io,picked);
}

async function packageReplacement(dl:string, req:PoseRequest, source:Source, dir:string, out:string, entries:string[], result:PoseResult, io?: Staging, picked?: string):Promise<PoseResult> {
    const {base,entry,fingerprint} = source;
    const part = req.part ?? 'body';
    const payload = new Map(entries.map(path => [path, readVpkEntryBytes(out, path)!]));
    payload.set('model_forge/revision.json', Buffer.from(JSON.stringify({ revision: randomUUID() })));
    const bytes = writeNativeVpk(payload);
    const stock = readVpkEntryBytes(base, entry);
    if (!stock || bytes.length > 96 * 1024 * 1024) throw new Error('validation');
    const staged = join(dir, 'install_dir.vpk');
    await fs.writeFile(staged, bytes, { flag: 'wx' });
    await assertVpkSafety(staged, { context: 'installation', prompt: false, name: 'Model Forge' });
    for (const [path, data] of payload) {
        if (!readVpkEntryBytes(staged, path)?.equals(data)) throw new Error('validation');
    }
    const record: Replacement = { version: 2, entry, path: entry, part, fingerprint, stock: digest(stock), model: digest(await fs.readFile(out)) };
    const sources = req.skinSources.map(s => getModMetadata(s.metaKey));
    const label = picked || io?.replacementSource || sources.map(s => s?.modName).filter(Boolean).join(' + ');
    const identity: Identity = {
        name: forgeReplacementName(label, req.heroName, part), part,
        nsfw: io?.replacementNsfw || sources.some(s => s?.nsfw) || undefined,
        thumbnailUrl: await packedThumbnail(dir, result.review).catch(() => undefined),
    };
    if (io) return { ...result, state: 'exported', replacement: identity, path: await io.capture(record, bytes, { ...identity }) };
    return { ...result, ...await mutate(dl, req, record, bytes, undefined, identity) };
}

export async function runSkinDoctor(dl: string, input: unknown, background?: BackgroundForge): Promise<PoseResult> {
    const req = poseRequest.parse(input);
    const dir = await fs.mkdtemp(join(tmpdir(), 'grimoire-doctor-'));
    try {
        return await withHeroSkinSource(dl, req.heroName, req.skinSources, async (source): Promise<PoseResult> => {
            if (background) req.fingerprint = source.fingerprint;
            if (source.fingerprint !== req.fingerprint) throw new Error('changed');
            const stage: Staging | undefined = background && {
                ...background,
                capture: (record, data, identity) => background.capture(record, data, async (bytes, expected) => {
                    if (!background.current()) throw new Error('changed');
                    return mutate(dl, { ...req, expected }, record, bytes, background.current, identity);
                }),
            };
            if (req.action === 'template' || req.action === 'fit') return buildHeroTemplate(source, req, dir, stage);
            if (req.action.startsWith('model')) return replacement(dl, source, req, dir, req.action === 'modelInstall' ? stage : undefined, background?.current);
            const path = posePath(source.entry, req.clip);
            if (!path) return { state: 'unsupported' };
            const stock = readVpkEntryBytes(source.base, path);
            const mods = background ? await scanModsReadOnly(dl) : await scanMods(dl);
            const active = await mounted(mods, path);
            const saved = active?.saved?.recipe;
            if (saved?.version === 2) throw new Error('conflict');
            const r: Recipe = { version: 1, also: req.also, joint: req.joint, entry: source.entry, clip: req.clip, degrees: req.degrees,
                fingerprint: source.fingerprint, stock: stock ? digest(stock) : '', path };
            if (req.action === 'undo') return mutate(dl, req, r, undefined, background?.current);
            if (!stock) return { state: 'unsupported', hash: active?.id };
            if (req.action === 'status') {
                const comparison = await compare(source, path, dir, req.joint).catch(() => ({ writable: false }));
                if (comparison.writable === false) return { state: 'unsupported', hash: active?.id, ...comparison };
                if (!active) return { state: 'ready', ...comparison };
                return { state: !saved || saved.stock !== r.stock || saved.fingerprint !== r.fingerprint ? 'stale' : 'installed',
                    hash: active.id, degrees: saved?.degrees ?? 10, joint: saved?.joint, also: saved?.also, ...comparison };
            }
            if (req.action === 'rebuild') {
                if (!active || active.id !== req.expected) throw new Error('changed');
                if (saved?.joint !== req.joint) throw new Error('changed');
                r.also = saved?.also;
                r.degrees = saved?.degrees ?? 10;
            }
            recipe.parse(r);
            const built = await compile(source, r, dir);
            const { peak, corrected, frames } = built;
            if (stage) return { state: 'exported', peak, corrected, frames, verified: built.verified,
                path: await stage.capture(r, built.result) };
            if (req.action !== 'rebuild' && Math.abs(peak - req.peak) > 0.25) throw new Error('changed');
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
