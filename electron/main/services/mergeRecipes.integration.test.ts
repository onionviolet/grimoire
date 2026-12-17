import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MergedModInfo, Mod } from '../../../src/types/mod';
import { deleteMergeRecipe, listMergeRecipes, renameMergeRecipe, reviewMergeRecipe, saveMergeRecipe } from './mergeRecipes';
import type { ModMetadata } from './metadata';
import { analyzeMerge, mergeMods } from './modMerger';
import { writeNativeVpk } from './nativeVpk';
import { parseVpkDirectory, readVpkEntryBytes } from './vpk';
const h = vi.hoisted(() => ({ root: '', mods: [] as Mod[], metadata: {} as Record<string, ModMetadata> }));
vi.mock('electron', () => ({ app: { getPath: () => h.root, getAppPath: () => process.cwd(), getVersion: () => '1.30.1', isPackaged: false } }));
// Keep the real resource path: without a local vpkmerge build (as on CI) the merge needs the bundled binary.
vi.mock('../utils/paths', async importOriginal => ({ ...await importOriginal<typeof import('../utils/paths')>(), getUserDataPath: () => h.root }));
vi.mock('./settings', () => ({ loadSettings: () => ({}) }));
vi.mock('./mods', () => ({ scanMods: async () => {
  const path = join(h.root, 'merged_dir.vpk');
  try { const stat = await fs.stat(path); return [...h.mods, { id: 'merged', path, metaKey: path, fileName: 'merged_dir.vpk', name: 'Merged', enabled: true, priority: 1, size: stat.size } as Mod]; }
  catch { return h.mods; }
}, runExclusiveModMutation: async (work: () => Promise<unknown>) => work(),
  allocateEnabledVpkPath: async () => join(h.root, 'merged_dir.vpk'), disableModUnlocked: vi.fn(), enableModUnlocked: vi.fn() }));
vi.mock('./metadata', () => ({ getModMetadata: (key: string) => h.metadata[key], setModMetadata: (key: string, value: ModMetadata) => { h.metadata[key] = { ...h.metadata[key], ...value }; }, removeModMetadata: (key: string) => { delete h.metadata[key]; } }));
vi.mock('./deadlock', () => ({ metaKeyFor: (path: string) => path }));
vi.mock('./gameSessionMods', () => ({ assertCanMoveLoadedGameMod: () => {}, assertCanMoveLoadedGameMods: () => {}, syncRunningGameModSnapshotFromMods: async () => null }));
vi.mock('./modSafety', () => ({ assertVpkSafety: async () => {}, carryVpkSafety: async () => 'same', moveSafetySnapshot: () => {} }));
vi.mock('./profiles', () => ({ retargetProfileModSha: () => {} }));
vi.mock('./portableProfile', () => ({ encodeShareCode: (text: string) => text }));
vi.mock('./vpkIdentity', () => ({ resolveVpkIdentity: async (path: string) => ({ sha256: createHash('sha256').update(await fs.readFile(path)).digest('hex') }) }));
const policy = { include: ['sounds/'], exclude: ['sounds/drop.txt'] };
async function source(id: string, entries: Record<string, string>, priority: number) {
  const path = join(h.root, `${id}_dir.vpk`);
  await fs.writeFile(path, writeNativeVpk(new Map(Object.entries(entries).map(([path, text]) => [path, Buffer.from(text)]))));
  const mod = { id, path, metaKey: id, name: id, fileName: `${id}_dir.vpk`, priority, enabled: false, size: (await fs.stat(path)).size } as Mod;
  h.mods.push(mod); h.metadata[id] = { gameBananaId: priority, gameBananaFileId: priority + 100 };
  return mod;
}
async function save(name: string, extra: Partial<Parameters<typeof saveMergeRecipe>[1]> = {}) {
  const review = await analyzeMerge(h.root, ['a', 'b'], { flatten: true, respectOrder: true, pathPolicy: policy });
  await saveMergeRecipe(h.root, { name, strict: false, policy, modIds: ['a', 'b'], reviewToken: review.reviewToken!, ...extra });
}
beforeEach(async () => { h.root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'grimoire-merge-recipe-')); h.mods = []; h.metadata = {}; });
afterEach(async () => fs.rm(h.root, { recursive: true, force: true }));
describe('reviewed merge recipes with real VPKs', () => {
  it('saves reusable order and filters, detects changed outputs, and rejects a stale build before installation', async () => {
    await source('a', { 'sounds/shared.txt': 'A', 'sounds/drop.txt': 'drop', 'models/other.txt': 'model' }, 1);
    const b = await source('b', { 'sounds/shared.txt': 'B', 'sounds/only-b.txt': 'only B' }, 2);
    const review = await analyzeMerge(h.root, ['b', 'a'], { flatten: true, respectOrder: true, pathPolicy: policy });
    expect(review.outputPaths).toEqual(['sounds/only-b.txt', 'sounds/shared.txt']);
    expect(review.collisions[0].winnerModId).toBe('b');
    await saveMergeRecipe(h.root, { name: 'Sound mix', strict: false, policy, modIds: ['b', 'a'], reviewToken: review.reviewToken! });
    const recipe = (await listMergeRecipes())[0];
    const loaded = await reviewMergeRecipe(h.root, recipe.id, ['a', 'b']);
    expect(loaded.added).toEqual([]); expect(loaded.changed).toEqual([]);
    await fs.writeFile(b.path, writeNativeVpk(new Map([['sounds/shared.txt', Buffer.from('changed B')], ['sounds/new.txt', Buffer.from('new')]])));
    const changed = await reviewMergeRecipe(h.root, recipe.id, ['a', 'b']);
    expect(changed.changed).toEqual(['sounds/shared.txt']); expect(changed.added).toEqual(['sounds/new.txt']); expect(changed.removed).toEqual(['sounds/only-b.txt']);
    await expect(mergeMods(h.root, ['a', 'b'], { name: 'Mix', sourceOrder: ['b', 'a'], pathPolicy: policy, reviewToken: review.reviewToken })).rejects.toThrow('stale');
    await expect(fs.stat(join(h.root, 'merged_dir.vpk'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('requires explicit same-name overwrite and preserves recipe identity', async () => {
    await source('a', { 'sounds/a.txt': 'A' }, 1);
    await source('b', { 'sounds/b.txt': 'B' }, 2);
    await save('Named');
    await save('Second');
    const original = (await listMergeRecipes())[0];
    const second = (await listMergeRecipes())[1];
    await expect(save('Named', { strict: true })).rejects.toThrow('Confirm overwrite');
    expect((await listMergeRecipes())[0]).toEqual(original);
    await save('Named', { strict: true, overwrite: true });
    const replaced = (await listMergeRecipes())[0];
    expect(replaced.id).toBe(original.id);
    expect(replaced.name).toBe(original.name);
    expect(replaced.strict).toBe(true);
    expect(replaced.sources.map(source => source.name)).toEqual(original.sources.map(source => source.name));
    expect((await listMergeRecipes()).map(recipe => recipe.id)).toEqual([original.id, second.id]);
  });
  it('renames without changing recipe payload and rejects invalid names or collisions', async () => {
    await source('a', { 'sounds/a.txt': 'A' }, 1);
    await source('b', { 'sounds/b.txt': 'B' }, 2);
    await save('First'); await save('Second');
    const [first, second] = await listMergeRecipes();
    await expect(renameMergeRecipe(first.id, 'Second')).rejects.toThrow('already exists');
    await expect(renameMergeRecipe(first.id, '  ')).rejects.toThrow('Invalid');
    await expect(renameMergeRecipe(first.id, 'x'.repeat(121))).rejects.toThrow('Invalid');
    const renamed = await renameMergeRecipe(first.id, '  Renamed  ');
    expect(renamed.name).toBe('Renamed');
    expect({ ...renamed, name: first.name }).toEqual(first);
    expect((await listMergeRecipes()).map(recipe => recipe.id)).toEqual([first.id, second.id]);
  });
  it('deletes recipes, rejects missing IDs and frees a bounded slot', async () => {
    await source('a', { 'sounds/a.txt': 'A' }, 1);
    await source('b', { 'sounds/b.txt': 'B' }, 2);
    for (let index = 0; index < 30; index++) await save(`Recipe ${index}`);
    const records = await listMergeRecipes();
    await expect(save('Recipe 30')).rejects.toThrow('storage is full');
    await expect(deleteMergeRecipe('bad-id')).rejects.toThrow('Invalid');
    await expect(deleteMergeRecipe('00000000-0000-4000-8000-000000000000')).rejects.toThrow('no longer available');
    await deleteMergeRecipe(records[0].id);
    expect((await listMergeRecipes()).length).toBe(29);
    await save('Recipe 30');
    expect((await listMergeRecipes()).length).toBe(30);
  });
  it('rejects malformed save requests', async () => {
    await expect(saveMergeRecipe(h.root, null as never)).rejects.toThrow('Invalid merge recipe save request');
    await expect(saveMergeRecipe(h.root, { name: 'x'.repeat(121), modIds: [], strict: false, policy, reviewToken: 'token' })).rejects.toThrow('Invalid');
  });
  it('reviews nested merges as their actual leaves and builds the same filtered winner set', async () => {
    const a = await source('a', { 'sounds/shared.txt': 'A', 'sounds/drop.txt': 'drop', 'models/other.txt': 'model' }, 1);
    const b = await source('b', { 'sounds/shared.txt': 'B', 'sounds/only-b.txt': 'only B' }, 2);
    const c = await source('c', { 'sounds/only-c.txt': 'C' }, 3);
    await source('parent', { 'sounds/shared.txt': 'stale packed parent' }, 4);
    h.metadata.parent.merged = { id: 'parent-merge', createdAt: new Date().toISOString(), shareCode: '', sources: await Promise.all([a, b].map(async mod => ({ fileName: mod.fileName, modName: mod.name, enabledAtMergeTime: false, priorityAtMergeTime: mod.priority,
      sha256AtMergeTime: createHash('sha256').update(await fs.readFile(mod.path)).digest('hex') }))) } as MergedModInfo;
    const review = await analyzeMerge(h.root, ['parent', c.id], { flatten: true, pathPolicy: policy });
    expect(review.sources.map(source => source.modId).sort()).toEqual(['a', 'b', 'c']);
    const order = [...review.sources].reverse().map(source => source.modId);
    const built = await mergeMods(h.root, ['parent', c.id], { name: 'Reviewed nested mix', sourceOrder: order, reviewToken: review.reviewToken, pathPolicy: policy });
    expect(parseVpkDirectory(built.mod.path)?.filter(path => path.startsWith('sounds/')).sort()).toEqual(['sounds/only-b.txt', 'sounds/only-c.txt', 'sounds/shared.txt']);
    expect(readVpkEntryBytes(built.mod.path, 'sounds/shared.txt')?.toString()).toBe('A');
    expect(h.metadata[built.mod.metaKey].merged?.pathPolicy).toEqual(policy);
  });
});
