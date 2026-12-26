import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Link2, Unlink } from 'lucide-react';
import type { ForgeSource } from '../../types/skinDoctor';
import { Input } from '../common/forms';
import { Button, IconButton } from '../common/ui';

const noticeKey = 'grimoire.forge.sourceNoticeSeen';
let seenInSession = false;

function SourceNotice() {
  const { t } = useTranslation();
  const [visible, show] = useState(() => {
    try { return !seenInSession && !localStorage.getItem(noticeKey); }
    catch { return !seenInSession; }
  });
  useEffect(() => {
    seenInSession = true;
    try { localStorage.setItem(noticeKey, '1'); } catch { /* Session memory still works. */ }
  }, []);
  return <>
    <Button size="sm" variant="ghost" aria-expanded={visible} onClick={() => show(!visible)}>
      {visible ? t('foundry.skin.doctor.sources.hide') : t('foundry.skin.doctor.sources.rules')}
    </Button>
    {visible && <aside role="note" className="w-full space-y-1 rounded-sm bg-state-danger p-4 text-sm text-bg-primary">
      <strong>{t('foundry.skin.doctor.sources.heading')}</strong>
      <p>{t('foundry.skin.doctor.sources.notice')}</p>
    </aside>}
  </>;
}

export default function ForgeSources({ file }: { file: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return <div className="space-y-2 border-y border-border py-2">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <Button size="sm" variant="secondary" icon={Link2} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t('foundry.skin.doctor.sources.title')}</Button>
      {expanded && <SourceNotice />}
    </div>
    {expanded && <Shelf key={file} file={file} />}
  </div>;
}

function Shelf({ file }: { file: string }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<ForgeSource[]>([]);
  const [paired, setPaired] = useState<ForgeSource[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const sites = {
    skowt: t('foundry.skin.doctor.sources.skowt'),
    vroidHub: t('foundry.skin.doctor.sources.hub'),
    vroidStudio: t('foundry.skin.doctor.sources.studio'),
    sketchfab: t('foundry.skin.doctor.sources.sketchfab'),
    quaternius: t('foundry.skin.doctor.sources.quaternius'),
    other: t('foundry.skin.doctor.sources.other'),
  };
  const destinations = [
    [sites.vroidHub, 'https://hub.vroid.com/'],
    [sites.vroidStudio, 'https://vroid.com/en/studio'],
    [sites.skowt, 'https://skowt.cc/'],
    [sites.sketchfab, 'https://sketchfab.com/'],
    [sites.quaternius, 'https://quaternius.com/'],
  ];
  useEffect(() => {
    let active = true;
    const load = async (target?: string) => {
      const response = await window.electronAPI.forge({ action: 'sources', file: target });
      if (active) (target ? setPaired : setSaved)(response.sources ?? []);
    };
    void Promise.allSettled([load(), ...(file ? [load(file)] : [])]).then(results => {
      if (!active) return;
      if (results.some(result => result.status === 'rejected')) setError('read');
      setBusy(false);
    });
    return () => { active = false; };
  }, [file]);
  async function run(action: 'openSource' | 'addSource' | 'removeSource', url: string, target?: string, clear = false) {
    setBusy(true);
    setError('');
    try {
      if (action === 'openSource') await window.electronAPI.forge({ action, url });
      else {
        const response = await window.electronAPI.forge({ action, url, file: target });
        (target ? setPaired : setSaved)(response.sources ?? []);
        if (clear) setDraft('');
      }
    } catch { setError(action); }
    finally { setBusy(false); }
  }
  function row(entry: ForgeSource, target?: string) {
    const attach = !target && file && !paired.some(item => item.url === entry.url);
    return <li key={entry.url} className="space-y-1 border-t border-border py-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Button size="sm" icon={ExternalLink} variant="ghost" onClick={() => void run('openSource', entry.url)}>
          {sites[entry.provider]}
        </Button>
        <div className="flex gap-1">
          {attach && <Button size="sm" variant="secondary" onClick={() => void run('addSource', entry.url, file)}>
            {t('foundry.skin.doctor.sources.attach')}
          </Button>}
          <IconButton size="sm" icon={Unlink} label={t('foundry.skin.doctor.sources.remove', { url: entry.url })}
            onClick={() => void run('removeSource', entry.url, target)} />
        </div>
      </div>
      <p className="break-all">{entry.url}</p>
    </li>;
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2">
    <p>{t('foundry.skin.doctor.sources.hint')}</p>
    <div className="flex flex-wrap gap-1">
      {destinations.map(([name, url]) => <Button key={url} variant="ghost" size="sm" icon={ExternalLink}
        onClick={() => void run('openSource', url)}>{name}</Button>)}
    </div>
    <label className="block space-y-1">
      <span className="block break-all text-text-primary">{file ? t('foundry.skin.doctor.sources.forFile', { file }) : t('foundry.skin.doctor.sources.shelf')}</span>
      <Input type="url" inputSize="sm" value={draft} placeholder={t('foundry.skin.doctor.sources.placeholder')}
        onChange={event => setDraft(event.target.value)} />
    </label>
    <Button size="sm" variant="secondary" disabled={!draft.trim()}
      onClick={() => void run('addSource', draft.trim(), file || undefined, true)}>
      {file ? t('foundry.skin.doctor.sources.add') : t('foundry.skin.doctor.sources.save')}
    </Button>
    {error && <p role="alert" className="text-state-danger">{error === 'addSource'
      ? t('foundry.skin.doctor.sources.invalid') : t('foundry.skin.doctor.sources.failed')}</p>}
    {busy && <p role="status">{t('foundry.skin.doctor.working')}</p>}
    {!!paired.length && <ul>{paired.map(entry => row(entry, file))}</ul>}
    {!!saved.length && <>
      {file && <p className="text-text-primary">{t('foundry.skin.doctor.sources.shelf')}</p>}
      <ul>{saved.map(entry => row(entry))}</ul>
    </>}
  </fieldset>;
}
