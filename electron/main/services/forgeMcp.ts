import { forgeSourceLabel } from '../../../src/lib/forgeIdentity';
import type { Mod } from '../../../src/types/mod';
import { cancelReferenceFit, fitReference, referenceFit } from './forgeReferenceFit';
import { pickReference } from './forgeSources';
import { portOptions } from './forgePort';
import { autoFit } from './forgeAutoFit';
import { app, shell } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod/v4';
import { hasPendingMetadataRecovery, scanModsReadOnly } from './mods';
import { getActiveDeadlockPath, loadSettings } from './settings';
import { gearEdits, motionOutfit, type ForgeResult, type PoseResult } from '../../../src/types/skinDoctor';
import type { BackgroundForge } from './skinDoctor';

import { forgeFile as file, inheritSources, modelFamilies, modelSources, sourcePage, sourceRequests } from './forgeSources';

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const joint = z.string().regex(/^(head|spine_[0-3]|(?:clavicle|hand|arm_upper|arm_lower|leg_upper|leg_lower|ankle)_[LR])$/);
const source = {
    hero: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9 ._'&-]+$/),
    modId: z.string().min(1).max(300).optional(),
};
const clip = z.string().regex(/^[a-zA-Z0-9_]{1,100}$/);
export const inspect = z.strictObject({ ...source, clip: clip.optional(), joint: joint.optional(), nativeMaterials: z.boolean().optional() });
export const build = z.strictObject({
    ...source, port:portOptions.optional(), kind: z.enum(['port','rig','skin','fit','model','pose','batch']), file: file.optional(),
    outfit: motionOutfit.optional(), nativeRig: z.boolean().optional(), autoFit: z.boolean().optional(), weaponModId: source.modId,
    modIds: z.array(z.string().min(1).max(300)).min(1).max(8).optional(),
    part: z.enum(['body','gun','both']).optional(), nativeMaterials: z.boolean().optional(),
    clip: clip.optional(), corrections: z.array(z.strictObject({ joint, degrees: z.number().positive().max(15) })).min(1).max(19).optional(),
});
export const rank = z.strictObject({ file, heroes: z.array(source.hero).min(1).max(12) });
export async function rankModels(game: string, args: z.infer<typeof rank>) {
    const { rankRigs } = await import('./forgeCompatibility');
    return rankRigs(game,await read(file.parse(args.file)),args.heroes);
}
export const job = z.strictObject({ id: z.uuid() });
export const install = z.strictObject({ id: z.uuid(), sha256: sha, expected: sha.nullable() });
export const undo = z.strictObject({ ...source, clip: clip.optional(), expected: sha });
type Work = z.infer<typeof build>;
type Task = {
    game: string; id: string; created: number; state: 'running' | 'ready' | 'failed' | 'installing' | 'installed';
    port?: Awaited<ReturnType<typeof import('./forgePort').preparePort>>['report'];
    batch?: { modId: string; review?: PoseResult['review']; flags?: number; error?: string }[];
    recipe?: Work; inputHash?: string;
    output?: string; sha256?: string; report?: PoseResult; error?: string;
    apply?: Parameters<BackgroundForge['capture']>[2];
};
const jobs = new Map<string, Task>();
const folder = () => join(app.getPath('userData'), 'Model Forge');
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
let generation = 0;
export function disconnectForge() { generation++; jobs.clear(); }
function active(game: string, epoch: number) {
    return generation === epoch && loadSettings().experimentalMcp === true && getActiveDeadlockPath() === game
        && process.env.GRIMOIRE_MODEL_FORGE_MCP === '1' && !hasPendingMetadataRecovery(game);
}
async function directory() {
    const root = folder();
    await fs.mkdir(root, { recursive: true });
    const stat = await fs.lstat(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('workspace');
    return root;
}
async function read(name: string) {
    const path = join(await directory(), name);
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024 * 1024) throw new Error('file');
    return fs.readFile(path);
}
export async function workspace() {
    const root = await directory();
    const entries = await fs.readdir(root, { withFileTypes: true });
    return { folder: 'Grimoire user data/Model Forge', files: entries.filter(e => e.isFile() && file.safeParse(e.name).success)
        .map(e => e.name).sort().slice(0, 100), clips: ['movement_cornerLean','movement_weaponRun','movement_standing'] };
}
async function request(game: string, args: z.infer<typeof inspect>, selected?: (mod: Mod) => void) {
    const mod = args.modId ? (await scanModsReadOnly(game)).find(m => m.id === args.modId) : undefined;
    if (args.modId && (!mod || mod.metaKey.startsWith('grimoire/'))) throw new Error('source');
    if (mod) selected?.(mod);
    return { heroName: args.hero, skinSources: mod ? [{ metaKey: mod.metaKey, priority: mod.priority }] : [],
        clip: args.clip ?? 'none', joint: args.joint === 'head' ? undefined : args.joint,
        nativeMaterials: args.nativeMaterials, fingerprint: '0'.repeat(64), degrees: 0, peak: 0, expected: null };
}
function capabilities(game: string, epoch: number): BackgroundForge {
    return { current: () => active(game,epoch), save: async () => { throw new Error('unexpected output'); },
        capture: async () => { throw new Error('unexpected patch'); } };
}
export async function inspectOrUndo(game: string, args: z.infer<typeof inspect> | z.infer<typeof undo>) {
    const io = capabilities(game, generation);
    const input = await request(game, args);
    if (!io.current()) throw new Error('changed');
    const reverting = 'expected' in args;
    const { runSkinDoctor } = await import('./skinDoctor');
    const value = await runSkinDoctor(game, { ...input, expected: reverting ? args.expected : null,
        action: reverting ? (args.clip ? 'undo' : 'modelUndo') : (args.clip ? 'status' : 'modelStatus') }, io);
    return { ...value, hash: value.hash ?? null };
}

async function produce(task: Task, args: Work, epoch: number, reviewOnly = false, desktop?: () => boolean) {
    if (args.kind === 'batch') {
        task.batch = [];
        for (const modId of args.modIds!) {
            if (!(desktop ? desktop() : active(task.game, epoch))) throw new Error('changed');
            const item: Task = { game: task.game, id: task.id, state: 'running', created: task.created };
            try {
                let review: PoseResult['review'];
                if (['Celeste','Nurse Harrow'].includes(args.hero)) {
                    const { withHeroSkinSource } = await import('./heroPoseModels');
                    const { reviewOriginal } = await import('./forgeReview');
                    const input = await request(task.game,{hero:args.hero,modId});
                    review = await withHeroSkinSource(task.game,args.hero,input.skinSources,
                        src => reviewOriginal(src,desktop ?? (() => active(task.game, epoch))));
                } else {
                    await produce(item, { hero: args.hero, kind: 'model', part: args.part ?? 'both', modId }, epoch, true, desktop);
                    review = item.report?.review;
                }
                if (!review?.rows) throw new Error('review');
                task.batch.push({ modId, review, flags: review.rows.reduce((n, row) => n + row.flags.length, 0) });
            } catch (error) {
                const reason = error instanceof Error && ['source', 'review'].includes(error.message) ? error.message : 'build';
                task.batch.push({ modId, error: reason });
            }
        }
        task.batch.sort((a,b) => (b.flags ?? -1) - (a.flags ?? -1));
        return;
    }
    const io = capabilities(task.game, epoch);
    if (desktop) io.current = desktop;
    let body: Mod | undefined, weapon: Mod | undefined;
    const input = await request(task.game, args, mod => { body = mod; });
    const root = await directory();
    const save = async (data: Buffer, suffix: string) => {
        if (!io.current() || (!desktop && jobs.get(task.id) !== task)) throw new Error('changed');
        const name = task.id + suffix;
        await fs.writeFile(join(root, name), data, { flag: 'wx' });
        task.output = name;
        task.sha256 = digest(data);
        return name;
    };
    io.save = data => save(data, '.glb');
    io.capture = async (_recipe, bytes, apply) => {
        if (reviewOnly) return 'review';
        const name = await save(bytes, '_dir.vpk');
        task.apply = apply;
        return name;
    };
    const { runSkinDoctor } = await import('./skinDoctor');
    const { withHeroSkinSource } = await import('./heroPoseModels');
    const { runVpkmerge } = await import('./modMerger');
    const exportSource = (sourceInput: typeof input) =>
        withHeroSkinSource(task.game, sourceInput.heroName, sourceInput.skinSources, async ({ vpk, base, entry }) => {
            const temp = await fs.mkdtemp(join(root, 'export-'));
            try {
                const out = join(temp,'skin.glb');
                await runVpkmerge(['model','export','--vpk',vpk,...(vpk === base ? [] : ['--base',base]),'--entry',entry,'--max-texture','512','--out',out]);
                if ((await fs.stat(out)).size > 128 * 1024 * 1024) throw new Error('file');
                return fs.readFile(out);
            } finally { await fs.rm(temp, { recursive: true, force: true }); }
        });
    if (args.kind==='port') {
        const { mobileNames, preparePort } = await import('./forgePort');
        const data=args.file ? await read(file.parse(args.file)) : await exportSource(input);
        const mobile=args.file ? undefined : await withHeroSkinSource(task.game,input.heroName,input.skinSources,async ({vpk,entry})=>{
            const { runVpkmergeStdout }=await import('./modMerger');
            const raw=await runVpkmergeStdout(['model','femodel','--vpk',vpk,'--entry',entry]).catch(()=>null);
            return raw ? mobileNames(JSON.parse(raw)) : [];
        });
        const prepared=await preparePort(task.game,data,args.port??{},mobile,io.current);
        task.port=prepared.report;
        await io.save(prepared.bytes);
        return;
    }
    if (args.weaponModId) {
        io.weapon = await exportSource(await request(task.game, { hero: args.hero, modId: args.weaponModId },
            mod => { weapon = mod; }));
    }
    const refit = args.hero === 'Nurse Harrow' && !!args.outfit;
    if (refit && (args.file || args.outfit?.socket !== 'belt')) throw new Error('source');
    if (args.kind === 'skin' || ((args.kind === 'model' || args.kind === 'fit') && !args.file && !refit)) {
        io.input = await exportSource(input);
        if (args.kind === 'skin') {
            const { inspectGlb } = await import('./skinTemplate');
            inspectGlb(io.input);
            await io.save(io.input);
            return;
        }
    } else if (args.file) io.input = await read(file.parse(args.file));
    if (args.nativeRig && ((!args.file && !refit) || !args.modId || args.kind !== 'model' || args.part !== 'both'
        || !args.nativeMaterials || args.autoFit || args.weaponModId)) throw new Error('source');
    if (args.outfit && (!args.nativeRig || (!refit && args.hero !== 'Holliday'))) throw new Error('source');
    if (args.kind === 'model') {
        const family = args.file ? (await modelFamilies(root, [args.file]).catch(() => undefined))?.[args.file] : undefined;
        io.replacementSource = forgeSourceLabel({ file: args.file, family, body: body?.name,
            weapon: weapon?.name, match: !args.modId });
        io.replacementNsfw = !!(body?.nsfw || weapon?.nsfw);
    }
    io.outfit = args.outfit;
    io.nativeRig = args.nativeRig;
    if (args.file && io.input) {
        task.recipe = args;
        task.inputHash = digest(io.input);
    }
    const [first, ...also] = args.corrections ?? [];
    const action = args.kind === 'model' ? 'modelInstall' : args.kind === 'pose' ? 'install' : args.kind === 'fit' ? 'fit' : 'template';
    const run = (trial: BackgroundForge) => runSkinDoctor(task.game, { ...input, action, part: args.part,
        joint: first?.joint === 'head' ? undefined : first?.joint, degrees: first?.degrees ?? 0, also }, trial);
    task.report = args.autoFit ? await autoFit(io, run, args.part === 'body' && !!args.file && !args.modId) : await run(io);
    io.input = io.weapon = undefined;
    if (!reviewOnly && !task.output) throw new Error(task.report.state);
}
function summary(task: Task) {
    return { id: task.id, state: task.state, output: task.output, sha256: task.sha256,
        port: task.port, installable: task.state === 'ready' && !!task.apply, report: task.report, batch: task.batch, error: task.error };
}
export function start(game: string, args: Work) {
    const pose = args.kind === 'pose';
    if ((args.port && args.kind!=='port') || (args.kind==='port' && (!!args.file===!!args.modId || args.part || args.outfit || args.nativeRig))
        || (args.kind === 'batch') !== !!args.modIds
        || (args.modIds && (args.modId || new Set(args.modIds).size !== args.modIds.length))
        || (args.autoFit && (args.kind !== 'model' || args.part === 'gun'))
        || (args.weaponModId && (!['fit','model'].includes(args.kind) || args.part !== 'both' || args.nativeMaterials))
        || pose !== !!args.clip || pose !== !!args.corrections || (args.file && !['port','fit','model'].includes(args.kind))
        || (args.nativeMaterials && (!args.modId || args.kind !== 'model'))
        || (args.corrections && new Set(args.corrections.map(c => c.joint)).size !== args.corrections.length)) throw new Error('arguments');
    for (const [id,t] of jobs) {
        if (t.state === 'running' || t.state === 'installing') throw new Error('busy');
        if (Date.now() - t.created > 1800000 || jobs.size >= 32) jobs.delete(id);
    }
    if (!active(game,generation)) throw new Error('changed');
    const task: Task = { id: randomUUID(), game, state: 'running', created: Date.now() };
    jobs.set(task.id,task);
    void produce(task,args,generation).then(() => { task.state = 'ready'; }, reason => {
        task.state = 'failed';
        const code = reason instanceof Error ? reason.message : '';
        task.error = ['changed','source','file','conflict','unsupported','validation'].includes(code) ? code :
            /explicit graph mask/.test(code) ? 'unsupported additive joint' : 'Check the selected skin, GLB, joint tracks and local tools.';
    });
    return summary(task);
}
export async function retrieve(game: string, args: z.infer<typeof job> | z.infer<typeof install>) {
    const task = jobs.get(args.id);
    if (!task || task.game !== game || Date.now()-task.created > 1800000 || !active(game,generation)) throw new Error('expired');
    if (!('sha256' in args)) return summary(task);
    return applyTask(task, args);
}

async function applyTask(task: Task, args: z.infer<typeof install>) {
    if (!task.output || !task.apply || task.state !== 'ready' || args.sha256 !== task.sha256) throw new Error('changed');
    task.state = 'installing';
    try {
        const bytes = await read(task.output);
        if (digest(bytes) !== args.sha256) throw new Error('changed');
        const value = await task.apply(bytes, args.expected);
        // An identical recipe can return a previously installed, renamed model.
        if (task.report && value.replacement) task.report.replacement = value.replacement;
        task.state = 'installed';
        task.apply = undefined;
        return { ...summary(task), installedHash: value.hash };
    } catch (error) { task.state = 'ready'; throw error; }
}

// Desktop actions belong to their invoking renderer. No MCP flag, token or shared job ID.
const desktopJobs = new Map<number, Task>();
export function forgetDesktopForge(sender: number) { cancelReferenceFit(sender); desktopJobs.delete(sender); }

const level = z.number().min(0).max(100);
const fileId = z.string().max(300);
async function desktopWorkspace(parent?: string, output?: string) {
    const view = await workspace();
    try {
        const root = await directory();
        if (parent && output) await inheritSources(root, parent, output);
        return { ...view, families: await modelFamilies(root, output ? [...view.files, output] : view.files) };
    } catch {
        // Damaged reference metadata must not block access to the local models.
        console.warn('[Model Forge] Source metadata unavailable');
        return view;
    }
}

async function saveVariant(label: string, bytes: Buffer, parent?: string) {
    if (bytes.length > 128 * 1024 * 1024) throw new Error('file');
    const name = file.parse(label + '-' + digest(bytes).slice(0, 12) + '.glb');
    try { await fs.writeFile(join(await directory(), name), bytes, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await read(name)).equals(bytes)) throw error;
    }
    return { ...await desktopWorkspace(parent, name), file: name };
}

const variantLabel = z.string().trim().regex(/^[A-Za-z0-9_-][A-Za-z0-9_ -]{0,56}$/);
const gameBananaId = z.int().positive();
const desktopRequest = z.discriminatedUnion('action', [
    ...sourceRequests,
    referenceFit,
    z.strictObject({ action: z.literal('cancelReferenceFit') }),
    z.strictObject({ action: z.literal('starterRig') }),
    z.strictObject({ action: z.literal('bakeMotion'), file, text: z.string().min(1).max(1024 * 1024) }),
    z.strictObject({ action: z.literal('exportModel'), file }),
    z.strictObject({ action: z.literal('referenceImage') }),
    z.strictObject({action:z.literal('port'),...source,file:file.optional(),port:portOptions}),
    z.strictObject({action:z.literal('adjust'),file,label:variantLabel,edits:gearEdits}),
    rank.extend({ action: z.literal('rank') }),
    job.extend({ action: z.literal('pack'), sha256: sha, png: z.string().max(6000000),
        motion: z.strictObject({ hair: level, accessory: level, skirt: level, stiffness: level, damping: level, wind: level, collision: z.boolean() }) }),
    z.strictObject({ action: z.literal('tint'), file, label: variantLabel.optional(), material: z.number().int().min(0).max(999), color: z.string().regex(/^#[a-f0-9]{6}$/i) }),
    z.strictObject({ action: z.literal('files') }),
    z.strictObject({ action: z.literal('preview'), file }),
    z.strictObject({ action: z.literal('import') }),
    z.strictObject({ action: z.literal('gameBananaFiles'), modId: gameBananaId }),
    z.strictObject({ action: z.literal('importGameBanana'), modId: gameBananaId, fileId: gameBananaId }),
    z.strictObject({ action: z.literal('portrait'), png: z.string().max(6000000) }),
    z.strictObject({ action: z.literal('review'), image: z.string().regex(/^[a-f0-9]{64}\.png$/) }),
    install.extend({ action: z.literal('install') }),
    z.strictObject({ action: z.literal('stage'), match: z.boolean().optional(), hero: source.hero, modId: z.string().max(300),
        outfit: motionOutfit.optional(), nativeRig: z.boolean().optional(), file: file.optional(), weaponModId: source.modId, autoFit: z.boolean(), nativeMaterials: z.boolean() }),
    z.strictObject({ action:z.literal('creature'), hero:z.enum(['Rem','Pocket','Calico']),
        mode:z.enum(['list','preview','export','library','check']),
        gravity:z.enum(['normal','light','heavy']).optional(), name:z.string().trim().max(48).optional(), target:z.enum(['body','pet']),
        slots:z.strictObject({body:fileId,pet:fileId,portrait:fileId,effects:fileId,sound:fileId}),
        repair:z.boolean() }),
    z.strictObject({ action: z.literal('batch'), hero: source.hero, modIds: build.shape.modIds.unwrap() }),
]);

// Only the selected trial's locally generated review may be inlined. Keep the
// original full-resolution comparison available through the existing review action.
async function comparisonPreview(image?: string) {
    if (!image || !/^[a-f0-9]{64}\.png$/.test(image)) return;
    try {
        const bytes = await read(image);
        if (bytes.length > 6 * 1024 * 1024 || digest(bytes) + '.png' !== image
            || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
            || bytes.readUInt32BE(16) !== 1000 || bytes.readUInt32BE(20) > 630 * 3) return;
        return bytes.toString('base64');
    } catch { return undefined; }
}

export async function desktopForge(game: string, sender: number, input: unknown): Promise<ForgeResult> {
    const args = desktopRequest.parse(input);
    if (args.action === 'creature') {
        const { workshop } = await import('./creatureWorkshop');
        return workshop(game,args);
    }
    if (args.action === 'files') return desktopWorkspace();
    if (args.action === 'sources' || args.action === 'addSource' || args.action === 'removeSource'
        || args.action === 'attachReference' || args.action === 'removeReference') {
        const sources = await modelSources(await directory(), args);
        return sources ? { sources } : { canceled: true };
    }
    if (args.action === 'cancelReferenceFit') return { canceled: cancelReferenceFit(sender) };
    if (args.action === 'referenceImage') {
        const image = await pickReference();
        return image ? { referenceImage: image } : { canceled: true };
    }
    if (args.action === 'exportModel') {
        const { showSaveDialog } = await import('./dialogs');
        const choice = await showSaveDialog({ defaultPath: args.file, filters: [{ name: 'GLB', extensions: ['glb'] }] });
        if (choice.canceled || !choice.filePath) return { canceled: true };
        if (!/\.glb$/i.test(choice.filePath)) throw new Error('file');
        const bytes = await read(args.file);
        const { inspectGlb } = await import('./skinTemplate');
        inspectGlb(bytes);
        await fs.writeFile(choice.filePath, bytes, { flag: 'wx', mode: 0o600 });
        return { exported: args.file };
    }
    if (args.action === 'bakeMotion') {
        const { bakeMotion } = await import('./forgeBake');
        const input = await read(args.file);
        const bytes = bakeMotion(input, args.text);
        if (!(await read(args.file)).equals(input)) throw new Error('changed');
        const saved = await saveVariant('Motion', bytes, args.file);
        return { ...saved, baked: saved.file };
    }
    if (args.action === 'starterRig' || args.action === 'referenceFit') {
        const parent = args.action === 'referenceFit' ? args.file : undefined;
        const input = parent && await read(parent);
        const fit = args.action === 'referenceFit' && input ? await fitReference(sender, input, args) : undefined;
        if (fit?.canceled) return { canceled: true };
        if (input && parent && !(await read(parent)).equals(input)) throw new Error('changed');
        if (fit && !fit.output) return { referenceFit: fit.result };
        const bytes = fit?.output ?? (await import('./forgeStarter')).starterRig();
        return { ...await saveVariant(parent ? 'Fit' : 'Mannequin', bytes, parent), referenceFit: fit?.result };
    }
    if (args.action === 'inspectSkowt') {
        const { inspectSkowt } = await import('./skowtPage');
        return { skowt: await inspectSkowt(args.assetId) };
    }
    if (args.action === 'openSource') {
        await shell.openExternal(sourcePage(args.url).url);
        return {};
    }
    if (args.action === 'rank') return rankModels(game,args);
    if (args.action === 'tint' || args.action === 'adjust') {
        const input = await read(args.file);
        const data = args.action === 'adjust' ? (await import('./forgeAccessory')).adjustGlb(input,args.edits)
            : (await import('./forgePack')).tintGlb(input,args.material,args.color);
        const label = args.action === 'adjust' ? args.label : args.label ?? 'Tint-' + args.color.slice(1);
        return saveVariant(label, data, args.file);
    }
    if (args.action === 'preview') {
        const bytes = await read(args.file);
        const { inspectGlb } = await import('./skinTemplate');
        inspectGlb(bytes);
        return { bytes };
    }
    if (args.action === 'gameBananaFiles' || args.action === 'importGameBanana') {
        const { listModelFiles, importModelFile } = await import('./forgeGameBanana');
        if (args.action === 'gameBananaFiles') return { gameBananaFiles: await listModelFiles(args.modId) };
        const imported = await importModelFile(await directory(), args.modId, args.fileId);
        return { ...await desktopWorkspace(), file: imported[0], imported };
    }
    if (args.action === 'import') {
        const { showOpenDialog } = await import('./dialogs');
        const choice = await showOpenDialog({ properties: ['openFile'], filters: [{ name: 'GLB', extensions: ['glb'] }] });
        const path = choice.filePaths[0];
        if (choice.canceled || !path) return {};
        if (!/\.glb$/i.test(path) || (await fs.stat(path)).size > 128 * 1024 * 1024) throw new Error('file');
        const data = await fs.readFile(path);
        const { inspectGlb } = await import('./skinTemplate');
        inspectGlb(data);
        const name = file.parse('Model-' + basename(path).slice(0,-4).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0,60) + '-' + digest(data).slice(0,12) + '.glb');
        try { await fs.writeFile(join(await directory(),name),data,{ flag: 'wx' }); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await read(name)).equals(data)) throw error;
        }
        return { ...await desktopWorkspace(undefined, name), file: name };
    }
    if (args.action === 'portrait') {
        const { showSaveDialog } = await import('./dialogs');
        const data = Buffer.from(args.png,'base64');
        if (data.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('image');
        const choice = await showSaveDialog({ defaultPath: 'portrait.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
        if (!choice.canceled && choice.filePath) {
            if (!/\.png$/i.test(choice.filePath)) throw new Error('image');
            await fs.writeFile(choice.filePath,data);
        }
        return {};
    }
    const previous = desktopJobs.get(sender);
    if (args.action === 'pack') {
        if (!previous || previous.id !== args.id || previous.game !== game || Date.now()-previous.created > 1800000
            || !['ready','installed'].includes(previous.state) || !previous.recipe?.file || previous.sha256 !== args.sha256
            || !previous.output || !previous.report?.review?.image) throw new Error('expired');
        const work = previous.recipe;
        const image = previous.report.review.image;
        const [model,inputData,comparison] = await Promise.all([read(previous.output),read(previous.recipe.file),read(image)]);
        const portrait = Buffer.from(args.png,'base64');
        if (digest(model) !== args.sha256 || digest(inputData) !== previous.inputHash || digest(comparison)+'.png' !== image
            || portrait.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('changed');
        const { showSaveDialog } = await import('./dialogs');
        const choice = await showSaveDialog({ defaultPath: work.hero + '-character.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }] });
        if (choice.canceled || !choice.filePath) return {};
        if (!/\.zip$/i.test(choice.filePath) || desktopJobs.get(sender) !== previous) throw new Error('changed');
        const { characterPack, materialPack } = await import('./forgePack');
        const donor = work.nativeMaterials ? (await scanModsReadOnly(game)).find(m => m.id === work.modId) : undefined;
        if (work.nativeMaterials && !donor) throw new Error('source');
        const materials = donor ? await materialPack(donor.path) : undefined;
        const archive = characterPack({ hero: work.hero, model, input: inputData, portrait, comparison, motion: args.motion,
            report: previous.report, donor: donor?.name, materials, part: work.part ?? 'body' });
        await fs.writeFile(choice.filePath, archive);
        return { saved: true };
    }
    if (args.action === 'review') {
        const bytes = await read(args.image);
        if (digest(bytes) + '.png' !== args.image || bytes.toString('ascii', 1, 4) !== 'PNG') throw new Error('image');
        if (await shell.openPath(join(await directory(), args.image))) throw new Error('image');
        return {};
    }
    if (args.action === 'install') {
        if (!previous || previous.id !== args.id || previous.game !== game || Date.now() - previous.created > 1800000) throw new Error('expired');
        return applyTask(previous,args);
    }
    if (previous && ['running','installing'].includes(previous.state)) throw new Error('busy');
    if (args.action === 'batch' && new Set(args.modIds).size !== args.modIds.length) throw new Error('source');
    if (args.action === 'stage' && ((!args.match && !args.modId) || (args.weaponModId && args.nativeMaterials))) throw new Error('source');
    const task: Task = { game, id: randomUUID(), state: 'running', created: Date.now() };
    desktopJobs.set(sender, task);
    const current = () => desktopJobs.get(sender) === task && getActiveDeadlockPath() === game && !hasPendingMetadataRecovery(game);
    try {
        if (!current()) throw new Error('changed');
        if (args.action === 'port' && !!args.modId === !!args.file) throw new Error('source');
        const work: Work = args.action === 'port' ? {kind:'port',hero:args.hero,modId:args.modId,file:args.file,port:args.port}
            : args.action === 'batch'
            ? { hero: args.hero, modIds: args.modIds, kind: 'batch', part: 'both' }
            : args.match ? { hero: args.hero, file: file.parse(args.file), autoFit: true, kind: 'model', part: 'body' }
            : { hero: args.hero, modId: args.modId, outfit: args.outfit, nativeRig: args.nativeRig, file: args.file, weaponModId: args.weaponModId, autoFit: args.autoFit,
                nativeMaterials: args.nativeMaterials, kind: 'model', part: 'both' };
        let status: PoseResult | undefined;
        if (args.action === 'stage') {
            const { runSkinDoctor } = await import('./skinDoctor');
            const io = { ...capabilities(game, generation), current };
            status = await runSkinDoctor(game, { ...await request(game, work), action: 'modelStatus' }, io);
        }
        await produce(task, work, generation, false, current);
        task.state = 'ready';
        if (args.action === 'port') return { ...await desktopWorkspace(args.file, task.output), file:task.output, port:task.port };
        return { ...summary(task), status, comparisonPng: await comparisonPreview(task.report?.review?.image) };
    } catch (error) {
        task.state = 'failed';
        throw error;
    }
}
