import { create } from 'zustand';
import { modRestoreKey } from '../../lib/soloRestore';
import type { Mod } from '../../types/mod';

type Change = Pick<Mod, 'name' | 'path' | 'size' | 'installedAt' | 'sha256' | 'enabled'> & { key: string };
interface Queue {
  editing: boolean;
  pending: Change[];
  applying: boolean;
}

export const useQueue = create<Queue>(() => ({ editing: false, pending: [], applying: false }));

// Session only. Never replay toggles automatically on exit or startup.
export function queueToggles(mods: Mod[]) {
  const state = useQueue.getState();
  if (!state.editing) return false;
  if (state.applying) return true;
  const pending = new Map(state.pending.map(item => [item.path, item]));
  for (const mod of mods) {
    const { path, name, size, installedAt, sha256, enabled } = mod;
    if (!pending.delete(path)) pending.set(path, { path, name, size, installedAt, sha256, enabled: !enabled, key: modRestoreKey(mod) });
  }
  useQueue.setState({ pending: [...pending.values()] });
  return true;
}

export function resolveChange(change: Change, mods: Mod[]) {
  const matches = mods.filter(mod => modRestoreKey(mod) === change.key);
  const mod = matches[0];
  return matches.length === 1 && mod.path === change.path && mod.installedAt === change.installedAt &&
    mod.size === change.size && mod.sha256 === change.sha256 && mod.enabled !== change.enabled ? mod : null;
}
