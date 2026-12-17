import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Real archives end to end. Only the engine, metadata and game session are faked.
const h = vi.hoisted(() => ({ root: '', mods: [] as { id: string; name: string; path: string; fileName: string; enabled: boolean }[], report: [] as unknown[] }));
vi.mock('electron', () => ({ app: { getPath: () => join(h.root, 'user') } }));
vi.mock('./deadlock', () => ({ getCitadelPath: (path: string) => path, metaKeyFor: (path: string) => path }));
vi.mock('./gameSessionMods', () => ({ syncRunningGameModSnapshotFromMods: vi.fn(), assertCanMoveLoadedGameMod: vi.fn() }));
vi.mock('./imprintMods', () => ({ freezeLegacyVpkIndexes: vi.fn() }));
vi.mock('./metadata', () => ({ getModMetadata: () => undefined, setModMetadataWithHash: vi.fn() }));
vi.mock('./modMerger', () => ({ runVpkmergeStdout: async (args: string[]) => JSON.stringify(args.filter(arg => arg.endsWith('_dir.vpk') && !arg.endsWith('pak01_dir.vpk')).map(mod => ({ mod, reports: h.report }))) }));
vi.mock('./mods', () => ({ runExclusiveModMutation: (fn: () => Promise<unknown>) => fn(), scanMods: async () => h.mods }));
vi.mock('./modSafety', () => ({ carryVpkSafety: async () => 'same', assertVpkSafety: vi.fn(), moveSafetySnapshot: vi.fn() }));
vi.mock('./profiles', () => ({ retargetProfileModSha: vi.fn() }));

import { applyGameSkeleton, reviewModCompatibility } from './compatibilityHeal';
import { copyVpkWithout, writeNativeVpk } from './nativeVpk';
import { parseVpkDirectory, readVpkEntryBytes } from './vpk';

const SKELETON = 'models/heroes/nano/nano.vnmskel_c';
const MODEL = 'models/heroes/nano/nano.vmdl_c';
const pack = (files: Record<string, string>) => writeNativeVpk(new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)])));
async function add(slot: number, files: Record<string, string>) {
    const fileName = `pak${String(slot).padStart(2, '0')}_dir.vpk`;
    const path = join(h.root, fileName);
    await fs.writeFile(path, pack(files));
    h.mods.push({ id: `m${slot}`, name: `Mod ${slot}`, path, fileName, enabled: true });
    return path;
}
const offered = async () => (await reviewModCompatibility(h.root)).flatMap(row => row.kind === 'checked' ? row.replacedSkeletons ?? [] : []);

beforeEach(async () => {
    h.root = await fs.mkdtemp(join(tmpdir(), 'game-skeleton-'));
    h.mods = [];
    h.report = [{ entry: SKELETON, kind: 'skeleton', status: 'unsupported', changes: 0, detail: 'Changed reference pose' }];
    await fs.writeFile(join(h.root, 'pak01_dir.vpk'), pack({ [SKELETON]: 'new bones', [MODEL]: 'stock' }));
});
afterEach(() => fs.rm(h.root, { recursive: true, force: true }));

it('offers the game skeleton, removes only that file and keeps the original', async () => {
    const path = await add(8, { [SKELETON]: 'old bones', [MODEL]: 'skin', 'readme.txt': 'hello', 'empty.txt': '' });
    const original = await fs.readFile(path);
    expect(await offered()).toEqual([SKELETON]);
    const result = await applyGameSkeleton(h.root, 'm8');
    expect(result).toMatchObject({ kind: 'repaired', count: 1 });
    expect(parseVpkDirectory(path)?.sort()).toEqual(['empty.txt', MODEL, 'readme.txt'].sort());
    expect(readVpkEntryBytes(path, MODEL)?.toString()).toBe('skin');
    expect(readVpkEntryBytes(path, 'readme.txt')?.toString()).toBe('hello');
    if (result.kind !== 'repaired') throw new Error('Expected a repair');
    expect(await fs.readFile(result.backupPath)).toEqual(original);
    expect(result.backupPath).toContain(createHash('sha256').update(original).digest('hex'));
    expect(await offered()).toEqual([]);
    expect(await applyGameSkeleton(h.root, 'm8')).toEqual({ kind: 'unchanged' });
});

it('leaves a skeleton alone when it is current, unknown to the game, or part of an animated set', async () => {
    const cases: Record<string, string>[] = [
        { [SKELETON]: 'new bones' },
        { 'models/heroes/nano/custom.vnmskel_c': 'old bones' },
        { [SKELETON]: 'old bones', 'models/heroes/nano/clips/run.vnmclip_c': 'clip' },
    ];
    for (const files of cases) {
        h.mods = [];
        const path = await add(8, files);
        const before = await fs.readFile(path);
        expect(await offered()).toEqual([]);
        expect(await applyGameSkeleton(h.root, 'm8')).toEqual({ kind: 'unchanged' });
        expect(await fs.readFile(path)).toEqual(before);
    }
});

it('waits when another enabled mod animates that hero, but not for a different hero', async () => {
    await add(8, { [SKELETON]: 'old bones' });
    await add(9, { 'models/heroes/haze/clips/run.vnmclip_c': 'clip' });
    expect(await offered()).toContain(SKELETON);
    await add(10, { 'models/heroes/nano/clips/run.vnmclip_c': 'clip' });
    expect(await offered()).toEqual([]);
    expect(await applyGameSkeleton(h.root, 'm8')).toEqual({ kind: 'unchanged' });
});

it('prefers the repair the engine can do itself', async () => {
    await add(8, { [SKELETON]: 'old bones' });
    h.report = [{ entry: SKELETON, kind: 'skeleton', status: 'repairable', changes: 1, detail: '' }];
    expect(await offered()).toEqual([]);
});

it('copies a version 2 archive and refuses a missing or split entry', async () => {
    const v1 = pack({ [SKELETON]: 'old', [MODEL]: 'skin' });
    const tree = v1.readUInt32LE(8);
    const header = Buffer.alloc(28);
    v1.copy(header, 0, 0, 12);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(v1.length - 12 - tree, 12);
    const source = join(h.root, 'v2_dir.vpk');
    await fs.writeFile(source, Buffer.concat([header, v1.subarray(12), Buffer.from('stale checksums')]));
    const target = join(h.root, 'out_dir.vpk');
    await copyVpkWithout(source, target, new Set([SKELETON]));
    expect(parseVpkDirectory(target)).toEqual([MODEL]);
    expect(readVpkEntryBytes(target, MODEL)?.toString()).toBe('skin');
    await expect(copyVpkWithout(source, join(h.root, 'no.vpk'), new Set(['nope.txt']))).rejects.toThrow('does not contain');
    await expect(fs.stat(join(h.root, 'no.vpk'))).rejects.toThrow();
    const split = Buffer.from(v1);
    split.writeUInt16LE(0, split.lastIndexOf(Buffer.from('nano\0')) + 5 + 6);
    await fs.writeFile(source, split);
    await expect(copyVpkWithout(source, join(h.root, 'no.vpk'), new Set([MODEL]))).rejects.toThrow('Split');
});
