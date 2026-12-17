import { memo, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { browseModKey, browseModSection } from '../../lib/browseSections';
import { categoryModelForSection } from '../../lib/categoryPaths';
import { gameBananaCategoryLabel } from '../../lib/gameBananaCategories';
import { formatDate, getModThumbnail } from '../../types/gamebanana';
import { useCategoryStore } from '../../stores/categoryStore';
import { HeroTagLabel } from '../installed/chips';
import { RemovedTag } from '../installed/RemovedTag';
import ModThumbnail from '../ModThumbnail';
import { BrowseReadableAction } from './cardParts';
import { formatCount, getBrowseCardTaxonomy } from './cardUtils';
import type { BrowseVirtualGridProps } from './BrowseVirtualGrid';

export type BrowseTableSort = 'name' | 'popular' | 'views' | 'updated';
const ROW_HEIGHT = 48;
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_7rem_8.5rem] @min-[760px]:grid-cols-[minmax(0,3fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_4.5rem_4.5rem_6.5rem_8.5rem] items-center gap-3 px-3';
const WIDE = 'hidden @min-[760px]:block';

type BrowseTableProps = Pick<BrowseVirtualGridProps, 'mods' | 'scrollRef' | 'gridRef' | 'initialScrollOffset' | 'installedIds'
  | 'installedByGbId' | 'queuedByModId' | 'downloadingModId' | 'hideNsfwPreviews' | 'onModClick' | 'onQuickDownload' | 'onEnable'> & {
  sort: string;
  nameSortAvailable: boolean;
  onSort: (sort: BrowseTableSort) => void;
};

function Heading({ label, sort, active, disabled, onSort, className = '' }: {
  label: string; sort?: BrowseTableSort; active?: boolean; disabled?: boolean; onSort: (sort: BrowseTableSort) => void; className?: string;
}) {
  // GameBanana only sorts one way per column: names A to Z, everything else highest or newest first.
  const direction = sort === 'name' ? 'ascending' : 'descending';
  const Arrow = sort === 'name' ? ArrowUp : ArrowDown;
  return <div role="columnheader" aria-sort={active ? direction : undefined} className={`min-w-0 ${className}`}>
    {sort ? <button type="button" disabled={disabled} onClick={() => onSort(sort)}
      className={`inline-flex max-w-full items-center gap-1 rounded-sm hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 ${active ? 'text-text-primary' : ''}`}>
      <span className="truncate">{label}</span>{active && <Arrow className="h-3 w-3 shrink-0" aria-hidden />}
    </button> : <span className="block truncate">{label}</span>}
  </div>;
}

/** Dense, sortable rows over the same results, actions and details as the card grid. */
export const BrowseTable = memo(function BrowseTable({
  mods, scrollRef, gridRef, initialScrollOffset, installedIds, installedByGbId, queuedByModId, downloadingModId,
  hideNsfwPreviews, onModClick, onQuickDownload, onEnable, sort, nameSortAvailable, onSort,
}: BrowseTableProps) {
  const { t } = useTranslation();
  const pathsByModel = useCategoryStore(state => state.pathsByModel);
  const heroNames = useCategoryStore(state => state.heroNames);
  const rows = useVirtualizer({
    count: mods.length, getScrollElement: () => scrollRef.current, initialOffset: initialScrollOffset,
    estimateSize: () => ROW_HEIGHT, overscan: 12,
  });
  useLayoutEffect(() => { rows.measure(); }, [rows]);

  return (
    <div role="table" aria-label={t('browse.table.label')} aria-rowcount={mods.length + 1} className="@container w-full text-sm" data-browse-table>
      <div role="row" className={`${COLUMNS} h-9 border-b border-border text-xs font-medium text-text-secondary`}>
        <Heading label={t('browse.table.name')} sort="name" active={sort === 'name'} disabled={!nameSortAvailable} onSort={onSort} />
        <Heading label={t('browse.table.author')} onSort={onSort} className={WIDE} />
        <Heading label={t('browse.table.category')} onSort={onSort} className={WIDE} />
        <Heading label={t('browse.table.likes')} sort="popular" active={sort === 'popular'} onSort={onSort} className={WIDE} />
        <Heading label={t('browse.table.views')} sort="views" active={sort === 'views'} onSort={onSort} className={WIDE} />
        <Heading label={t('browse.table.updated')} sort="updated" active={sort === 'updated'} onSort={onSort} />
        <Heading label={t('browse.table.action')} onSort={onSort} />
      </div>
      <div ref={gridRef} role="rowgroup" className="relative" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map(row => {
          const mod = mods[row.index];
          const key = browseModKey(mod);
          const section = browseModSection(mod);
          const local = installedByGbId.get(key);
          const taxonomy = getBrowseCardTaxonomy(mod, section, pathsByModel[categoryModelForSection(section)], heroNames);
          const category = mod.subCategory?.name ?? mod.rootCategory?.name;
          const needsEnable = !!local && !local.enabled;
          return (
            <div key={key} role="row" aria-rowindex={row.index + 2} onClick={() => onModClick(mod)}
              className={`${COLUMNS} absolute inset-x-0 top-0 cursor-pointer border-b border-border/60 hover:bg-hl/5`}
              style={{ height: ROW_HEIGHT, transform: `translateY(${row.start}px)` }}>
              <div role="cell" className="flex min-w-0 items-center gap-3">
                <div className="h-9 w-14 shrink-0 overflow-hidden rounded-sm bg-bg-tertiary">
                  <ModThumbnail src={getModThumbnail(mod)} alt="" nsfw={mod.nsfw} hideNsfw={hideNsfwPreviews} className="h-full w-full" imageFit="cover" width={56} height={36} fallback={<span />} />
                </div>
                <button type="button" title={mod.name} onClick={event => { event.stopPropagation(); onModClick(mod); }}
                  className="min-w-0 cursor-pointer truncate rounded-sm text-left font-medium text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{mod.name}</button>
                {mod.removal && <RemovedTag removal={mod.removal} variant="inline" />}
              </div>
              <div role="cell" className={`${WIDE} truncate text-text-secondary`} title={mod.submitter?.name}>{mod.submitter?.name}</div>
              <div role="cell" className={`${WIDE} min-w-0 text-text-secondary`}>
                <span className="flex min-w-0 items-center gap-1.5">
                  {taxonomy.heroNames.slice(0, 2).map(hero => <span key={hero} title={hero} className="shrink-0"><HeroTagLabel heroName={hero} iconClassName="h-5 w-5" iconOnly /></span>)}
                  {category && <span className="truncate">{gameBananaCategoryLabel(category, t)}</span>}
                </span>
              </div>
              <div role="cell" className={`${WIDE} tabular-nums text-text-secondary`}>{formatCount(mod.likeCount)}</div>
              <div role="cell" className={`${WIDE} tabular-nums text-text-secondary`}>{formatCount(mod.viewCount)}</div>
              <div role="cell" className="truncate tabular-nums text-text-secondary">{mod.dateModified > 0 ? formatDate(mod.dateModified) : ''}</div>
              <div role="cell" className="flex justify-start">
                {(installedIds.has(key) || !mod.removal) && <BrowseReadableAction modName={mod.name} installed={installedIds.has(key)} installedDisabled={needsEnable}
                  downloading={downloadingModId === mod.id} queuePosition={queuedByModId.get(mod.id)?.position} density="full"
                  onQuickDownload={anchor => onQuickDownload(mod, anchor)} onEnable={needsEnable ? () => onEnable(local.id) : undefined} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
