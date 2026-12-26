import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigKeyDefinition } from '../../types/electron';
import { Button } from '../common/ui';

export default function VariableSearch({ id, version, text, disabled, onEdit }: {
  id: string; version: string; text: string; disabled: boolean; onEdit: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<readonly ConfigKeyDefinition[]>([]);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(10);
  useEffect(() => {
    let current = true;
    setRows([]);
    setFailed(false);
    if (!window.electronAPI.getConfigKeyIndex) return;
    window.electronAPI.getConfigKeyIndex(id, version).then(result => {
      if (current) setRows(result);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [id, version]);
  const needle = query.trim().toLowerCase();
  const matches = rows.filter(row => [row.key, row.label, ...(row.notes ?? [])]
    .some(word => word.toLowerCase().includes(needle)));
  const lines = text.split('\n');
  return <div className="min-w-0 space-y-2">
    <label className="grid gap-1">{t('performance.lookup.search')}
      <input type="search" className="min-w-0 rounded-sm border border-border bg-bg-primary px-3 py-2"
        value={query} onChange={e => { setQuery(e.target.value); setLimit(10); }} />
    </label>
    {failed ? <p>{t('performance.lookup.failed')}</p> : <details open={!!needle || undefined}>
      <summary className="cursor-pointer text-xs text-text-secondary">{t('performance.lookup.matches', { count: matches.length })}</summary>
      <div className="max-h-72 divide-y divide-border overflow-y-auto">
        {matches.slice(0, limit).map(row => {
          const index = lines.findIndex(line => line.trim().split(/[\s=]/)[0].toLowerCase() === row.key);
          const known = row.gameDefault ?? row.engineDefault;
          const initial = index >= 0 ? lines[index].trim().replace(/^[^\s=]+[\s=]*/, '') : row.presetValue ?? known ?? '';
          return <div key={row.key} className="space-y-1 py-3">
            <code className="break-all text-sm">{row.key}</code>
            <p className="text-xs text-text-secondary">{t('performance.lookup.values', {
              preset: row.presetValue ?? t('performance.lookup.unset'), stock: known ?? t('performance.lookup.unknown'),
            })}</p>
            {row.notes?.map((note, i) => <p key={i} className="break-words text-xs">{note}</p>)}
            {row.reserved ? <p className="text-xs text-state-warning">{t('performance.lookup.reserved')}</p> :
              <form className="flex flex-wrap gap-2" onSubmit={event => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get('value')).trim();
                if (!value || disabled) return;
                const next = [...lines];
                next[index < 0 ? next.length : index] = row.key + ' ' + value;
                onEdit(next.join('\n').trim());
              }}>
                <input key={initial} name="value" required pattern="[A-Za-z0-9_.+\-]+" defaultValue={initial}
                  aria-label={row.key} className="w-24 rounded-sm border border-border bg-bg-primary px-2 py-1 font-mono" />
                <Button size="sm" type="submit" disabled={disabled}>{index < 0 ? t('performance.lookup.add') : t('performance.lookup.update')}</Button>
              </form>}
          </div>;
        })}
        {matches.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 20)}>{t('performance.lookup.more')}</Button>}
      </div>
    </details>}
  </div>;
}
