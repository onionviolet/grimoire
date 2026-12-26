import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ModMetadata } from './metadata';
import { writeNativeVpk } from './nativeVpk';
import { runSkinDoctor, type BackgroundForge } from './skinDoctor';
import { forgeReplacementName } from '../../../src/lib/forgeReplacementName';

const h = vi.hoisted(() => ({
    root: '', slot: '', metadata: undefined as ModMetadata | undefined,
    entry: 'models/heroes_staging/astro/astro.vmdl_c', bytes: 'first',
    fingerprint: '1'.repeat(64), review: 'ok', crop: vi.fn(), decode: vi.fn(),
}));
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const installed = async () => (await fs.stat(h.slot).catch(() => null))
    ? [{ path: h.slot, metaKey: 'test.vpk', enabled: true }] : [];

vi.mock('electron', () => ({
    app: { getPath: () => h.root, getAppPath: () => h.root }, nativeImage: { createFromBuffer: h.decode },
}));
vi.mock('./mods', () => ({
    scanMods: () => installed(), scanModsReadOnly: () => installed(),
    allocateEnabledVpkPath: () => h.slot, runExclusiveModMutation: (fn: () => unknown) => fn(),
}));
vi.mock('./metadata', () => ({
    getModMetadata: () => h.metadata, removeModMetadata: () => { h.metadata = undefined; },
    setModMetadataWithHash: async (_key: string, data: ModMetadata, dest: string) => {
        h.metadata = { ...data, sha256: hash(await fs.readFile(dest)) };
    },
}));
vi.mock('./modSafety', () => ({ assertVpkSafety: vi.fn() }));
vi.mock('./profiles', () => ({ retargetProfileModSha: vi.fn() }));
vi.mock('./modChangeObservation', () => ({ notifyModChanges: vi.fn() }));
vi.mock('./deadlock', () => ({ isPriorityFolderPath: () => false, metaKeyFor: () => 'test.vpk' }));
vi.mock('./launch', () => ({ isDeadlockRunning: () => false }));
vi.mock('./foundryExport', () => ({}));
vi.mock('./heroPoseModels', () => ({
    heroSkinSourceFingerprint: () => h.fingerprint,
    withHeroSkinSource: (_dl: string, _hero: string, _sources: unknown, fn: (s: unknown) => unknown) =>
        fn({ base: join(h.root, 'stock.vpk'), vpk: 'stock', entry: h.entry, fingerprint: h.fingerprint }),
}));
vi.mock('./workers', () => ({}));
vi.mock('./skinTemplate', () => ({
    buildHeroTemplate: (_s: unknown, _r: unknown, _dir: string, io: unknown, picked: (file: string) => void) => {
        if (!io) picked('Model-Sapphire_Dress-012345abcdef.glb');
        return { state: 'validated' };
    },
}));
vi.mock('node:child_process', () => ({
    execFile: (_path: string, args: string[], _opts: unknown, done: (error: unknown, result?: unknown) => void) => {
        const paths = [h.entry, ...['body', 'gun'].flatMap(part =>
            ['.vmat_c', '.vtex_c', '_surface.vtex_c'].map(ext => 'models/heroes_staging/astro/materials/forge_' + part + ext))];
        const bytes = writeNativeVpk(new Map(paths.map(path => [path, Buffer.from(h.bytes)])));
        void fs.writeFile(args[5], bytes).then(() => done(null, { stdout: '120 3 128' }), done);
    },
}));
vi.mock('./forgeReview', () => ({
    reviewModel: async (dir: string) => {
        const sheet = Buffer.alloc(24);
        sheet.write('89504e470d0a1a0a0000000d49484452', 'hex');
        sheet.writeUInt32BE(h.review === 'wrong-size' ? 900 : 1000, 16);
        sheet.writeUInt32BE(1260, 20);
        await fs.writeFile(join(dir, 'review.png'), sheet);
        const image = (h.review === 'tampered' ? '0'.repeat(64) : hash(sheet)) + '.png';
        return { image, rows: [{}, {}] };
    },
}));

const req = { heroName: 'Holliday', skinSources: [], fingerprint: h.fingerprint, expected: null, clip: 'none',
    degrees: 0, peak: 0, part: 'both' };
const status = () => runSkinDoctor(h.root, { ...req, action: 'modelStatus' });

beforeEach(async () => {
    h.root = await fs.mkdtemp(join(tmpdir(), 'forge-id-test-'));
    h.slot = join(h.root, 'test.vpk');
    await fs.writeFile(join(h.root, 'stock.vpk'), writeNativeVpk(new Map([[h.entry, Buffer.from('stock')]])));
    h.metadata = undefined;
    h.bytes = 'first';
    h.review = 'ok';
    h.decode.mockClear().mockReturnValue({
        isEmpty: () => false, getSize: () => ({ width: 1000, height: 1260 }), crop: h.crop,
    });
    h.crop.mockClear().mockReturnValue({
        resize: () => ({ isEmpty: () => false, toPNG: () => Buffer.from('packed') }),
    });
});
afterEach(async () => { await fs.rm(h.root, { recursive: true, force: true }); });

async function stage(source: string) {
    let install!: Parameters<BackgroundForge['capture']>[2], bytes!: Buffer;
    const report = await runSkinDoctor(h.root, { ...req, action: 'modelInstall' }, {
        current: () => true, replacementSource: source, replacementNsfw: true,
        save: vi.fn(), capture: async (_r, data, apply) => { install = apply; bytes = data; return 'stage'; },
    });
    return { report, apply: (expected: string | null) => install(bytes, expected) };
}

it('stores only the packed cell, rejects stale replacement and restores the previous identity on undo', async () => {
    const first = await stage('Amber + Blue');
    expect(h.metadata).toBeUndefined();
    expect(h.crop).toHaveBeenCalledWith({ x: 500, y: 55, width: 480, height: 480 });
    const thumbnailUrl = 'data:image/png;base64,' + Buffer.from('packed').toString('base64');
    const name = 'Holliday · Amber + Blue · Body + Weapon · Model Forge';
    expect(first.report.replacement).toEqual({ name, thumbnailUrl, nsfw: true, part: 'both' });
    const active = await first.apply(null);
    expect(h.metadata).toMatchObject({ modName: name, thumbnailUrl, lockerHero: 'Holliday', nsfw: true });
    expect((await status()).replacement).toEqual(first.report.replacement);
    const original = h.metadata;
    const same = await stage('Alias');
    expect((await same.apply(active.hash!)).replacement).toEqual(first.report.replacement);
    h.bytes = 'next';
    h.review = 'tampered';
    const second = await stage('Ruby');
    await expect(second.apply(null)).rejects.toThrow('changed');
    expect(h.metadata).toEqual(original);
    const updated = await second.apply(active.hash!);
    expect(h.metadata?.modName).toContain('Ruby');
    expect(h.metadata?.thumbnailUrl).toBeUndefined();
    await runSkinDoctor(h.root, { ...req, action: 'modelUndo', expected: updated.hash });
    expect(h.metadata).toEqual(original);
    expect((await status()).replacement).toEqual(first.report.replacement);
    h.metadata = { ...h.metadata, sha256: '3'.repeat(64) };
    expect((await status()).replacement).toBeUndefined();
});

it.each(['tampered', 'wrong-size'])('ignores %s reviews and keeps the picked file label', async review => {
    h.review = review;
    const result = await runSkinDoctor(h.root, { ...req, action: 'modelInstall' });
    expect(h.decode).not.toHaveBeenCalled();
    expect(result.replacement?.name).toBe('Holliday · Sapphire Dress · Body + Weapon · Model Forge');
    expect(result.replacement?.thumbnailUrl).toBeUndefined();
});

it('preserves source labels and strips hidden controls from generated names', () => {
    expect(forgeReplacementName('  Gift\n\u202e Set  ', 'Ivy', 'gun')).toBe('Ivy · Gift Set · Weapon · Model Forge');
    expect(forgeReplacementName(undefined, 'Ivy', 'body')).toBe('Ivy · Body · Model Forge');
});
