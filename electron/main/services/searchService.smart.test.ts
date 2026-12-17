import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const h = vi.hoisted(() => ({ fetch: vi.fn(), send: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => testDirectory }, BrowserWindow: { getAllWindows: () => [{ webContents: { send: h.send } }] } }));
vi.mock('./gamebanana', () => ({ fetchModFileList: h.fetch }));

import { closeDatabase, saveCachedCategoryTree, updateSyncState, upsertMods, wipeDatabase, type CachedMod } from './modDatabase';
import { checkRemovedMods, getRemovedModsSummary } from './removedMods';
import { searchMods } from './searchService';

const testDirectory = mkdtempSync(join(tmpdir(), 'grimoire-smart-search-'));
const now = Math.floor(Date.now() / 1000);

function row(id: number, name: string, extra: Partial<CachedMod> = {}): CachedMod {
  return {
    id, section: 'Mod', name, dateAdded: 1, dateModified: 1, subCategoryId: null,
    categoryId: null, categoryName: null, submitterName: null, submitterId: null,
    likeCount: 0, viewCount: 0, downloadCount: null, hasFiles: true, isNsfw: false,
    thumbnailUrl: null, audioUrl: null, profileUrl: '', cachedAt: now, ...extra,
  };
}

const nativeSqliteUnavailable = !process.env.CI && (() => {
  try {
    new Database(':memory:').close();
    return false;
  } catch {
    return true;
  }
})();

describe.skipIf(nativeSqliteUnavailable)('smart catalog search', () => {
  const ids = (query: string, options = {}) => searchMods({ query, ...options }).mods.map(mod => mod.id);
  const sync = (lastSync: number) => ['Mod', 'Sound'].forEach(section => updateSyncState({ section, lastSync, totalCount: 1, pagesSynced: 1 }));

  beforeAll(() => {
    upsertMods([
      row(1, 'Maid outfit', { subCategoryId: 42, submitterName: 'Ertplay', likeCount: 30 }),
      row(2, 'Haze bunny', { subCategoryId: 42, likeCount: 5, isNsfw: true }),
      row(3, 'Haze voice', { section: 'Sound', likeCount: 80 }),
      row(4, 'QOL Lock', { submitterName: 'Predi', dateAdded: 2_000_000_000, likeCount: 900 }),
      row(5, 'VivianBanshee skin', { categoryName: 'Skins' }),
      row(6, 'Vindicta red_hot', { submitterName: '100% real' }),
    ]);
    saveCachedCategoryTree('ModCategory', JSON.stringify([{ id: 1, name: 'Skins', itemCount: 1, children: [{ id: 42, name: 'Haze', itemCount: 1 }] }]));
  });
  beforeEach(() => { h.fetch.mockReset(); });
  afterAll(() => { closeDatabase(); rmSync(testDirectory, { recursive: true, force: true }); });

  it('finds a hero\'s skins when the title does not name the hero', () => {
    expect(ids('haze').sort()).toEqual([1, 2, 3]);
    expect(ids('haze maid')).toEqual([1]);
    expect(ids('hero:haze type:mod').sort()).toEqual([1, 2]);
  });

  it('narrows with operators', () => {
    expect(ids('haze -bunny').sort()).toEqual([1, 3]);
    expect(ids('by:ertplay')).toEqual([1]);
    expect(ids('by:100%')).toEqual([6]);
    expect(ids('haze type:sound')).toEqual([3]);
    expect(ids('haze type:sound', { section: 'Mod' })).toEqual([3]);
    expect(ids('is:nsfw')).toEqual([2]);
    expect(ids('is:nsfw', { nsfw: 'sfw' })).toEqual([]);
    expect(ids('likes:>=80').sort()).toEqual([3, 4]);
    expect(ids('after:2033')).toEqual([4]);
  });

  it('still finds parts of words before trying another spelling', () => {
    expect(searchMods({ query: 'banshee' })).toMatchObject({ totalCount: 1, mods: [{ id: 5 }] });
    expect(searchMods({ query: 'banshee' }).correctedQuery).toBeUndefined();
    expect(ids('red_h')).toEqual([6]);
  });

  it('corrects a misspelling and says so', () => {
    expect(searchMods({ query: 'vindcita' })).toMatchObject({ totalCount: 1, correctedQuery: 'vindicta' });
    expect(searchMods({ query: 'qollock' })).toMatchObject({ totalCount: 1, correctedQuery: 'qol lock' });
    expect(searchMods({ query: 'xyzzyplugh' })).toMatchObject({ totalCount: 0 });
    expect(searchMods({ query: 'vindicta' }).correctedQuery).toBeUndefined();
  });

  it('survives anything typed into the box', () => {
    for (const query of ['"', '-', '(', 'a AND', 'NOT', '*', "Tu'er", ':', 'by:', '-""', '%', '\\', '🔥', '"unclosed phrase']) {
      expect(() => searchMods({ query }), query).not.toThrow();
    }
  });

  it('confirms unlisted mods with GameBanana, once, and only lists the gone ones', async () => {
    const old = now - 30 * 86_400;
    upsertMods([row(20, 'Gone skin', { cachedAt: old }), row(21, 'Missed by the sync', { cachedAt: old }), row(22, 'Unreachable', { cachedAt: old })]);
    expect(getRemovedModsSummary()).toEqual({ removed: 0, unchecked: 0 });
    sync(now);
    expect(getRemovedModsSummary()).toEqual({ removed: 0, unchecked: 3 });
    expect(ids('', { onlyRemoved: true })).toEqual([]);
    h.fetch.mockImplementation(async (id: number) => {
      if (id === 22) throw new Error('offline');
      return id === 20 ? { id, files: [], removal: { kind: 'trashed', byOwner: false, reason: 'Copyright' } } : { id, files: [] };
    });
    const [first, second] = await Promise.all([checkRemovedMods(), checkRemovedMods()]);
    expect(first).toEqual({ removed: 1, unchecked: 1 });
    expect(second).toEqual(first);
    expect(h.fetch).toHaveBeenCalledTimes(3);
    expect(h.send).toHaveBeenLastCalledWith('removed-check-progress', { done: 3, total: 3 });
    expect(searchMods({ query: 'is:removed' }).mods).toMatchObject([{ id: 20, removal: { kind: 'trashed', byOwner: false, reason: 'Copyright' } }]);
    expect(ids('', { onlyRemoved: true })).toEqual([20]);
    expect(ids('gone is:trashed')).toEqual([20]);
    expect(searchMods({ query: 'missed' }).mods[0].removal).toBeUndefined();
    await checkRemovedMods();
    expect(h.fetch).toHaveBeenCalledTimes(4);
  });

  it('keeps removed mods through a cache wipe and drops the mark if one comes back', () => {
    wipeDatabase();
    expect(searchMods({}).mods).toMatchObject([{ id: 20, removal: { kind: 'trashed' } }]);
    upsertMods([row(20, 'Gone skin', { cachedAt: now + 100 })]);
    expect(getRemovedModsSummary().removed).toBe(0);
    expect(searchMods({}).mods[0].removal).toBeUndefined();
  });
});
