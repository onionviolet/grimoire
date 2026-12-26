import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { parseGameBananaItemUrl } from '../../types/gamebanana';
import type { ForgeResult } from '../../types/skinDoctor';
import { Input, Select } from '../common/forms';
import { Button } from '../common/ui';

type Props = {
  dirty: boolean;
  importFile: (modId: number, fileId: number) => Promise<string[]>;
};

export default function ForgeGameBanana(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <div className="min-w-0 space-y-2">
    <Button size="sm" variant="secondary" icon={Download} aria-expanded={open} onClick={() => setOpen(!open)}>
      {t('foundry.skin.doctor.gameBanana.title')}
    </Button>
    {open && <FilePicker {...props} />}
  </div>;
}

function FilePicker({ dirty, importFile }: Props) {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [files, setFiles] = useState<ForgeResult['gameBananaFiles']>();
  const [selection, setSelection] = useState('');
  const [pending, setPending] = useState<'list' | 'import'>();
  const [error, setError] = useState('');
  const [imported, setImported] = useState<string[]>([]);
  const request = useRef(0);
  const item = parseGameBananaItemUrl(url);
  const modId = item?.section === 'Mod' && Number.isSafeInteger(item.id) ? item.id : undefined;
  const file = files?.find(entry => String(entry.id) === selection);

  function clearList() {
    request.current++;
    setFiles(undefined);
    setSelection('');
    setError('');
    setImported([]);
    setPending(undefined);
  }
  async function list() {
    if (pending || !modId) return;
    clearList();
    const id = request.current;
    setPending('list');
    try {
      const result = await window.electronAPI.forge({ action: 'gameBananaFiles', modId });
      if (id !== request.current) return;
      if (!result.gameBananaFiles) throw new Error('list');
      setFiles(result.gameBananaFiles);
      if (result.gameBananaFiles.length === 1) setSelection(String(result.gameBananaFiles[0].id));
    } catch {
      if (id === request.current) setError(t('foundry.skin.doctor.gameBanana.listFailed'));
    } finally {
      if (id === request.current) setPending(undefined);
    }
  }
  async function download() {
    if (!modId || !file || dirty || pending || imported.length) return;
    setPending('import');
    setError('');
    try { setImported(await importFile(modId, file.id)); }
    catch { setError(t('foundry.skin.doctor.gameBanana.importFailed')); }
    finally { setPending(undefined); }
  }

  return <div className="min-w-0 space-y-2">
    <label className="block space-y-1 text-text-primary">
      {t('foundry.skin.doctor.gameBanana.url')}
      <Input type="url" inputSize="sm" value={url} disabled={pending === 'import'}
        placeholder={t('foundry.skin.doctor.gameBanana.placeholder')}
        onChange={event => { clearList(); setUrl(event.target.value); }}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); void list(); }
        }} />
    </label>
    {url.trim() && !modId && <p role="alert" className="text-state-danger">{t('foundry.skin.doctor.gameBanana.invalid')}</p>}
    <Button size="sm" variant="secondary" disabled={!modId || !!pending} isLoading={pending === 'list'} onClick={() => void list()}>
      {t('foundry.skin.doctor.gameBanana.list')}
    </Button>
    {files?.length === 0 && <p role="status">{t('foundry.skin.doctor.gameBanana.empty')}</p>}
    {!!files?.length && <>
      <label className="block min-w-0 space-y-1 text-text-primary">
        {t('foundry.skin.doctor.gameBanana.file')}
        <Select inputSize="sm" value={selection} disabled={!!pending}
          onChange={event => { setSelection(event.target.value); setImported([]); setError(''); }}>
          {files.length > 1 && <option value="">{t('foundry.skin.doctor.gameBanana.choose')}</option>}
          {files.map(entry => <option key={entry.id} value={entry.id}>{entry.fileName}</option>)}
        </Select>
      </label>
      <p>{t('foundry.skin.doctor.gameBanana.hint')}</p>
      {dirty && <p>{t('foundry.skin.doctor.gameBanana.dirty')}</p>}
      <Button size="sm" variant="secondary" disabled={dirty || !file || !!imported.length}
        isLoading={pending === 'import'} onClick={() => void download()}>
        {t('foundry.skin.doctor.gameBanana.download')}
      </Button>
    </>}
    {!!imported.length && <p role="status" className="break-all text-text-primary">
      {t('foundry.skin.doctor.gameBanana.added', { names: imported.join(', ') })}
    </p>}
    {error && <p role="alert" className="text-state-danger">{error}</p>}
  </div>;
}
