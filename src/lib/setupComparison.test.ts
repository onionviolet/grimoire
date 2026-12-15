import { expect, it } from 'vitest';
import { compareSetups } from './setupComparison';

it('separates new files, replacements and moves even with duplicate content', () => {
  const mod = (sha256: string, priority: number) => ({ sha256, priority, name: sha256, placement: String(priority) });
  const base = { reviewToken: '', baseFingerprint: 'a', configHash: 'x', lockerHash: 'l', installationKey: 'one', modCount: 4 };
  const old = { ...base, mods: [mod('a', 1), mod('b', 2), mod('a', 3), mod('c', 4)] };
  const next = { ...base, baseFingerprint: 'b', configHash: 'y', mods: [mod('a', 3), mod('a', 5), mod('d', 4), mod('e', 6)] };
  expect(compareSetups(old, next)).toMatchObject({ moved: ['a (1 → 5)'], changed: ['c → d'], added: ['e'], removed: ['b'],
    config: true, locker: false, build: true, legacy: false });
});
