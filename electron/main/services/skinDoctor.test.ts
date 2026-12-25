import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSkinDoctor, posePath } from './skinDoctor';
import { inspectGlb, attachSockets } from './skinTemplate';
import { readVpkEntryBytes } from './vpk';
import type { PoseRequest } from '../../../src/types/skinDoctor';

const h = vi.hoisted(() => ({ userData: '', root: '', base: '', skin: '', output: '', input: '', running: false, fingerprint: 'f'.repeat(64) }));
vi.mock('electron', () => ({ app: { getPath: () => h.userData, getAppPath: () => process.cwd() } }));
vi.mock('./launch', () => ({ isDeadlockRunning: async () => h.running, readStash: async () => null }));
vi.mock('./dialogs', () => ({
    showOpenDialog: async () => ({ canceled: !h.input, filePaths: [h.input] }),
    showSaveDialog: async () => ({ canceled: !h.output, filePath: h.output }),
}));
vi.mock('./heroPoseModels', () => ({
    heroSkinSourceFingerprint: async () => h.fingerprint,
    withHeroSkinSource: async (_dl: string, _hero: string, _sources: unknown, fn: (s: unknown) => unknown) =>
        fn({ base: h.base, vpk: h.skin, entry: 'models/heroes_staging/astro/astro.vmdl_c', fingerprint: h.fingerprint }),
}));

const entry = 'models/heroes_staging/astro/astro.vmdl_c';
it('allows known hero motions and rejects user-supplied paths', () => {
    expect(posePath(entry, 'movement_cornerLean')).toBe('models/heroes_staging/astro/clips/corner_lean_stand.vnmclip_c');
    expect(posePath(entry, '../../gun')).toBeNull();
    expect(posePath('../hero.vmdl_c', 'movement_cornerLean')).toBeNull();
});
function glb(uri?: string) {
    const json = Buffer.from(JSON.stringify({ nodes: [{ name: 'head' }], skins: [{ joints: [0] }], images: [{ uri }] }));
    const header = Buffer.alloc(20);
    header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(20 + json.length, 8);
    header.writeUInt32LE(json.length, 12); header.write('JSON', 16);
    return Buffer.concat([header, json]);
}
it('imports self-contained models once, bounds previews and cancels portrait export', async () => {
    const { desktopForge } = await import('./forgeMcp');
    const root = await fs.mkdtemp(join(tmpdir(), 'wardrobe-'));
    h.userData = root;
    const invoke = (args: unknown) => desktopForge(root, 7, args);
    try {
        expect(await invoke({ action: 'import' })).toEqual({});
        h.input = join(root, 'foreign.glb');
        await fs.writeFile(h.input, glb('https://example.org/external'));
        await expect(invoke({ action: 'import' })).rejects.toThrow('external');
        await fs.writeFile(h.input, glb());
        const { file } = await invoke({ action: 'import' });
        expect(file).toMatch(/^Model-foreign-/);
        expect((await invoke({ action: 'import' })).files).toEqual([file]);
        expect((await invoke({ action: 'preview', file })).bytes).toEqual(glb());
        await expect(invoke({ action: 'preview', file: '../foreign.glb' })).rejects.toThrow();
        await expect(invoke({ action: 'portrait', png: 'bad' })).rejects.toThrow('image');
        expect(await invoke({ action: 'portrait', png: 'iVBORw0KGgo=' })).toEqual({});
    } finally {
        h.input = h.userData = '';
        await fs.rm(root, { recursive: true, force: true });
    }
});
it('parents sockets to the specified joint and rejects external model files', () => {
    expect(() => inspectGlb(glb('file:///outside'))).toThrow();
    const { out, count } = attachSockets(glb(), [{ name: 'hat', bone: 'head', position: [1,2,3], rotation: [0,0,0,1] }]);
    expect(count).toBe(1);
    expect(inspectGlb(out).nodes[0].children).toEqual([1]);
});

describe.skipIf(!process.env.DOCTOR_GAME)('local game fixtures, isolated install', () => {
    let dl: string;
    const run = (action: PoseRequest['action'], expected: string | null = null, degrees = 10, clip = 'movement_cornerLean') =>
        runSkinDoctor(dl, { action, heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint, clip, degrees, expected, peak: clip === 'movement_cornerLean' ? 28.44 : 10.16 });
    beforeAll(async () => {
        h.root = await fs.mkdtemp(join(tmpdir(), 'doctor-'));
        h.userData = join(h.root, 'userdata');
        dl = join(h.root, 'dl');
        const dir = join(dl, 'game', 'citadel');
        for (const path of [h.userData, join(dir,'addons','.disabled'), join(dir,'grimoire')]) await fs.mkdir(path, {recursive:true});
        await fs.writeFile(join(dir, 'gameinfo.gi'), 'GameInfo {}');
        h.base = join(process.env.DOCTOR_GAME!, 'pak01_dir.vpk');
        h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
        const { runVpkmerge } = await import('./modMerger');
        for (const slot of [14,83]) {
            const skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak' + slot + '_dir.vpk');
            await runVpkmerge(['model', 'export', '--vpk', skin, '--base', h.base, '--entry', entry,
                '--max-texture', '512', '--out', join(h.root, 'skin' + slot + '.glb')]);
        }
    }, 90000);
    afterAll(async () => {
        if (h.root) await fs.rm(h.root, { recursive: true, force: true });
    });
    it('stages multiple joint corrections, rejects modified artifacts, installs and undoes without dialogs', async () => {
        const forge = await import('./forgeMcp');
        const settings = await import('./settings');
        vi.stubEnv('GRIMOIRE_MODEL_FORGE_MCP', '1');
        const prefs = settings.loadSettings();
        const enabled = vi.spyOn(settings, 'loadSettings').mockReturnValue({ ...prefs, experimentalMcp: true });
        const game = vi.spyOn(settings, 'getActiveDeadlockPath').mockReturnValue(dl);
        try {
            const args = { hero: 'Holliday', clip: 'movement_weaponRun' };
            const work = forge.build.parse({ ...args, kind: 'pose', corrections: [
                { joint: 'head', degrees: 5 }, { joint: 'hand_R', degrees: 4 },
                { joint: 'hand_L', degrees: 3 }, { joint: 'spine_2', degrees: 1 },
            ] });
            const { id } = forge.start(dl, work);
            let job = await forge.retrieve(dl, { id });
            while (job.state === 'running') {
                await new Promise(resolve => setTimeout(resolve, 100));
                job = await forge.retrieve(dl, { id });
            }
            expect(job.state, job.error).toBe('ready');
            expect(job.report?.verified).toHaveLength(4);
            const request = { id, sha256: job.sha256!, expected: null };
            const path = join(h.userData, 'Model Forge', job.output!);
            const bytes = await fs.readFile(path);
            await fs.appendFile(path, 'changed');
            await expect(forge.retrieve(dl, request)).rejects.toThrow('changed');
            await fs.writeFile(path, bytes);
            expect((await forge.retrieve(dl, request)).state).toBe('installed');
            const active = await forge.inspectOrUndo(dl, args);
            expect(active.also).toHaveLength(3);
            expect((await forge.inspectOrUndo(dl, { ...args, expected: active.hash! })).state).toBe('undone');
            expect((await forge.inspectOrUndo(dl, args)).hash).toBeNull();
        } finally {
            forge.disconnectForge();
            enabled.mockRestore();
            game.mockRestore();
            vi.unstubAllEnvs();
        }
    }, 90000);
    it('exports, replaces the original trial, revalidates, checks stale actions and restores bytes', async () => {
        const original = join(process.env.DOCTOR_GAME!, 'addons1', 'pak12_dir.vpk');
        const dest = join(dl, 'game', 'citadel', 'addons', 'pak01_dir.vpk');
        await fs.copyFile(original, dest);
        const first = await run('status');
        expect(first.state).toBe('stale');
        expect(first.stockPeak).toBeCloseTo(28.44, 1);
        const masked = await runSkinDoctor(dl, { action: 'status', heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint,
            clip: 'movement_cornerLean', joint: 'arm_upper_R', degrees: 0, expected: null, peak: 88.5 });
        expect(masked.state).toBe('unsupported');
        expect(first.difference).toBeLessThan(0.01);
        expect((await run('rebuild', first.hash)).corrected).toBeCloseTo(18.44, 1);
        expect((await run('export')).state).toBe('cancelled');
        h.output = join(h.root, 'demo_dir.vpk');
        expect((await run('export')).state).toBe('exported');
        const active = await run('install', first.hash, 8);
        expect(active.state).toBe('installed');
        expect(JSON.parse(readVpkEntryBytes(dest,'skin_doctor/recipe.json')!.toString()).degrees).toBe(8);
        await expect(run('undo', first.hash)).rejects.toThrow('changed');
        h.fingerprint = 'e'.repeat(64);
        expect((await run('status')).state).toBe('stale');
        expect((await run('rebuild', active.hash)).corrected).toBeCloseTo(20.44, 1);
        h.running = true;
        await expect(run('undo', active.hash)).rejects.toThrow('running');
        h.running = false;
        const newer = await run('install', active.hash, 7);
        expect((await run('undo', newer.hash)).state).toBe('undone');
        expect((await run('status')).hash).toBe(active.hash);
        expect((await run('undo', active.hash)).state).toBe('undone');
        expect(await fs.readFile(dest)).toEqual(await fs.readFile(original));
        h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak83_dir.vpk');
        const wrist = (action: PoseRequest['action'], expected: string | null = null) =>
            runSkinDoctor(dl, { action, heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint,
                clip: 'movement_weaponRun', joint: 'hand_R', degrees: 5, expected, peak: 24.108 });
        const adjusted = await wrist('install');
        expect(adjusted.corrected).toBeCloseTo(19.108, 1);
        expect((await wrist('status')).joint).toBe('hand_R');
        expect((await wrist('undo', adjusted.hash)).state).toBe('undone');
        const fresh = await run('install', null, 5, 'movement_weaponRun');
        expect(fresh.corrected).toBeCloseTo(5.16, 1);
        expect((await run('undo', fresh.hash, 5, 'movement_weaponRun')).state).toBe('undone');
        expect((await run('status', null, 5, 'movement_weaponRun')).state).toBe('ready');
        await fs.copyFile(h.output, join(dl, 'game', 'citadel', 'addons', 'pak03_dir.vpk'));
        expect((await run('status')).state).toBe('conflict');
    }, 120000);
    it('reviews the linked Cool Mita model against stock primary clips', async () => {
        h.input = join(h.root, 'skin14.glb');
        h.output = join(h.root,'body_dir.vpk');
        h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
        const linked = await runSkinDoctor(dl, { action: 'modelExport', heroName: 'Holliday', skinSources: [],
            fingerprint: h.fingerprint, clip: 'none', degrees: 0, expected: null, peak: 0, part: 'both', nativeMaterials: true });
        expect(linked.atlas).toBe(0);
        expect(linked.materials).toBe(9);
        expect(linked.triangles).toBe(25030);
        expect(linked.review?.failedAt).toBeUndefined();
        expect(linked.review?.rows).toHaveLength(linked.clips!);
        expect(linked.review?.rows?.map(r => r.clip)).toContain('primary_run_n');
        // Surface-only transfer measured 2.05 to 2.96 percentage points above stock.
        // Keep the stricter review flags for the remaining run and crouch outliers.
        const rows = linked.review!.rows!;
        expect(rows.find(r => r.clip === 'primary_stand_idle')?.flags).not.toContain('stretchPct');
        expect(rows.find(r => r.clip === 'primary_crouch_idle')?.flags).toContain('stretchPct');
        for (const row of rows) expect(row.peaks.stretchPct).toBeLessThan(0.5);
        if (process.env.FORGE_DOTNET) expect(linked.review?.independent).toMatchObject({ bones: 96 });
        expect(linked.review?.image).toMatch(/^[a-f0-9]{64}\.png$/);
        const image = await fs.readFile(join(h.userData, 'Model Forge', linked.review!.image!));
        expect(image.toString('ascii', 1, 4)).toBe('PNG');
    }, 180000);
    it('packs body and weapon models, replaces only owned files and restores the exact model', async () => {
        const model = (action: PoseRequest['action'], expected: string | null = null, part = 'body', nativeMaterials = false) =>
            runSkinDoctor(dl, { action, heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint,
                clip: 'none', degrees: 0, expected, peak: 0, part, nativeMaterials });
        const entry = 'models/heroes_staging/astro/astro.vmdl_c';
        const addons = join(dl,'game','citadel','addons');
        h.input = '';
        expect((await model('modelInstall')).state).toBe('cancelled');
        h.input = join(h.root, 'skin14.glb');
        h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
        h.output = join(h.root,'both_dir.vpk');
        const exported = await model('modelExport', null, 'both');
        for (const part of ['body','gun']) {
            const prefix = 'models/heroes_staging/astro/materials/forge_' + part;
            expect(readVpkEntryBytes(h.output, prefix + '_surface.vtex_c')?.length).toBeGreaterThan(1024);
        }
        expect(exported.triangles).toBeGreaterThan(1000);
        const body = readVpkEntryBytes(h.output,entry)!;
        expect(body.length).toBeGreaterThan(10000);
        h.input = join(h.root, 'skin83.glb');
        const active = await model('modelInstall');
        expect(active.triangles).toBeGreaterThan(1000);
        h.input = join(h.root, 'skin14.glb');
        expect(active.hash).toBeTruthy();
        expect((await model('modelStatus')).hash).toBe(active.hash);
        await expect(model('modelUndo')).rejects.toThrow('changed');
        const weapon = await model('modelInstall',active.hash,'gun');
        expect(weapon.triangles).toBeGreaterThan(100);
        expect((await model('modelUndo',weapon.hash)).state).toBe('undone');
        expect((await model('modelStatus')).hash).toBe(active.hash);
        expect((await model('modelUndo',active.hash)).state).toBe('undone');
        expect((await model('modelStatus')).state).toBe('ready');
        await fs.copyFile(h.output, join(addons,'pak07_dir.vpk'));
        expect((await model('modelStatus')).state).toBe('conflict');
        expect((await model('modelInstall')).state).toBe('conflict');
    }, 300000);
    it('mounts both parts above the active skin and undo leaves that source intact', async () => {
        const dir = join(dl, 'game', 'citadel');
        await fs.copyFile(join(process.env.DOCTOR_GAME!, 'gameinfo.gi'), join(dir, 'gameinfo.gi'));
        h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
        h.input = join(h.root, 'skin14.glb');
        const source = join(dir,'addons','pak02_dir.vpk');
        await fs.copyFile(h.skin, source);
        const model = (action: PoseRequest['action'], expected: string | null = null) =>
            runSkinDoctor(dl, { action, heroName: 'Holliday', skinSources: [{ metaKey: 'pak02_dir.vpk', priority: 2 }],
                fingerprint: h.fingerprint, clip: 'none', degrees: 0, peak: 0, part: 'both', nativeMaterials: true, expected });
        expect((await model('modelStatus')).state).toBe('ready');
        const active = await model('modelInstall');
        expect(active.state).toBe('installed');
        expect((await model('modelStatus')).hash).toBe(active.hash);
        expect((await model('modelUndo', active.hash)).state).toBe('undone');
        expect((await model('modelStatus')).state).toBe('ready');
        expect((await fs.readFile(source)).equals(await fs.readFile(h.skin))).toBe(true);
    }, 180000);
    it.skipIf(!process.env.FORGE_GLB || !process.env.FORGE_PNG)('exports a reviewed wardrobe pack with cancel and window isolation', async () => {
        const { desktopForge, forgetDesktopForge } = await import('./forgeMcp');
        const { defaultMotion } = await import('../../../src/lib/forgePhysics');
        const settings = await import('./settings');
        const game = vi.spyOn(settings, 'getActiveDeadlockPath').mockReturnValue(dl);
        try {
            const dir = join(dl,'game','citadel');
            await fs.copyFile(join(process.env.DOCTOR_GAME!, 'gameinfo.gi'), join(dir,'gameinfo.gi'));
            h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
            await fs.copyFile(h.skin, join(dir,'addons','pak02_dir.vpk'));
            const { scanModsReadOnly } = await import('./mods');
            const modId = (await scanModsReadOnly(dl)).find(m => m.metaKey === 'pak02_dir.vpk')!.id;
            h.input = process.env.FORGE_GLB!;
            const { file } = await desktopForge(dl,22,{ action: 'import' });
            const staged = await desktopForge(dl,22,{ action:'stage',hero:'Holliday',modId,file,nativeMaterials:true,nativeRig:true,autoFit:false });
            expect(staged.report?.physics?.hair).toBe(4);
            const png = (await fs.readFile(process.env.FORGE_PNG!)).toString('base64');
            const request = { action:'pack', id:staged.id, sha256:staged.sha256, png, motion:defaultMotion };
            await expect(desktopForge(dl,23,request)).rejects.toThrow('expired');
            h.output = '';
            expect(await desktopForge(dl,22,request)).toEqual({});
            h.output = join(h.root,'wardrobe.zip');
            expect((await desktopForge(dl,22,request)).saved).toBe(true);
            expect((await fs.stat(h.output)).size).toBeGreaterThan(1000000);
        } finally {
            h.input = h.output = '';
            forgetDesktopForge(22);
            game.mockRestore();
        }
    },180000);
    it('stages on the desktop with MCP off and isolates install rights by window', async () => {
        const { desktopForge, forgetDesktopForge } = await import('./forgeMcp');
        const settings = await import('./settings');
        const game = vi.spyOn(settings, 'getActiveDeadlockPath').mockReturnValue(dl);
        vi.stubEnv('GRIMOIRE_MODEL_FORGE_MCP', '0');
        try {
            const dir = join(dl,'game','citadel');
            await fs.copyFile(join(process.env.DOCTOR_GAME!, 'gameinfo.gi'), join(dir,'gameinfo.gi'));
            h.skin = join(process.env.DOCTOR_GAME!, 'addons', 'pak14_dir.vpk');
            await fs.copyFile(h.skin, join(dir,'addons','pak02_dir.vpk'));
            const { scanModsReadOnly } = await import('./mods');
            const modId = (await scanModsReadOnly(dl)).find(m => m.metaKey === 'pak02_dir.vpk')!.id;
            const staged = await desktopForge(dl, 22, { action: 'stage', hero: 'Holliday', modId, nativeMaterials: true, autoFit: true });
            if (!('report' in staged)) throw new Error('missing report');
            expect(staged.report?.autoFit?.selected).toBe(12);
            const request = { action: 'install', id: staged.id, sha256: staged.sha256, expected: null };
            await expect(desktopForge(dl, 23, request)).rejects.toThrow('expired');
            await expect(desktopForge(dl, 22, request)).resolves.toMatchObject({ installedHash: staged.sha256 });
            await expect(desktopForge(dl, 22, request)).rejects.toThrow('changed');
            const undo = await runSkinDoctor(dl, { action: 'modelUndo', heroName: 'Holliday', skinSources: [],
                fingerprint: h.fingerprint, clip: 'none', degrees: 0, peak: 0, expected: staged.sha256 });
            expect(undo.state).toBe('undone');
        } finally {
            forgetDesktopForge(22);
            game.mockRestore();
            vi.unstubAllEnvs();
        }
    }, 300000);
    it('fits a source mesh to the hero in background Blender', async () => {
        h.input = join(h.root, 'skin14.glb');
        h.output = join(h.root, 'template.glb');
        expect((await run('template')).clips).toBeGreaterThan(0);
        h.output = join(h.root, 'fit.glb');
        const result = await run('fit');
        expect(result.weighted).toBeGreaterThan(1000);
        expect(result.clips).toBeGreaterThan(0);
        expect(result.attachments).toBeGreaterThan(0);
        h.output = join(h.root, 'weapon.glb');
        const weapon = await runSkinDoctor(dl, { action: 'fit', heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint,
            clip: 'none', degrees: 0, expected: null, peak: 0, part: 'gun' });
        expect(weapon.weighted).toBeGreaterThan(100);
    }, 180000);
});
