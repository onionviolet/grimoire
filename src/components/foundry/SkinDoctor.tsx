import { useId } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PoseReading } from '../../lib/skinDoctor';
import { DoctorActions, type DoctorSource } from './DoctorActions';
import { ModelReplacement } from './ModelReplacement';
import { IconButton } from '../common/ui';

interface Props {
  source?: DoctorSource;
  open: boolean;
  disabled: boolean;
  reading: PoseReading | null;
  limit: number;
  onToggle: () => void;
  onChange: (limit: number, joint?: string, restored?: PoseReading['also']) => void;
}

export function SkinDoctor({ source, open, disabled, reading, limit, onToggle, onChange }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const lean = reading?.name === 'movement_cornerLean';
  return <fieldset disabled={disabled} className="min-w-0 border-b border-border pb-2">
    <button type="button" aria-controls={id} aria-expanded={open} onClick={onToggle}
      className="flex w-full items-center gap-2 rounded-sm py-1 text-left text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent">
      <ChevronDown size={14} className={open ? '' : '-rotate-90'} />
      {t('foundry.skin.doctor.title')}
      <span className="ml-auto text-2xs font-normal text-text-secondary">{t('foundry.skin.doctor.scope')}</span>
    </button>
    <div id={id} hidden={!open} className="space-y-2 py-2 text-xs text-text-secondary">
      {open && source && typeof window.electronAPI?.skinDoctor === 'function' &&
        <ModelReplacement key={source.fingerprint} source={source} />}
      {!reading ? <p role="status">{t('foundry.skin.doctor.unavailable')}</p> : <>
        {!!reading.samples?.length && <div className="space-y-1">
          <p>{t('foundry.skin.doctor.scan', { count: reading.samples.length })}</p>
          {reading.samples.slice(0, 5).map(sample => <button type="button" key={sample.name} onClick={() => reading.inspect?.(sample)}
            aria-pressed={sample.name === reading.name}
            className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1 text-left hover:bg-hl/5 aria-pressed:bg-accent/10 aria-pressed:text-accent">
            <span className="truncate">{sample.name === 'movement_cornerLean' ? t('foundry.skin.doctor.lean') : sample.name.replace(/^movement_/, '').replaceAll('_', ' ')}</span>
            <span className="shrink-0 tabular-nums">{t('foundry.skin.doctor.frame', { frame: (sample.worst ?? 0) + 1, angle: sample.peak.toFixed(1) })}</span>
          </button>)}
        </div>}
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words text-sm text-text-primary">{lean ? t('foundry.skin.doctor.lean') : reading.name}</span>
          <IconButton size="sm" icon={RotateCcw} label={t('foundry.skin.doctor.reset')} disabled={!limit && !reading.also?.length} onClick={() => onChange(0, reading.joint, [])} />
        </div>
        <div className="flex items-center justify-between gap-2">
          {reading.joint ? t('foundry.skin.doctor.jointPeak', { joint: reading.joint.replaceAll('_', ' ') }) : t('foundry.skin.doctor.peak')}
          <output className="tabular-nums text-text-primary">{reading.peak.toFixed(1)}°
            {reading.corrected < reading.peak - 0.05 && <span className="text-accent"> → {reading.corrected.toFixed(1)}°</span>}
          </output>
        </div>
        <details className="space-y-1">
          <summary className="cursor-pointer text-text-primary">{t('foundry.skin.doctor.rigHealth')}</summary>
          {!!reading.weights?.vertices && <p className={reading.weights.invalid ? 'text-state-warning' : undefined}>
            {t('foundry.skin.doctor.weightHealth', { count: reading.weights.invalid, vertices: reading.weights.vertices })}
          </p>}
          <p>{t('foundry.skin.doctor.jointHint')}</p>
          {reading.joints?.length ? reading.joints.map(j => <button type="button" key={j.joint}
            aria-pressed={reading.joint === j.joint}
            className="flex w-full justify-between gap-2 rounded-sm px-2 py-1 hover:bg-hl/5 aria-pressed:bg-accent/10 aria-pressed:text-accent"
            onClick={() => {
              reading.inspect?.({ ...reading, worst: j.frame, time: j.time });
              if (j.angle < 179.95) onChange(Math.min(5, Math.floor(j.angle * 2) / 2), j.joint);
            }}>
            <span>{j.joint.replaceAll('_', ' ')}</span>
            <span className="tabular-nums">{t('foundry.skin.doctor.frame', { frame: j.frame + 1, angle: j.angle.toFixed(1) })}</span>
          </button>) : <p>{t('foundry.skin.doctor.noJointData')}</p>}
        </details>
        {reading.joint && <button type="button" className="text-accent hover:underline"
          onClick={() => onChange(0, '')}>{t('foundry.skin.doctor.backHead')}</button>}
        {!!reading.also?.length && <p className="text-accent">{t('foundry.skin.doctor.combined', {
          joints: reading.also.map(c => c.joint.replaceAll('_', ' ') + ' ' + c.degrees + '°').join(', '),
        })}</p>}
        <label className="block">
          <span className="flex justify-between gap-2">{t(reading.joint ? 'foundry.skin.doctor.jointAmount' : 'foundry.skin.doctor.amount')}<span className="tabular-nums">{limit}°</span></span>
          <input type="range" min={0} max={15} step={0.5} value={limit} className="w-full accent-accent"
            aria-label={t(reading.joint ? 'foundry.skin.doctor.jointAmount' : 'foundry.skin.doctor.amount')} onChange={event => onChange(event.currentTarget.valueAsNumber)} />
        </label>
        {lean && <p>{t('foundry.skin.doctor.reference')}</p>}
        <p>{t('foundry.skin.doctor.hint')}</p>
      </>}
      {open && source && typeof window.electronAPI?.skinDoctor === 'function' && <DoctorActions key={source.fingerprint + ':' + reading?.name + ':' + reading?.joint}
        source={source} reading={reading} limit={limit} onChange={onChange} />}
    </div>
  </fieldset>;
}
