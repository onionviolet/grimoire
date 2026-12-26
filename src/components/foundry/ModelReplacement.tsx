import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, SegmentedControl, Toggle } from '../common/ui';
import { useAppStore } from '../../stores/appStore';
import type { PoseResult } from '../../types/skinDoctor';
import type { DoctorSource } from './DoctorActions';
import { ForgeReplacementCard } from './ForgeReplacement';

export function ModelReplacement({ source }: { source: DoctorSource }) {
  const { t } = useTranslation();
  const [part, setPart] = useState<'body' | 'gun' | 'both'>('body');
  const [nativeMaterials, setNativeMaterials] = useState(false);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PoseResult>();
  const [result, setResult] = useState<PoseResult>();
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const { heroName, fingerprint, skinSources } = source;
  useEffect(() => {
    if (!open) return;
    let live = true;
    void window.electronAPI.skinDoctor({ heroName, fingerprint, skinSources, nativeMaterials, action: 'modelStatus',
      clip: 'none', degrees: 0, peak: 0, expected: null }).then(value => {
      if (live) setStatus(value);
    }).catch(reason => { if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [open, heroName, fingerprint, skinSources, nativeMaterials, revision]);

  const act = async (action: 'template' | 'fit' | 'modelExport' | 'modelInstall' | 'modelUndo') => {
    setBusy(true);
    setResult(undefined);
    setError('');
    try {
      const value = await window.electronAPI.skinDoctor({ ...source, action, part, nativeMaterials, clip: 'none',
        degrees: 0, peak: 0, expected: status?.hash ?? null });
      if (value.state === 'conflict') setStatus(value);
      else if (value.state !== 'cancelled') setResult(value);
      if (value.state === 'installed' || value.state === 'undone') {
        setStatus(undefined);
        refresh(n => n + 1);
        await useAppStore.getState().loadMods({ silent: true, force: true });
      }
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };
  const installed = status?.state === 'installed' ? status.replacement : undefined;
  return <details onToggle={e => {
    setOpen(e.currentTarget.open);
    if (!e.currentTarget.open) setStatus(undefined);
  }}>
    <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.template')}</summary>
    <fieldset className="min-w-0 space-y-2 pt-2" disabled={busy}>
      {installed && <ForgeReplacementCard hero={heroName} label={t('foundry.skin.doctor.replacement.installed')}
        name={installed.name} thumbnailUrl={installed.thumbnailUrl} nsfw={installed.nsfw} />}
      <p>{t('foundry.skin.doctor.transfer')}</p>
      <SegmentedControl label={t('foundry.skin.doctor.part')} value={part} onChange={next => { setPart(next); setResult(undefined); }}
        options={[{ value: 'body', label: t('foundry.skin.doctor.body') }, { value: 'gun', label: t('foundry.skin.doctor.gun') }, { value: 'both', label: t('foundry.skin.doctor.both') }]} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void act('template')}>{t('foundry.skin.doctor.rig')}</Button>
        <Button size="sm" variant="secondary" onClick={() => void act('fit')}>{t('foundry.skin.doctor.fit')}</Button>
      </div>
      <p>{t('foundry.skin.doctor.packHint')}</p>
      {skinSources.length === 1 && <Toggle label={t('foundry.skin.doctor.native')} checked={nativeMaterials}
        onChange={value => { setStatus(undefined); setNativeMaterials(value); setResult(undefined); }} description={t('foundry.skin.doctor.nativeHint')} />}
      {status?.state === 'conflict' && <p className="text-state-warning">{t('foundry.skin.doctor.modelConflict')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void act('modelExport')}>{t('foundry.skin.doctor.modelExport')}</Button>
        <Button size="sm" disabled={!status || !['ready','installed'].includes(status.state)}
          onClick={() => void act('modelInstall')}>{t(status?.hash ? 'foundry.skin.doctor.replace' : 'foundry.skin.doctor.modelInstall')}</Button>
        {status?.hash && <Button size="sm" variant="secondary" onClick={() => void act('modelUndo')}>{t('foundry.skin.doctor.modelUndo')}</Button>}
      </div>
      {busy && <p role="status">{t('foundry.skin.doctor.working')}</p>}
      {result?.state === 'installed' && <p role="status">{t('foundry.skin.doctor.modelActive')}</p>}
      {result?.state === 'undone' && <p role="status">{t('foundry.skin.doctor.modelRestored')}</p>}
      {result?.path && <p role="status" className="break-all text-state-success">{result.path}</p>}
      {!!result?.clips && <p>{t('foundry.skin.doctor.rigReport', { clips: result.clips, attachments: result.attachments, weighted: result.weighted })}</p>}
      {!!result?.triangles && <p>{t(result.atlas ? 'foundry.skin.doctor.packed' : 'foundry.skin.doctor.linked', { triangles: result.triangles, materials: result.materials, atlas: result.atlas })}</p>}
      {!!error && <p role="alert" title={error} className="text-state-danger">{t(error.includes('running') ? 'foundry.skin.doctor.running' : error.includes('changed') ? 'foundry.skin.doctor.changed' : 'foundry.skin.doctor.failed')}</p>}
      {(error || status?.state === 'conflict') && <Button size="sm" variant="secondary" onClick={() => {
        setStatus(undefined); setError(''); refresh(n => n + 1);
      }}>{t('foundry.skin.doctor.retry')}</Button>}
    </fieldset>
  </details>;
}
