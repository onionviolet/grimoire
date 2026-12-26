import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../common/ui';

type Preview = Awaited<ReturnType<typeof window.electronAPI.importPersonalPreset>>;

export default function PresetImport({ disabled, occupied, onUse }: {
  disabled: boolean; occupied: boolean; onUse: (name: string, text: string) => void;
}) {
  const { t } = useTranslation();
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  function reset() {
    request.current++;
    setLoading(false);
    setPreview(undefined);
    setError('');
  }
  async function inspect() {
    reset();
    const id = request.current;
    setLoading(true);
    try {
      const result = await window.electronAPI.importPersonalPreset(source.trim());
      if (request.current === id) setPreview(result);
    } catch (cause) {
      if (request.current !== id) return;
      const reason = String(cause).split(': ').at(-1);
      setError(reason === 'missing' ? t('performance.repository.missing')
        : reason === 'size' ? t('performance.repository.size')
        : reason === 'source' ? t('performance.repository.sourceError')
        : reason === 'empty' ? t('performance.repository.empty') : t('performance.repository.failed'));
    } finally { if (request.current === id) setLoading(false); }
  }
  return <div className="min-w-0 space-y-2 rounded-sm border border-border p-3">
    <label className="grid gap-1">{t('performance.repository.source')}
      <input className="min-w-0 rounded-sm border border-border bg-bg-primary px-3 py-2" value={source}
        disabled={disabled} spellCheck={false} onChange={e => { reset(); setSource(e.target.value); }}
        onKeyDown={e => { if (e.key === 'Enter' && source.trim() && !loading) { e.preventDefault(); void inspect(); } }} />
    </label>
    <p className="text-xs text-text-secondary">{t('performance.repository.help')}</p>
    {error && <p role="alert" className="text-state-warning">{error}</p>}
    {preview && <>
      <p role="status">{t('performance.repository.summary', { count: preview.count, skipped: preview.skipped.length })}</p>
      {preview.skipped.length > 0 && <p className="max-h-20 overflow-auto break-all text-xs text-text-secondary">{preview.skipped.join(', ')}</p>}
      <pre tabIndex={0} className="max-h-48 overflow-auto rounded-sm bg-bg-primary p-2 text-xs">{preview.text}</pre>
    </>}
    <div className="flex flex-wrap gap-2">
      {preview ? <Button size="sm" disabled={disabled} onClick={() => {
        onUse(preview.name, preview.text); reset(); setSource('');
      }}>{occupied ? t('performance.repository.replace') : t('performance.repository.use')}</Button> :
        <Button size="sm" variant="secondary" isLoading={loading} disabled={disabled || !source.trim() || loading}
          onClick={() => void inspect()}>{t('performance.repository.preview')}</Button>}
      {(preview || loading) && <Button size="sm" variant="ghost" onClick={reset}>{t('performance.repository.cancel')}</Button>}
    </div>
  </div>;
}
