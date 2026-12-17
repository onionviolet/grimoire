import { useMemo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { formatDate } from '../../types/gamebanana';
import { formatBytes } from '../../lib/formatBytes';
import { gameBananaCategoryLabel } from '../../lib/gameBananaCategories';
import { sortInstalledTable, type InstalledTableSort } from '../../lib/installedTableSort';
import { entryInstalledAt, entryName, entrySize, isEntryEnabled, type ModEntry } from '../../lib/modEntries';
import ModThumbnail from '../ModThumbnail';
import { CheckboxMark, Tag, ToggleIndicator } from '../common/ui';
import { HeroTagLabel } from './chips';

const COLUMNS = 'grid grid-cols-[2.75rem_2rem_minmax(0,1fr)_5.5rem] @min-[760px]:grid-cols-[2.75rem_2rem_minmax(0,3fr)_minmax(0,1.5fr)_3.5rem_5.5rem_7rem] items-center gap-3 px-3';
const WIDE = 'hidden @min-[760px]:block';

export interface InstalledTableProps {
  entries: readonly ModEntry[];
  hideNsfwPreviews: boolean;
  selectMode: boolean;
  isSelected: (entry: ModEntry) => boolean;
  loadPosition: (entry: ModEntry) => number | undefined;
  hasUpdate: (entry: ModEntry) => boolean;
  onOpen: (entry: ModEntry) => void;
  onToggle: (entry: ModEntry) => Promise<unknown>;
  onSelectToggle: (entry: ModEntry, shiftKey: boolean) => void;
}

/** Every installed mod on one line each, on and off together. Load order is edited in the card view. */
export function InstalledTable({ entries, hideNsfwPreviews, selectMode, isSelected, loadPosition, hasUpdate, onOpen, onToggle, onSelectToggle }: InstalledTableProps) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<InstalledTableSort | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const sorted = useMemo(() => sortInstalledTable(entries, sort), [entries, sort]);
  const heading = (key: InstalledTableSort['key'], label: string, className = '') => {
    const active = sort?.key === key;
    const Arrow = sort?.descending ? ArrowDown : ArrowUp;
    return <div role="columnheader" aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : undefined} className={`min-w-0 ${className}`}>
      <button type="button" onClick={() => setSort({ key, descending: active ? !sort.descending : key === 'size' || key === 'installed' })}
        className={`inline-flex max-w-full items-center gap-1 rounded-sm hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'text-text-primary' : ''}`}>
        <span className="truncate">{label}</span>{active && <Arrow className="h-3 w-3 shrink-0" aria-hidden />}
      </button>
    </div>;
  };
  const toggle = async (entry: ModEntry) => {
    setPending(current => new Set(current).add(entry.key));
    try { await onToggle(entry); } finally {
      setPending(current => { const next = new Set(current); next.delete(entry.key); return next; });
    }
  };

  return (
    <div role="table" aria-label={t('installed.table.label')} aria-rowcount={sorted.length + 1} className="@container mb-6 w-full text-sm" data-installed-table>
      <div role="row" className={`${COLUMNS} h-9 border-b border-border text-xs font-medium text-text-secondary`}>
        {heading('enabled', t('installed.table.on'))}
        <div role="columnheader" title={t('installed.table.orderHint')}>#</div>
        {heading('name', t('installed.table.name'))}
        <div role="columnheader" className={WIDE}>{t('installed.table.category')}</div>
        <div role="columnheader" className={WIDE}>{t('installed.table.files')}</div>
        {heading('size', t('installed.table.size'))}
        {heading('installed', t('installed.table.installed'), WIDE)}
      </div>
      {sorted.map(entry => {
        const mod = entry.kind === 'single' ? entry.mod : entry.primary;
        const enabled = isEntryEnabled(entry);
        const name = entryName(entry);
        const selected = selectMode && isSelected(entry);
        const heroes = mod.lockerHeroes ?? (mod.lockerHero ? [mod.lockerHero] : []);
        const activate = (event: MouseEvent) => selectMode || event.shiftKey ? onSelectToggle(entry, event.shiftKey) : onOpen(entry);
        return (
          <div key={entry.key} role="row" onClick={activate}
            className={`${COLUMNS} h-12 cursor-pointer border-b border-border/60 [contain-intrinsic-size:auto_48px] [content-visibility:auto] ${selected ? 'bg-accent/10' : 'hover:bg-hl/5'}`}>
            <div role="cell" className="flex items-center" onClick={event => event.stopPropagation()}>
              {selectMode
                ? <button type="button" role="checkbox" aria-checked={selected} aria-label={name} className="cursor-pointer" onClick={event => onSelectToggle(entry, event.shiftKey)}><CheckboxMark checked={selected} /></button>
                : <button type="button" role="switch" aria-checked={enabled} aria-label={name} disabled={pending.has(entry.key)} onClick={() => void toggle(entry)}
                  className="group cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-wait"><ToggleIndicator checked={enabled} disabled={pending.has(entry.key)} /></button>}
            </div>
            <div role="cell" className="tabular-nums text-text-secondary">{enabled ? loadPosition(entry) : ''}</div>
            <div role="cell" className="flex min-w-0 items-center gap-3">
              <div className={`h-9 w-14 shrink-0 overflow-hidden rounded-sm bg-bg-tertiary ${enabled ? '' : 'opacity-60 grayscale'}`}>
                <ModThumbnail src={mod.thumbnailUrl} alt="" nsfw={mod.nsfw} hideNsfw={hideNsfwPreviews} className="h-full w-full" imageFit="cover" width={56} height={36} fallback={<span />} />
              </div>
              <button type="button" title={name} onClick={event => { event.stopPropagation(); activate(event); }}
                className={`min-w-0 cursor-pointer truncate rounded-sm text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${enabled ? 'text-text-primary' : 'text-text-secondary'}`}>{name}</button>
              {hasUpdate(entry) && <Tag tone="update">{t('installed.table.update')}</Tag>}
            </div>
            <div role="cell" className={`${WIDE} min-w-0 text-text-secondary`}>
              <span className="flex min-w-0 items-center gap-1.5">
                {heroes.slice(0, 2).map(hero => <span key={hero} title={hero} className="shrink-0"><HeroTagLabel heroName={hero} iconClassName="h-5 w-5" iconOnly /></span>)}
                {mod.categoryName && <span className="truncate">{gameBananaCategoryLabel(mod.categoryName, t)}</span>}
              </span>
            </div>
            <div role="cell" className={`${WIDE} tabular-nums text-text-secondary`}>
              {entry.kind === 'group' ? `${entry.enabledVariants.length}/${entry.variants.length}` : 1}
            </div>
            <div role="cell" className="tabular-nums text-text-secondary">{formatBytes(entrySize(entry))}</div>
            <div role="cell" className={`${WIDE} truncate tabular-nums text-text-secondary`}>{formatDate(Date.parse(entryInstalledAt(entry)) / 1000)}</div>
          </div>
        );
      })}
    </div>
  );
}
