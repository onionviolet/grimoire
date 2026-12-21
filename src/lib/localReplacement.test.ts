import { describe, expect, it } from 'vitest';
import type { Mod } from '../types/mod';
import { findReplaceableLocalMod } from './localReplacement';

const mod = (over: Partial<Mod> & { id: string }): Mod => ({
  name: over.id, fileName: `${over.id}.vpk`, path: `/addons/${over.id}.vpk`, metaKey: `${over.id}.vpk`,
  enabled: false, priority: 1, size: 1, installedAt: '2026-12-01T00:00:00Z', localImport: true, ...over,
});

describe('findReplaceableLocalMod', () => {
  it('matches a local mod by name or by its original file name', () => {
    const skin = mod({ id: 'a', name: 'Neon Haze', sourceFileName: 'neon_haze_v1' });
    expect(findReplaceableLocalMod([skin], ' neon haze ', 'anything.vpk')).toBe(skin);
    expect(findReplaceableLocalMod([skin], 'Renamed', 'Neon_Haze_v1.vpk')).toBe(skin);
    expect(findReplaceableLocalMod([skin], 'Other', 'other.vpk')).toBeNull();
  });

  it('never matches on the packed name every mod can have', () => {
    const packed = mod({ id: 'a', name: 'Neon Haze', sourceFileName: 'pak01_dir' });
    expect(findReplaceableLocalMod([packed], 'Something else', 'pak01_dir.vpk')).toBeNull();
  });

  it('offers nothing when the match is unclear or owned by another flow', () => {
    const name = 'Neon Haze';
    expect(findReplaceableLocalMod([mod({ id: 'a', name }), mod({ id: 'b', name })], name, 'x.vpk')).toBeNull();
    expect(findReplaceableLocalMod([mod({ id: 'a', name, gameBananaId: 5 })], name, 'x.vpk')).toBeNull();
    expect(findReplaceableLocalMod([mod({ id: 'a', name, priorityMod: true })], name, 'x.vpk')).toBeNull();
    expect(findReplaceableLocalMod([
      mod({ id: 'a', name, localGroupId: 'g' }), mod({ id: 'b', name: 'Alt', localGroupId: 'g' }),
    ], name, 'x.vpk')).toBeNull();
  });

  it('still matches a single import that was given its own variant group', () => {
    const alone = mod({ id: 'a', name: 'Neon Haze', localGroupId: 'g' });
    expect(findReplaceableLocalMod([alone], 'Neon Haze', 'x.vpk')).toBe(alone);
  });
});
