// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { queueToggles, resolveChange, useQueue } from './modSwitchQueue';
import type { Mod } from '../../types/mod';

it('cancels a repeated switch and refuses changed or ambiguous files', () => {
  const a = { name: 'A', enabled: false, size: 10, path: 'a', installedAt: '1', sha256: '123' } as Mod;
  const b = { ...a, path: 'b', sha256: '456' };
  expect(queueToggles([a])).toBe(false);
  useQueue.setState({ editing: true });
  queueToggles([a, b]);
  queueToggles([b]);
  const [change] = useQueue.getState().pending;
  expect(useQueue.getState().pending).toHaveLength(1);
  expect(resolveChange(change, [b, a])).toBe(a);
  for (const mods of [[], [a, a], [b], [{ ...a, enabled: true }], [{ ...a, installedAt: '2' }]]) {
    expect(resolveChange(change, mods)).toBeNull();
  }
  useQueue.setState({ editing: false, pending: [] });
});
