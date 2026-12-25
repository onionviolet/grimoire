import { expect, it } from 'vitest';
import type { Mod } from '../types/mod';
import { buildSourceGroups, initialPicks, mergeSelectionKey } from '../lib/mergeSelection';

const sources = ['a', 'b', 'c'].map((id, priority) => ({
  id, priority, enabled: priority < 2, gameBananaId: 7, installedAt: 'yesterday',
} as Mod));
const draft = { key: mergeSelectionKey(sources), ids: ['a', 'c'] };
const read = (mods: Mod[]) => initialPicks(buildSourceGroups(mods), mods, draft);

it('keeps all enabled files and restores cancelled picks despite list sorting', () => {
  expect(initialPicks(buildSourceGroups(sources), sources)).toEqual({ 'gb:Mod:7': ['a', 'b'] });
  expect(read([...sources].reverse())).toEqual({ 'gb:Mod:7': ['a', 'c'] });
});
it('invalidates reused slots and separates overlapping section IDs', () => {
  expect(read([...sources.slice(0, 2), { ...sources[2], installedAt: 'today' }])).toEqual({ 'gb:Mod:7': ['a', 'b'] });
  expect(buildSourceGroups([...sources, { ...sources[0], id: 'd', sourceSection: 'Sound' }])).toHaveLength(2);
  expect(read(sources.map(m => ({ ...m, enabled: false })))).toEqual({ 'gb:Mod:7': ['a'] });
});
