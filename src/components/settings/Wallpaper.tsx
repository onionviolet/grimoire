import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { useAppStore } from '../../stores/appStore';
import { readImageDataUrl, showOpenDialog } from '../../lib/api';
import { Button } from '../common/ui';

const defaults = { opacity: 50, blur: 2, overlay: 25 };
type Effects = typeof defaults;
const usePreview = create<{ draft?: Effects }>(() => ({}));

function useEffects() {
  const saved = useAppStore(s => s.settings?.wallpaper);
  const draft = usePreview(s => s.draft);
  return draft ?? saved ?? defaults;
}

export function WallpaperLayer() {
  const src = useAppStore(s => s.appearanceImages.wallpaper);
  const { opacity, blur, overlay } = useEffects();
  if (!src) return null;
  return <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    style={{ opacity: opacity / 100 }}>
    <img src={src} alt="" draggable={false} className="h-full w-full object-cover"
      style={{ filter: 'blur(' + blur + 'px) brightness(' + (1 - overlay / 100) + ')' }} />
  </div>;
}

// Coalesce slider events and persist the last change even after navigating away.
let pending: ReturnType<typeof setTimeout> | undefined;
function preview(next: Effects) {
  usePreview.setState({ draft: next });
  clearTimeout(pending);
  pending = setTimeout(async () => {
    const { settings, saveSettings } = useAppStore.getState();
    try {
      if (settings) await saveSettings({ ...settings, wallpaper: next });
    } finally {
      if (usePreview.getState().draft === next) usePreview.setState({ draft: undefined });
    }
  }, 250);
}

export function WallpaperSettings() {
  const { t } = useTranslation();
  const present = useAppStore(s => !!s.appearanceImages.wallpaper);
  const effects = useEffects();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function update(remove: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      const store = useAppStore.getState();
      if (remove) return await store.removeAppearanceImage('wallpaper');
      const path = await showOpenDialog({
        title: t('settings.wallpaper.choose'),
        filters: [{ name: t('common.fileTypes.images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
      });
      if (!path) return;
      const source = await readImageDataUrl(path);
      const image = new Image();
      image.src = source;
      await image.decode();
      await store.setAppearanceImage('wallpaper', source);
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }
  const labels = {
    opacity: t('settings.wallpaper.opacity'),
    blur: t('settings.wallpaper.blur'),
    overlay: t('settings.wallpaper.overlay'),
  };
  return <section className="mt-5 space-y-3 border-t border-border pt-4">
    <div>
      <h3 className="text-sm font-medium">{t('settings.wallpaper.title')}</h3>
      <p className="text-xs text-text-secondary">{t('settings.wallpaper.hint')}</p>
    </div>
    {present && <div className="grid gap-3 sm:grid-cols-3">
      {(['opacity', 'blur', 'overlay'] as const).map(key =>
        <label key={key} className="grid gap-1 text-xs">
          <span className="flex justify-between gap-1">{labels[key]}
            <span className="tabular-nums">{effects[key]}{key === 'blur' ? 'px' : '%'}</span>
          </span>
          <input type="range" className="w-full min-w-0 accent-accent" min={0}
            max={key === 'blur' ? 24 : 100} value={effects[key]}
            onChange={e => preview({ ...effects, [key]: e.target.valueAsNumber })} />
        </label>)}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update(false)}>
        {present ? t('settings.wallpaper.change') : t('settings.wallpaper.choose')}
      </Button>
      {present && <>
        <Button size="sm" variant="ghost" onClick={() => preview(defaults)}>{t('settings.wallpaper.reset')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void update(true)}>{t('settings.wallpaper.remove')}</Button>
      </>}
    </div>
    {failed && <p role="alert" className="text-xs text-state-warning">{t('settings.wallpaper.error')}</p>}
  </section>;
}
