import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../common/ui';
import { Input } from '../common/forms';
import { compiledSoundEntry, serializeSoundStagedEdit, type FoundryStagedSoundEdit } from './soundStagedEdit';
import { AUDIO_EXTENSION } from './voiceBatchMatches';

const PAGE = 60;
type Row = { label: string; event: string; vsnd: readonly string[] };

export default function SoundBatchStaging({ hero, heroName, rows, onStage }: {
  hero: string;
  heroName: string;
  rows: readonly Row[];
  onStage: (edit: FoundryStagedSoundEdit) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [audio, setAudio] = useState<{ name: string; path: string }>();
  const [invalid, setInvalid] = useState(false);
  const [staged, setStaged] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState(new Set<string>());
  const clips = useMemo(() => {
    const entries = new Map<string, { path: string; label: string; search: string }>();
    if (open) for (const row of rows) for (const path of row.vsnd) {
      const key = compiledSoundEntry(path);
      if (!key) continue;
      const entry = entries.get(key) ?? { path, label: row.label, search: key };
      entry.search += ' ' + (row.label + ' ' + row.event).toLowerCase();
      entries.set(key, entry);
    }
    return entries;
  }, [rows, open]);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return [...clips].filter(([, entry]) => entry.search.includes(term));
  }, [clips, query]);
  const targets = [...selected].filter(key => clips.has(key));

  function stage() {
    if (!audio || !targets.length) return;
    const title = t('foundry.sound.soundBatch.name', { hero: heroName, file: audio.name });
    const assignments = targets.sort().map(key => ({ clipPath: clips.get(key)!.path, audioPath: audio.path }));
    onStage(serializeSoundStagedEdit({
      id: 'sound-batch:' + hero + ':' + targets.join(','),
      title,
      precedence: 0,
      request: { heroCodename: hero, heroName, name: title, audioPath: audio.path, assignments },
    }));
    setSelected(new Set());
    setStaged(title);
  }

  return <details onToggle={event => setOpen(event.currentTarget.open)} className="space-y-3 rounded-sm border border-border bg-bg-secondary p-3">
    <summary className="cursor-pointer text-sm font-medium text-text-primary">{t('foundry.sound.soundBatch.title')}</summary>
    <Input type="file" accept=".mp3,.wav,.ogg,.flac,.m4a,.aac,.opus" aria-label={t('foundry.sound.soundBatch.choose')}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        const path = file && AUDIO_EXTENSION.test(file.name) && window.electronAPI.getDroppedFilePath(file);
        setAudio(path && file ? { name: file.name, path } : undefined);
        setInvalid(!!file && !path);
        setStaged('');
      }} />
    {invalid && <p role="alert" className="text-sm text-state-warning">{t('foundry.sound.soundBatch.invalid')}</p>}
    <Input type="search" placeholder={t('foundry.sound.soundBatch.search')} aria-label={t('foundry.sound.soundBatch.search')}
      value={query} onChange={event => { setQuery(event.target.value); setLimit(PAGE); }} />
    <div className="max-h-56 overflow-y-auto">
      {matches.slice(0, limit).map(([key, entry]) => (
        <label key={key} className="flex cursor-pointer items-center gap-2 py-2 text-sm">
          <input type="checkbox" checked={selected.has(key)} onChange={() => {
            const next = new Set(selected);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            setSelected(next);
            setStaged('');
          }} />
          <span className="break-all">{entry.label}<span className="block text-xs text-text-secondary">{entry.path}</span></span>
        </label>
      ))}
      {matches.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + PAGE)}>{t('foundry.sound.soundBatch.more')}</Button>}
    </div>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={!audio || !targets.length} onClick={stage}>{t('foundry.sound.soundBatch.stage', { count: targets.length })}</Button>
      <Button size="sm" variant="ghost" disabled={!selected.size} onClick={() => setSelected(new Set())}>{t('foundry.sound.soundBatch.clear')}</Button>
    </div>
    {staged && <p role="status" className="break-all text-sm">{t('foundry.sound.soundBatch.staged', { name: staged })}</p>}
  </details>;
}
