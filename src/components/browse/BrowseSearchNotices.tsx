import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RemovedCheckProgress, RemovedModsSummary } from '../../types/electron';
import { Button, ProgressBar } from '../common/ui';
import { showToast } from '../../stores/toastStore';

/** Says which spelling was searched when the typed one matched nothing. */
export function CorrectedSearchNotice({ typed, corrected }: { typed: string; corrected: string }) {
  const { t } = useTranslation();
  return <p role="status" className="mb-3 text-sm text-text-secondary">{t('browse.search.corrected', { typed, corrected })}</p>;
}

/**
 * Removed mods are known from the local catalog: the last full sync no longer
 * listed them. A few of those are only sync misses, so GameBanana is asked
 * about each one, and only when the player presses the button.
 */
export function RemovedModsPanel({ onChecked }: { onChecked: () => void }) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<RemovedModsSummary | null>(null);
  const [progress, setProgress] = useState<RemovedCheckProgress | null>(null);

  useEffect(() => {
    let current = true;
    void window.electronAPI.getRemovedModsSummary().then(next => { if (current) setSummary(next); }).catch(() => undefined);
    const stop = window.electronAPI.onRemovedCheckProgress(next => setProgress(next.done < next.total ? next : null));
    return () => { current = false; stop(); };
  }, []);

  const check = async () => {
    setProgress({ done: 0, total: summary?.unchecked ?? 0 });
    try {
      const next = await window.electronAPI.checkRemovedMods();
      setSummary(next);
      onChecked();
      if (next.unchecked > 0) showToast(t('browse.removed.partial', { count: next.unchecked }), { tone: 'warning' });
    } catch (error) {
      showToast(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error), { tone: 'error' });
    } finally {
      setProgress(null);
    }
  };

  if (!summary) return null;
  const label = progress ? t('browse.removed.progress', { done: progress.done, total: progress.total }) : '';
  return (
    <section aria-label={t('browse.removed.title')} className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border border-border bg-bg-secondary px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm text-text-primary">{t('browse.removed.count', { count: summary.removed })}</p>
        <p className="text-xs text-text-secondary">{summary.unchecked > 0
          ? t('browse.removed.unchecked', { count: summary.unchecked })
          : t('browse.removed.upToDate')}</p>
      </div>
      {progress ? <div role="status" className="w-56 space-y-1.5">
        <p className="text-xs tabular-nums text-text-secondary">{label}</p>
        <ProgressBar value={progress.done} max={Math.max(1, progress.total)} label={label} />
      </div> : summary.unchecked > 0 && <Button size="sm" onClick={() => void check()}>{t('browse.removed.check')}</Button>}
    </section>
  );
}

/** What can be typed in the search box besides words. */
export function SearchTips() {
  const { t } = useTranslation();
  const tips = [
    ['"cat ears"', t('browse.tips.phrase')], ['-hud', t('browse.tips.exclude')], ['by:name', t('browse.tips.by')],
    ['hero:haze', t('browse.tips.hero')], ['type:sound', t('browse.tips.type')], ['is:removed', t('browse.tips.removed')],
    ['likes:>100', t('browse.tips.likes')], ['after:2026-10', t('browse.tips.dates')],
  ];
  return (
    <details className="text-xs text-text-secondary">
      <summary className="cursor-pointer font-medium hover:text-text-primary">{t('browse.tips.title')}</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        {tips.map(([example, meaning]) => <div key={example} className="contents">
          <dt><code className="text-text-primary">{example}</code></dt>
          <dd>{meaning}</dd>
        </div>)}
      </dl>
    </details>
  );
}
