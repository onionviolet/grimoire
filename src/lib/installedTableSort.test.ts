import { describe, expect, it } from 'vitest';
import type { Mod } from '../types/mod';
import type { ModEntry } from './modEntries';
import { sortInstalledTable } from './installedTableSort';

const entry = (id: string, patch: Partial<Mod> = {}): ModEntry => ({ kind: 'single', key: id, mod: {
  id, name: id, fileName: `${id}.vpk`, metaKey: `${id}.vpk`, path: '', enabled: true, priority: 1, size: 1, installedAt: '2026-01-01', ...patch,
} });
const keys = (entries: ModEntry[]) => entries.map(item => item.key);

describe('sortInstalledTable', () => {
  const entries = [entry('b', { size: 5 }), entry('A', { size: 9, enabled: false }), entry('c', { size: 5 })];
  it('keeps load order without a sort, and never mutates its input', () => {
    expect(keys(sortInstalledTable(entries, null))).toEqual(['b', 'A', 'c']);
    sortInstalledTable(entries, { key: 'name', descending: false });
    expect(keys(entries)).toEqual(['b', 'A', 'c']);
  });
  it('sorts by column and keeps ties in load order both ways', () => {
    expect(keys(sortInstalledTable(entries, { key: 'name', descending: false }))).toEqual(['A', 'b', 'c']);
    expect(keys(sortInstalledTable(entries, { key: 'size', descending: false }))).toEqual(['b', 'c', 'A']);
    expect(keys(sortInstalledTable(entries, { key: 'size', descending: true }))).toEqual(['A', 'b', 'c']);
    expect(keys(sortInstalledTable(entries, { key: 'enabled', descending: false }))).toEqual(['b', 'c', 'A']);
  });
});
