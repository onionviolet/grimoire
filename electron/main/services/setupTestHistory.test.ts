import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mod } from '../../../src/types/mod';
import { getSetupTestHistory, recordSetupTest } from './setupTestHistory';
const h = vi.hoisted(() => ({ root: '', mods: [] as Mod[], launch: '', videoPath: '' }));
vi.mock('../utils/paths', () => ({ getUserDataPath: () => h.root }));
vi.mock('./mods', () => ({ scanMods: async () => h.mods, runExclusiveModMutation: async (work: () => Promise<unknown>) => work() }));
vi.mock('./settings', () => ({ loadSettings: () => ({ steamLaunchOptions: h.launch }) }));
vi.mock('./deadlock', () => ({ getCitadelPath: (path: string) => join(path, 'game/citadel'), getGameinfoPath: (path: string) => join(path, 'game/citadel/gameinfo.gi'),
  getGrimoirePath: (path: string) => join(path, 'game/citadel/grimoire'), isReservedPriorityVpkArtifact: (name: string) => /^pak0[1-4]_dir\.vpk$/.test(name) }));
vi.mock('./autoexec', () => ({ getAutoexecPath: (path: string) => join(path, 'game/citadel/cfg/autoexec.cfg') }));
vi.mock('./performanceVideo', () => ({ getVideoPath: (path: string) => h.videoPath || join(path, 'game/citadel/cfg/video.txt') }));
vi.mock('./vpk', () => ({ findChunkSiblingNames: () => [] }));
let game: string;
beforeEach(async () => {
  h.root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'grimoire-setup-tests-'));
  game = join(h.root, 'install'); h.launch = ''; h.videoPath = '';
  const citadel = join(game, 'game/citadel');
  await fs.mkdir(join(citadel, 'cfg'), { recursive: true });
  await fs.writeFile(join(citadel, 'pak01_dir.vpk'), 'base index');
  await fs.writeFile(join(citadel, 'cfg/autoexec.cfg'), 'manual command');
  const path = join(citadel, 'mod_dir.vpk'); await fs.writeFile(path, 'mod bytes');
  h.mods = [{ id: 'a', path, fileName: 'mod_dir.vpk', name: 'Local', enabled: true, priority: 1 } as Mod];
});
afterEach(async () => fs.rm(h.root, { recursive: true, force: true }));
describe('local setup test evidence', () => {
  it('survives reload and treats names as labels, while mod bytes, order, config and launch options invalidate results', async () => {
    const initial = await getSetupTestHistory(game);
    await recordSetupTest(game, initial.current.reviewToken, 'works', 'One full match');
    h.mods[0].name = 'Renamed';
    expect((await getSetupTestHistory(game)).records[0].current).toBe(true);
    const originalPath = h.mods[0].path;
    const globalRoot = join(game, 'game/citadel/grimoire'); await fs.mkdir(globalRoot);
    h.mods[0].path = join(globalRoot, h.mods[0].fileName); await fs.rename(originalPath, h.mods[0].path);
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
    await fs.rename(h.mods[0].path, originalPath); h.mods[0].path = originalPath;
    await fs.writeFile(join(globalRoot, 'pak01_dir.vpk'), 'applied Locker card');
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
    expect((await getSetupTestHistory(game)).current.managedFileCount).toBe(1);
    await fs.unlink(join(globalRoot, 'pak01_dir.vpk'));
    await fs.writeFile(h.mods[0].path, 'new mod bytes');
    expect((await getSetupTestHistory(game)).records[0]).toMatchObject({ current: false, sameBuild: true });
    await fs.writeFile(h.mods[0].path, 'mod bytes'); h.mods[0].priority = 2;
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
    h.mods[0].priority = 1; h.launch = '-new-option';
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
    h.launch = ''; await fs.writeFile(join(game, 'game/citadel/cfg/autoexec.cfg'), 'edited');
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
    await fs.writeFile(join(game, 'game/citadel/pak01_dir.vpk'), 'patched base index');
    expect((await getSetupTestHistory(game)).records[0].sameBuild).toBe(false);
  });
  it('rejects stale feedback and keeps records separate across installations', async () => {
    const initial = await getSetupTestHistory(game);
    await fs.writeFile(h.mods[0].path, 'changed');
    await expect(recordSetupTest(game, initial.current.reviewToken, 'works')).rejects.toThrow('changed since review');
    const current = await getSetupTestHistory(game);
    await recordSetupTest(game, current.current.reviewToken, 'crashes');
    const other = join(h.root, 'other'); await fs.mkdir(join(other, 'game/citadel'), { recursive: true });
    await fs.writeFile(join(other, 'game/citadel/pak01_dir.vpk'), 'base index');
    h.mods = [];
    expect((await getSetupTestHistory(other)).records).toEqual([]);
  });
  it('invalidates evidence when only active video bytes change', async () => {
    const video = join(game, 'game/citadel/cfg/video.txt');
    await fs.writeFile(video, 'video A');
    const initial = await getSetupTestHistory(game);
    await recordSetupTest(game, initial.current.reviewToken, 'works');
    await fs.writeFile(video, 'video B');
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
  });
  it('invalidates evidence when active video path changes even with identical bytes', async () => {
    const active = join(game, 'game/citadel/cfg/video.txt');
    const other = join(h.root, 'steam/userdata/123/1422450/local/cfg/video.txt');
    await fs.writeFile(active, 'same video');
    await fs.mkdir(join(other, '..'), { recursive: true });
    await fs.writeFile(other, 'same video');
    const initial = await getSetupTestHistory(game);
    await recordSetupTest(game, initial.current.reviewToken, 'works');
    h.videoPath = other;
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
  });
  it('invalidates evidence when a previously missing video file appears', async () => {
    const video = join(game, 'game/citadel/cfg/video.txt');
    const initial = await getSetupTestHistory(game);
    await recordSetupTest(game, initial.current.reviewToken, 'works');
    await fs.writeFile(video, 'new video');
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
  });
  it('treats records without the video identity contract as historical', async () => {
    const initial = await getSetupTestHistory(game);
    await recordSetupTest(game, initial.current.reviewToken, 'works');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const configs = [join(game, 'game/citadel/gameinfo.gi'), join(game, 'game/citadel/cfg/autoexec.cfg'), join(game, 'game/citadel/grimoire-performance.json')];
    const configHashes = await Promise.all(configs.map(async path => {
      try { return hash(await fs.readFile(path, 'utf8')); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    }));
    const oldToken = digest({
      installationKey: digest(game),
      baseFingerprint: hash('base index'),
      mods: initial.current.mods.map(({ sha256, priority, placement }) => [sha256, priority, placement]),
      managed: [],
      configs: configHashes,
      launchOptions: '',
    });
    const history = join(h.root, 'setup-test-history.json');
    const records = JSON.parse(await fs.readFile(history, 'utf8'));
    records[0].reviewToken = oldToken;
    await fs.writeFile(history, JSON.stringify(records));
    expect((await getSetupTestHistory(game)).records[0].current).toBe(false);
  });
});
