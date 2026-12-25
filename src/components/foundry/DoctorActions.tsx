import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, SegmentedControl } from '../common/ui';
import { useAppStore } from '../../stores/appStore';
import type { PoseRequest, PoseResult } from '../../types/skinDoctor';
import type { PoseReading } from '../../lib/skinDoctor';

export type DoctorSource = Pick<PoseRequest, 'heroName' | 'skinSources' | 'fingerprint'>;
type Props = { source: DoctorSource; reading: PoseReading | null; limit: number; onChange: (limit: number) => void };

export function DoctorActions({ source, reading, limit, onChange }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<PoseResult>();
  const [result, setResult] = useState<PoseResult>();
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [part, setPart] = useState<'body' | 'gun'>('body');
  const clip = reading?.name ?? 'none';
  const peak = reading?.peak ?? 0;
  const { heroName, fingerprint, skinSources } = source;
  useEffect(() => {
    let cancelled = false;
    const request = { heroName, fingerprint, skinSources, clip, peak, expected: null, degrees: 0 };
    void (async () => {
      const value = await window.electronAPI.skinDoctor({ ...request, action: 'status' });
      if (cancelled) return;
      setStatus(value);
      if (value.state === 'stale' && value.hash) {
        const verified = await window.electronAPI.skinDoctor({ ...request, action: 'rebuild', expected: value.hash });
        if (!cancelled) setStatus({ ...value, ...verified });
      }
    })().catch(reason => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [heroName, fingerprint, skinSources, clip, peak, revision]);

  const act = async (action: PoseRequest['action']) => {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const value = await window.electronAPI.skinDoctor({ ...source, clip, peak, degrees: limit, expected: status?.hash ?? null, action, part });
      if (value.state === 'conflict' || value.state === 'unsupported') setStatus(value);
      else if (value.state !== 'cancelled') setResult(value);
      if (value.state === 'installed' || value.state === 'undone') {
        setStatus(undefined);
        if (value.state === 'undone') onChange(0);
        refresh(n => n + 1);
        await useAppStore.getState().loadMods({ silent: true, force: true });
      }
    } catch (reason) {
      setError(String(reason));
    } finally { setBusy(false); }
  };
  const canBuild = !!reading && !!limit && !!status && ['ready','installed','validated'].includes(status.state);
  return <fieldset className="min-w-0 space-y-2" disabled={busy}>
    {status?.difference !== undefined && <p>{t(status.difference < 1 ? 'foundry.skin.doctor.shared' : 'foundry.skin.doctor.differs',
      { peak: status.stockPeak?.toFixed(1), difference: status.difference.toFixed(1) })}</p>}
    {status?.state === 'unsupported' && reading && <p>{t('foundry.skin.doctor.previewOnly')}</p>}
    {status?.state === 'conflict' && <p className="text-state-warning">{t('foundry.skin.doctor.conflict')}</p>}
    {status?.state === 'stale' && <p>{t('foundry.skin.doctor.stale')}</p>}
    {status?.state === 'validated' && <div className="space-y-1">
      <p>{t('foundry.skin.doctor.validated', { degrees: status.degrees, peak: status.corrected?.toFixed(1) })}</p>
      <Button size="sm" variant="secondary" onClick={() => onChange(status.degrees ?? 0)}>{t('foundry.skin.doctor.load')}</Button>
    </div>}
    {status?.state === 'installed' && <p role="status" className="text-state-success">{t('foundry.skin.doctor.installed', { degrees: status.degrees })}</p>}
    {reading && <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={!canBuild} onClick={() => void act('export')}>{t('foundry.skin.doctor.export')}</Button>
      <Button size="sm" disabled={!canBuild} onClick={() => void act('install')}>{t('foundry.skin.doctor.install')}</Button>
      {status?.hash && <Button size="sm" variant="secondary" onClick={() => void act('undo')}>{t('foundry.skin.doctor.undo')}</Button>}
    </div>}
    <details>
      <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.template')}</summary>
      <div className="space-y-2 pt-2">
        <p>{t('foundry.skin.doctor.transfer')}</p>
        <SegmentedControl label={t('foundry.skin.doctor.part')} value={part} onChange={setPart}
          options={[{ value: 'body', label: t('foundry.skin.doctor.body') }, { value: 'gun', label: t('foundry.skin.doctor.gun') }]} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => void act('template')}>{t('foundry.skin.doctor.rig')}</Button>
          <Button size="sm" variant="secondary" onClick={() => void act('fit')}>{t('foundry.skin.doctor.fit')}</Button>
        </div>
      </div>
    </details>
    {busy && <p role="status">{t('foundry.skin.doctor.working')}</p>}
    {result?.state === 'undone' && <p role="status">{t('foundry.skin.doctor.undone')}</p>}
    {result?.path && <p role="status" className="break-all text-state-success">{result.path}</p>}
    {!!result?.clips && <p>{t('foundry.skin.doctor.rigReport', { clips: result.clips, attachments: result.attachments, weighted: result.weighted })}</p>}
    {error && <div role="alert" className="space-y-1 break-words text-state-danger">
      <p title={error}>{t(error.includes('running') ? 'foundry.skin.doctor.running' : error.includes('changed') ? 'foundry.skin.doctor.changed' : 'foundry.skin.doctor.failed')}</p>
      <Button variant="secondary" size="sm" onClick={() => { setStatus(undefined); setError(''); refresh(n => n + 1); }}>{t('foundry.skin.doctor.retry')}</Button>
    </div>}
  </fieldset>;
}
