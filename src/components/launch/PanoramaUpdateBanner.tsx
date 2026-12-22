import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from '../common/ui';
import { getPanoramaUpdateNotice } from '../../lib/api';
import { getActiveDeadlockPath } from '../../lib/appSettings';
import { useAppStore } from '../../stores/appStore';
import { openLaunchReview } from '../../stores/launchPreflightStore';
import { showToast } from '../../stores/toastStore';
import type { PanoramaUpdateNotice } from '../../types/launchPreflight';

const HIDDEN_KEY = 'grimoire.panoramaUpdateHidden';
const RETRY_MS = 60_000;

/** `build:modId` for each mod the player hid. Only the current build's entries are kept. */
function readHidden(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : [];
  } catch { return []; }
}

/**
 * Says that a game update probably broke installed HUD or menu mods, before any
 * launch. The launch review covers Launch Modded only: a player who starts
 * Deadlock from Steam never sees it.
 */
export function PanoramaUpdateBanner() {
  const { t } = useTranslation();
  const path = useAppStore(state => getActiveDeadlockPath(state.settings));
  const mods = useAppStore(state => state.mods);
  const modsLoaded = useAppStore(state => state.modsLoaded);
  const [notice, setNotice] = useState<PanoramaUpdateNotice | null>(null);
  const [hidden, setHidden] = useState(readHidden);
  const [opening, setOpening] = useState(false);
  const request = useRef(0);
  const retry = useRef<number | undefined>(undefined);

  const check = useCallback(async () => {
    const current = ++request.current;
    window.clearTimeout(retry.current);
    const next = await getPanoramaUpdateNotice().catch(() => null);
    if (current !== request.current) return;
    setNotice(next);
    // Steam is still writing the update, and it can finish while Grimoire stays in front.
    if (!next) retry.current = window.setTimeout(() => void check(), RETRY_MS);
  }, []);

  // `mods` is a trigger: disabling or updating a flagged mod answers the warning.
  useEffect(() => {
    if (!path || !modsLoaded) return;
    void check();
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      request.current++;
      window.clearTimeout(retry.current);
      window.removeEventListener('focus', onFocus);
    };
  }, [path, mods, modsLoaded, check]);

  const shown = path && notice ? notice.mods.filter(mod => !hidden.includes(`${notice.build}:${mod.modId}`)) : [];
  if (!notice || !shown.length) return null;

  const text = t('layout.panoramaUpdate.message', { count: shown.length, names: shown.map(mod => mod.modName).join(', ') });

  const review = async () => {
    setOpening(true);
    try {
      if (!await openLaunchReview(shown.map(mod => mod.modId))) await check();
    } catch (err) {
      showToast(String(err).replace(/^Error:\s*/, ''), { tone: 'error' });
    } finally {
      setOpening(false);
    }
  };

  const hide = () => {
    const next = notice.mods.map(mod => `${notice.build}:${mod.modId}`);
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch { /* It may show again next time. */ }
  };

  return (
    <div role="status" className="flex h-11 shrink-0 items-center border-b border-state-warning/30 bg-bg-secondary">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4">
        <AlertTriangle className="h-5 w-5 shrink-0 text-state-warning" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate text-sm text-text-primary" title={text}>{text}</p>
        <Button variant="warning" size="sm" isLoading={opening} onClick={() => void review()}>{t('layout.panoramaUpdate.review')}</Button>
        <button type="button" onClick={hide} aria-label={t('layout.panoramaUpdate.hide')} title={t('layout.panoramaUpdate.hide')}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-text-secondary transition-colors hover:bg-hl/10 hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
