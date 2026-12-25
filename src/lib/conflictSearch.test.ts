import { describe, expect, it } from 'vitest';
import type { ModConflict } from './api';
import { conflictRowKeys, searchConflict, searchConflicts } from './conflictSearch';

const soundConflict: ModConflict = {
  modA: 'a', modAName: 'Gun sounds', modB: 'b', modBName: 'Sound pack',
  modAIdentity: 'a', modBIdentity: 'b', ignoreKey: 'a::b',
  conflictType: 'file', details: '4 shared files',
  files: ['sounds/one.vsnd_c', 'sounds/two.vsnd_c', 'sounds/three.vsnd_c', 'sounds/solomon/fire.vsnd_c'],
};
const priorityConflict: ModConflict = {
  modA: 'c', modAName: 'Jacket', modB: 'd', modBName: 'Hat',
  modAIdentity: 'c', modBIdentity: 'd', ignoreKey: 'c::d',
  conflictType: 'priority', details: 'Same load-order slot',
};
const conflicts = [soundConflict, priorityConflict];
const mods = new Map([
  ['a', { name: 'Custom weapon audio', fileName: 'pak05_dir.vpk' }],
  ['b', { name: 'Sound pack', fileName: 'pak06_dir.vpk', variant: 'Quiet variant' }],
]);

describe('searchConflicts', () => {
  it('keeps sibling VPKs distinct as the query narrows, changes and clears', () => {
    const sibling = { ...soundConflict, modA: 'c', files: ['sounds/reload.vsnd_c'] };
    const rows = [soundConflict, sibling];
    const keys = conflictRowKeys(rows);
    const search = (q: string) => searchConflicts(rows, mods, q).map(row => keys.get(row.conflict));
    expect(new Set(search('sounds')).size).toBe(2);
    expect(search('reload')).toEqual([keys.get(sibling)]);
    expect(search('solomon')).toEqual([keys.get(soundConflict)]);
    expect(search('')).toEqual(search('sounds'));
    const moved = { ...soundConflict, modA: 'pak09', modB: 'pak01' };
    expect(conflictRowKeys([moved]).get(moved)).toBe(conflictRowKeys([soundConflict]).get(soundConflict));
  });

  it('shows every pair for a blank search, including priority conflicts without files', () => {
    expect(searchConflicts(conflicts, mods, '  ').map((result) => result.conflict)).toEqual(conflicts);
  });

  it('finds shared paths beyond the abbreviated details and trims case-insensitive queries', () => {
    const results = searchConflicts(conflicts, mods, '  SOLOMON  ');
    expect(results).toEqual([{ conflict: soundConflict, files: ['sounds/solomon/fire.vsnd_c'], fileMatch: true }]);
    expect(soundConflict.files).toHaveLength(4);
  });

  it('keeps the full shared-file list when the installed mod name matches', () => {
    expect(searchConflicts(conflicts, mods, 'weapon')).toEqual([
      { conflict: soundConflict, files: soundConflict.files, fileMatch: false },
    ]);
  });

  it('finds either VPK filename', () => {
    expect(searchConflicts(conflicts, mods, 'PAK06_DIR').map((result) => result.conflict)).toEqual([soundConflict]);
  });

  it('finds a conflict by its displayed variant name', () => {
    expect(searchConflicts(conflicts, mods, 'quiet').map(result => result.conflict)).toEqual([soundConflict]);
  });

  it('can find a priority conflict by either mod name without loaded mod metadata', () => {
    expect(searchConflicts(conflicts, new Map(), 'hat')).toEqual([{ conflict: priorityConflict, files: [], fileMatch: false }]);
  });

  it('marks only shared-path matches as file matches', () => {
    expect(searchConflicts(conflicts, mods, '').every((result) => !result.fileMatch)).toBe(true);
    expect(searchConflicts(conflicts, mods, 'pak05').map((result) => result.fileMatch)).toEqual([false]);
    expect(searchConflicts(conflicts, mods, 'sounds/t').map((result) => result.fileMatch)).toEqual([true]);
  });

  it('prefers a mod-name match over a shared-path match and keeps every file', () => {
    expect(searchConflicts(conflicts, mods, 'sound')).toEqual([
      { conflict: soundConflict, files: soundConflict.files, fileMatch: false },
    ]);
  });

  it('returns no results for an unrelated asset', () => {
    expect(searchConflicts(conflicts, mods, 'materials/unknown')).toEqual([]);
  });
});

const fileConflict = {
  conflictType: 'file' as const,
  details: 'Both mods replace the same file',
  files: ['game/citadel/panorama/images/heroes/abrams_card.png'],
  modA: { name: 'Abrams portrait pack', fileName: 'abrams.vpk', variantLabel: 'Portraits' },
  modB: { name: 'Classic cards', sourceFileName: 'classic-cards.zip' },
};

describe('searchConflict', () => {
  it('matches a pasted path fragment and returns the matching path', () => {
    expect(searchConflict(fileConflict, 'GAME/CITADEL/PANORAMA').matchingPaths).toEqual(fileConflict.files);
  });

  it('matches mod metadata and plain-language conflict labels', () => {
    expect(searchConflict(fileConflict, 'classic-cards')).toMatchObject({ matches: true, matchingPaths: [] });
    expect(searchConflict({ ...fileConflict, conflictType: 'priority', files: undefined }, 'same slot')).toMatchObject({ matches: true });
  });
});
