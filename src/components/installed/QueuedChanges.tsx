import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { getGameRunningStatus, getMods } from '../../lib/api';
import { modRestoreKey } from '../../lib/soloRestore';
import { useAppStore } from '../../stores/appStore';
import type { Mod } from '../../types/mod';
import { Button } from '../common/ui';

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

const running = async () => {
  const status = await getGameRunningStatus();
  return status.running || !!status.lockedModIds?.length;
};

export function QueuedChanges() {
  const { t } = useTranslation();
  const { editing, pending, applying } = useQueue();
  const [locked, setLocked] = useState<boolean>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const value = await running().catch(() => undefined);
      if (!active) return;
      setLocked(value);
      timer = setTimeout(refresh, 5000);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  if (!locked && !editing && !pending.length) return null;
  const remove = (path: string) => useQueue.setState(state => ({ pending: state.pending.filter(item => item.path !== path) }));
  const apply = async () => {
    if (useQueue.getState().applying) return;
    useQueue.setState({ applying: true, editing: false });
    setError(false);
    try {
      for (const item of pending) {
        if (await running()) { setLocked(true); break; }
        const live = resolveChange(item, await getMods());
        const current = resolveChange(item, useAppStore.getState().mods);
        if (!live || !current || current.id !== live.id) { setError(true); break; }
        if (!await useAppStore.getState().toggleMod(live.id)) { setError(true); break; }
        remove(item.path);
      }
    } catch { setError(true); } finally { useQueue.setState({ applying: false }); }
  };
  return <section className="my-2 rounded-lg border border-border bg-bg-secondary p-3 text-sm text-text-primary">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={editing ? 'primary' : 'secondary'} disabled={applying}
        aria-pressed={editing} onClick={() => useQueue.setState({ editing: !editing })}>
        {editing ? t('installed.queue.finish') : t('installed.queue.start')}
      </Button>
      {editing && <p className="text-xs text-text-secondary">{t('installed.queue.hint')}</p>}
      {!!pending.length && <Button size="sm" disabled={applying || locked !== false} onClick={() => void apply()}>
        {locked !== false ? t('installed.queue.wait') : t('installed.queue.apply', { count: pending.length })}
      </Button>}
    </div>
    {pending.map(item => <div key={item.path} className="mt-2 flex items-center justify-between gap-2">
      <span className="break-all">{t(item.enabled ? 'installed.queue.enable' : 'installed.queue.disable', { name: item.name })}</span>
      <Button size="sm" variant="ghost" disabled={applying} onClick={() => { remove(item.path); setError(false); }}>{t('installed.queue.cancel')}</Button>
    </div>)}
    {error && pending.length > 0 && <p role="alert" className="mt-2 text-state-warning">{t('installed.queue.stopped')}</p>}
  </section>;
}
