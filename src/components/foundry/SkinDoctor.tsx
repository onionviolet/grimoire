import { useId } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PoseReading } from '../../lib/skinDoctor';
import { IconButton } from '../common/ui';

interface Props {
  open: boolean;
  disabled: boolean;
  reading: PoseReading | null;
  limit: number;
  onToggle: () => void;
  onChange: (limit: number) => void;
}

export function SkinDoctor({ open, disabled, reading, limit, onToggle, onChange }: Props) {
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
      {!reading ? <p role="status">{t('foundry.skin.doctor.unavailable')}</p> : <>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words text-sm text-text-primary">{lean ? t('foundry.skin.doctor.lean') : reading.name}</span>
          <IconButton size="sm" icon={RotateCcw} label={t('foundry.skin.doctor.reset')} disabled={!limit} onClick={() => onChange(0)} />
        </div>
        <div className="flex items-center justify-between gap-2">
          {t('foundry.skin.doctor.peak')}
          <output className="tabular-nums text-text-primary">{reading.peak.toFixed(1)}°
            {reading.corrected < reading.peak - 0.05 && <span className="text-accent"> → {reading.corrected.toFixed(1)}°</span>}
          </output>
        </div>
        <label className="block">
          <span className="flex justify-between gap-2">{t('foundry.skin.doctor.amount')}<span className="tabular-nums">{limit}°</span></span>
          <input type="range" min={0} max={15} step={0.5} value={limit} className="w-full accent-accent"
            aria-label={t('foundry.skin.doctor.amount')} onChange={event => onChange(event.currentTarget.valueAsNumber)} />
        </label>
        {lean && <p>{t('foundry.skin.doctor.reference')}</p>}
        <p>{t('foundry.skin.doctor.hint')}</p>
      </>}
    </div>
  </fieldset>;
}
