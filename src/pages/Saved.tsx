import { useRef, useEffect, useId, useMemo, useState } from 'react';
import { Heart, ExternalLink, Loader2, Search, Trash2, Pencil, Save as SaveIcon, X, Upload, Download, RefreshCw, ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import ModThumbnail from '../components/ModThumbnail';
import { z } from 'zod';
import { Modal, ModalBody, ModalFooter } from '../components/common/Modal';
import { Input, Select } from '../components/common/forms';
import { Button, IconButton, ModalHeader } from '../components/common/ui';
import ResultSummary from '../components/common/ResultSummary';
import type { CachedMod, SavedMod, SavedModUpdateResult } from '../types/electron';
import { formatDate } from '../types/gamebanana';
import { useAppStore } from '../stores/appStore';

type SavedFilter = 'all' | 'Mod' | 'Sound' | 'Wip';
type SavedSort = 'saved' | 'name' | 'updated';

interface SavedRow {
  saved: SavedMod;
  mod: CachedMod | null;
}

const sectionLabels: Record<SavedFilter, string> = {
  all: 'All',
  Mod: 'Mods',
  Sound: 'Sounds',
  Wip: 'WiPs',
};

const shortlistStorage = 'grimoire.saved.shortlists.v1';
const shortlistSchema = z.object({
  active: z.array(z.string()).nullable(),
  lists: z.array(z.object({ name: z.string(), keys: z.array(z.string()) })),
});
function readShortlists(): z.infer<typeof shortlistSchema> {
  try { return shortlistSchema.parse(JSON.parse(localStorage.getItem(shortlistStorage) ?? 'null')); }
  catch { return { active: null, lists: [] }; }
}

let savedPlace: { filter: SavedFilter; sort: SavedSort; search: string; top: number } | undefined;

export default function Saved() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setBrowseUi = useAppStore((state) => state.setBrowseUi);
  const [rows, setRows] = useState<SavedRow[]>([]);
  const container = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<SavedFilter>(savedPlace?.filter ?? 'all');
  const [sort, setSort] = useState<SavedSort>(savedPlace?.sort ?? 'saved');
  const [search, setSearch] = useState(savedPlace?.search ?? '');
  const summaryId = useId();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState({ notes: '', tags: '', whySaved: '', watchUpdates: false });
  const [fileAction, setFileAction] = useState<string | null>(null);
  const [watchResults, setWatchResults] = useState<SavedModUpdateResult[]>([]);
  useEffect(() => {
    if (!loading && savedPlace && container.current) {
      container.current.scrollTop = savedPlace.top;
      savedPlace = undefined;
    }
  }, [loading]);
  const previewId = useId();
  const [shortlists, setShortlists] = useState(readShortlists);
  const [listName, setListName] = useState('');
  const [saveError, setSaveError] = useState(false);
  const store = (next: typeof shortlists) => {
    setShortlists(next);
    try {
      localStorage.setItem(shortlistStorage, JSON.stringify(next));
      setSaveError(false);
    } catch { setSaveError(true); }
  };
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewKeys, setPreviewKeys] = useState<Set<string>>(new Set());

  const loadSaved = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const favorites = await window.electronAPI.getSavedMods();
      const loaded = await Promise.all(
        favorites.map(async (favorite) => ({
          saved: favorite,
          mod: await window.electronAPI.getCachedMod(favorite.modId, favorite.section).catch(() => null),
        }))
      );
      setRows(loaded);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSaved();
  }, []);

  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return rows
      .filter((row) => filter === 'all' || row.saved.section === filter)
      .filter((row) => {
        if (!query) return true;
        const haystack = `${row.mod?.name ?? row.saved.titleSnapshot ?? ''} ${row.mod?.submitterName ?? ''} ${row.mod?.categoryName ?? ''} ${row.saved.fileName ?? ''} ${row.saved.modId}`.toLocaleLowerCase();
        return haystack.includes(query);
      })
      .sort((left, right) => {
        if (sort === 'name') return (left.mod?.name ?? left.saved.titleSnapshot ?? '').localeCompare(right.mod?.name ?? right.saved.titleSnapshot ?? '');
        if (sort === 'updated') return (right.mod?.dateModified ?? 0) - (left.mod?.dateModified ?? 0);
        return right.saved.savedAt - left.saved.savedAt;
      });
  }, [filter, rows, search, sort]);

  const openInBrowse = (row: SavedRow) => {
    savedPlace = { filter, sort, search, top: container.current?.scrollTop ?? 0 };
    setBrowseUi({ section: row.saved.section, search: '', categoryId: 'all', heroCategoryId: 'all', submitter: undefined });
    const params = new URLSearchParams({ item: `${row.saved.section}:${row.saved.modId}`, from: 'saved' });
    if (row.saved.fileId != null) params.set('file', String(row.saved.fileId));
    navigate(`/browse?${params}`);
  };

  const remove = async (row: SavedRow) => {
    await window.electronAPI.removeSavedMod(row.saved.modId, row.saved.section, row.saved.fileId);
    setRows((current) => current.filter((candidate) => candidate !== row));
    const keep = (key: string) => key !== rowKey(row);
    store({ active: shortlists.active?.filter(keep) ?? null,
      lists: shortlists.lists.map(list => ({ ...list, keys: list.keys.filter(keep) })) });
  };

  const rowKey = (row: SavedRow) => `${row.saved.section}:${row.saved.modId}:${row.saved.fileId ?? 'parent'}`;

  const beginEdit = (row: SavedRow) => {
    setEditingKey(rowKey(row));
    setDraft({
      notes: row.saved.notes,
      tags: row.saved.tags.join(', '),
      whySaved: row.saved.whySaved,
      watchUpdates: row.saved.watchUpdates,
    });
  };

  const saveMetadata = async (row: SavedRow) => {
    const tags = draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean);
    await window.electronAPI.updateSavedModMetadata({
      modId: row.saved.modId,
      section: row.saved.section,
      fileId: row.saved.fileId,
      notes: draft.notes,
      tags,
      whySaved: draft.whySaved,
      watchUpdates: draft.watchUpdates,
    });
    setRows((current) => current.map((candidate) => candidate === row
      ? { ...candidate, saved: { ...candidate.saved, notes: draft.notes.trim(), tags, whySaved: draft.whySaved.trim(), watchUpdates: draft.watchUpdates } }
      : candidate));
    setEditingKey(null);
  };

  const exportSaved = async () => {
    setFileAction(t('saved.exporting'));
    try { await window.electronAPI.exportSavedMods(); } finally { setFileAction(null); }
  };

  const importSaved = async () => {
    setFileAction(t('saved.importing'));
    try {
      const result = await window.electronAPI.importSavedMods();
      if (result) await loadSaved();
    } finally { setFileAction(null); }
  };

  const checkUpdates = async () => {
    setFileAction(t('saved.checkingUpdates'));
    try {
      const results = await window.electronAPI.checkSavedModUpdates();
      setWatchResults(results);
      const resultByKey = new Map(results.map((result) => [`${result.section}:${result.modId}:${result.fileId ?? 'parent'}`, result]));
      setRows((current) => current.map((row) => {
        const result = resultByKey.get(rowKey(row));
        return result ? { ...row, saved: { ...row.saved, lastCheckedAt: Date.now(), latestFileId: result.latestFileId } } : row;
      }));
    } finally { setFileAction(null); }
  };

  const openPreview = () => {
    const existing = new Set(rows.map(rowKey));
    setPreviewKeys(new Set(shortlists.active?.filter(key => existing.has(key)) ?? visibleRows.map(rowKey)));
    setPreviewOpen(true);
  };

  return (
    <div ref={container} className="h-full overflow-y-auto p-4 md:p-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-accent">
              <Heart className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-[0.18em]">{t('nav.saved')}</span>
            </div>
            <h1 className="mt-1 text-2xl font-semibold text-text-primary">{t('saved.title')}</h1>
            <p className="mt-1 text-sm text-text-secondary">{t('saved.description')}</p>
          </div>
          <div className="flex w-full flex-wrap items-center justify-end gap-2 md:max-w-xl">
            <Button size="sm" variant="secondary" onClick={() => void exportSaved()} disabled={!!fileAction}><Download className="mr-1.5 h-3.5 w-3.5" />{t('saved.export')}</Button>
            <Button size="sm" variant="secondary" onClick={() => void importSaved()} disabled={!!fileAction}><Upload className="mr-1.5 h-3.5 w-3.5" />{t('saved.import')}</Button>
            <Button size="sm" variant="secondary" onClick={() => void checkUpdates()} disabled={!!fileAction}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />{t('saved.checkUpdates')}</Button>
            <Button size="sm" onClick={openPreview}><ListChecks className="mr-1.5 h-3.5 w-3.5" />{t('saved.previewProfile')}</Button>
            <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-border bg-bg-secondary px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-text-secondary" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('saved.search')}
                aria-label={t('saved.search')}
                aria-describedby={summaryId}
                className="min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-secondary"
              />
            </div>
            {/* The section chips below narrow the same list, so the count follows
                either control. */}
            <ResultSummary
              id={summaryId}
              className="w-full text-right text-2xs"
              scope={t('saved.searchScope')}
              summary={
                search.trim() || filter !== 'all'
                  ? t('saved.resultCount', { visible: visibleRows.length, total: rows.length })
                  : undefined
              }
            />
            {fileAction && <span className="w-full text-right text-xs text-text-secondary">{fileAction}</span>}
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-2">
          {(Object.keys(sectionLabels) as SavedFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${filter === value ? 'border-accent bg-accent/15 text-accent' : 'border-border text-text-secondary hover:text-text-primary'}`}
            >
              {t(`saved.sections.${value}`, sectionLabels[value])}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-sm text-text-secondary">
            <span>{t('saved.sort')}</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as SavedSort)} className="rounded-md border border-border bg-bg-secondary px-2 py-1.5 text-text-primary outline-none">
              <option value="saved">{t('saved.sortOptions.saved')}</option>
              <option value="name">{t('saved.sortOptions.name')}</option>
              <option value="updated">{t('saved.sortOptions.updated')}</option>
            </select>
          </label>
        </div>

        {loadFailed && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-state-danger">
          <span>{t('saved.loadFailed')}</span>
          <Button size="sm" variant="secondary" onClick={() => void loadSaved()}>{t('common.actions.retry')}</Button>
        </div>}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-text-secondary"><Loader2 className="h-5 w-5 animate-spin" />{t('saved.loading')}</div>
        ) : visibleRows.length === 0 ? !loadFailed && (
          <div className="rounded-xl border border-dashed border-border p-12 text-center text-text-secondary">
            <Heart className="mx-auto mb-3 h-8 w-8 opacity-50" />
            <p className="text-text-primary">{rows.length === 0 ? t('saved.empty.title') : t('saved.empty.filtered')}</p>
            <p className="mt-1 text-sm">{rows.length === 0 ? t('saved.empty.description') : t('saved.empty.filteredDescription')}</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {visibleRows.map((row) => (
              <article key={rowKey(row)} className="flex min-h-[132px] gap-3 rounded-xl border border-border bg-bg-secondary p-3">
                <ModThumbnail
                  src={row.mod?.thumbnailUrl ?? undefined}
                  alt={row.mod?.name ?? `GameBanana ${row.saved.modId}`}
                  nsfw={row.mod?.isNsfw}
                  hideNsfw={false}
                  className="h-24 w-24 shrink-0 rounded-lg bg-bg-tertiary"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="line-clamp-2 font-medium text-text-primary">{row.mod?.name ?? row.saved.titleSnapshot ?? t('saved.unavailable')}</h2>
                    <IconButton icon={Trash2} label={t('saved.remove')} onClick={() => void remove(row)} className="shrink-0" />
                  </div>
                  <p className="mt-1 text-xs uppercase tracking-wider text-accent">{t(`saved.sections.${row.saved.section}`, row.saved.section)}{row.saved.fileName ? ` · ${row.saved.fileName}` : ''}</p>
                  {row.saved.notes && <p className="mt-1 break-words text-xs text-text-secondary">{row.saved.notes}</p>}
                  {row.mod ? (
                    <p className="mt-1 text-xs text-text-secondary">{row.mod.submitterName ?? t('saved.unknownCreator')} · {t('saved.updated', { date: formatDate(row.mod.dateModified) })}</p>
                  ) : (
                    <p className="mt-1 text-xs text-warning">{t('saved.unavailableDetail')}</p>
                  )}
                  {(() => {
                    const result = watchResults.find((candidate) => `${candidate.section}:${candidate.modId}:${candidate.fileId ?? 'parent'}` === rowKey(row));
                    if (!result) return null;
                    return <p className={`mt-1 text-xs ${result.status === 'current' ? 'text-state-success' : result.status === 'unavailable' ? 'text-text-secondary' : 'text-state-warning'}`}>{t(`saved.watchStatus.${result.status}`)}</p>;
                  })()}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => openInBrowse(row)}><ExternalLink className="mr-1.5 h-3.5 w-3.5" />{t('saved.openInBrowse')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => beginEdit(row)}><Pencil className="mr-1.5 h-3.5 w-3.5" />{t('saved.editMetadata')}</Button>
                    <span className="self-center text-2xs text-text-secondary">{t('saved.savedAt', { date: formatDate(Math.floor(row.saved.savedAt / 1000)) })}</span>
                  </div>
                  {editingKey === rowKey(row) && (
                    <div className="mt-3 space-y-2 rounded-lg border border-border bg-bg-primary/40 p-3">
                      <textarea value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder={t('saved.notesPlaceholder')} rows={2} className="w-full resize-y rounded-md border border-border bg-bg-secondary px-2 py-1.5 text-xs text-text-primary outline-none" />
                      <input value={draft.tags} onChange={(event) => setDraft((current) => ({ ...current, tags: event.target.value }))} placeholder={t('saved.tagsPlaceholder')} className="w-full rounded-md border border-border bg-bg-secondary px-2 py-1.5 text-xs text-text-primary outline-none" />
                      <input value={draft.whySaved} onChange={(event) => setDraft((current) => ({ ...current, whySaved: event.target.value }))} placeholder={t('saved.whySavedPlaceholder')} className="w-full rounded-md border border-border bg-bg-secondary px-2 py-1.5 text-xs text-text-primary outline-none" />
                      <label className="flex items-center gap-2 text-xs text-text-secondary"><input type="checkbox" checked={draft.watchUpdates} onChange={(event) => setDraft((current) => ({ ...current, watchUpdates: event.target.checked }))} />{t('saved.watchUpdates')}</label>
                      <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setEditingKey(null)}><X className="mr-1.5 h-3.5 w-3.5" />{t('common.actions.cancel')}</Button><Button size="sm" onClick={() => void saveMetadata(row)}><SaveIcon className="mr-1.5 h-3.5 w-3.5" />{t('common.actions.save')}</Button></div>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      {saveError && !previewOpen && <p role="alert">{t('player.saveFailed')}</p>}
      {previewOpen && (
        <Modal onClose={() => setPreviewOpen(false)} labelledBy={previewId} size="lg">
          <ModalHeader title={t('saved.profilePreviewTitle')} titleId={previewId} onClose={() => setPreviewOpen(false)} />
          <ModalBody>
            <p className="mb-3 text-sm text-text-secondary">{t('saved.profilePreviewDescription')}</p>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Input className="min-w-0 flex-1" value={listName} maxLength={80} placeholder={t('player.shortlist')}
                aria-label={t('player.shortlist')} onChange={event => setListName(event.target.value)} />
              <Button size="sm" variant="secondary" disabled={!listName.trim()} onClick={() => {
                const name = listName.trim();
                store({ active: [...previewKeys], lists: [{ name, keys: [...previewKeys] }, ...shortlists.lists.filter(list => list.name !== name)] });
                setListName('');
              }}>{shortlists.lists.some(list => list.name === listName.trim()) ? t('player.updateList') : t('player.saveList')}</Button>
              {!!shortlists.lists.length && <Select value="" aria-label={t('player.loadList')} onChange={event => {
                const list = shortlists.lists.find(item => item.name === event.target.value);
                if (!list) return;
                setListName(list.name);
                setPreviewKeys(new Set(rows.map(rowKey).filter(key => list.keys.includes(key))));
              }}>
                <option value="">{t('player.loadList')}</option>
                {shortlists.lists.map(list => <option key={list.name} value={list.name}>{list.name}</option>)}
              </Select>}
            </div>
            {saveError && <p role="alert">{t('player.saveFailed')}</p>}
            <div className="space-y-2">
              {visibleRows.map((row) => {
                const key = rowKey(row);
                const selected = previewKeys.has(key);
                const label = row.mod?.name ?? row.saved.titleSnapshot ?? t('saved.unavailable');
                const unresolved = !row.mod || row.saved.fileId === null;
                return <label key={key} className="flex items-center gap-3 rounded-lg border border-border bg-bg-primary/30 p-3 text-sm"><input type="checkbox" checked={selected} onChange={() => setPreviewKeys((current) => { const next = new Set(current); if (selected) next.delete(key); else next.add(key); return next; })} /><span className="min-w-0 flex-1"><span className="block truncate text-text-primary">{label}</span><span className="text-xs text-text-secondary">{row.saved.fileName ?? t('saved.parentBookmark')}</span></span><span className={`text-xs ${unresolved ? 'text-state-warning' : 'text-state-success'}`}>{unresolved ? t('saved.profileUnresolved') : t('saved.profileReady')}</span></label>;
              })}
            </div>
          </ModalBody>
          <ModalFooter>
            <span className="mr-auto text-sm text-text-secondary">{t('saved.profileSelected', { count: previewKeys.size })}</span>
            <Button onClick={() => {
              store({ ...shortlists, active: [...previewKeys] });
              setPreviewOpen(false);
            }}>{t('saved.profileDone')}</Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
