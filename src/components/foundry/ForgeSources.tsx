import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, ExternalLink, ImagePlus, Link2, Maximize2, Unlink } from 'lucide-react';
import { readSkowtPose } from '../../lib/skowtPose';
import type { ForgeSource, SkowtDetails } from '../../types/skinDoctor';
import { Input } from '../common/forms';
import { Modal, ModalBody } from '../common/Modal';
import { Button, IconButton, ModalHeader } from '../common/ui';
import { ForgeOverlay } from './ForgeOverlay';

const noticeKey = 'grimoire.forge.sourceNoticeSeen';
let seenInSession = false;

function SourceNotice() {
  const { t } = useTranslation();
  const [visible, show] = useState(() => {
    try { return !seenInSession && !localStorage.getItem(noticeKey); }
    catch { return !seenInSession; }
  });
  useEffect(() => {
    try { localStorage.setItem(noticeKey, '1'); } catch { seenInSession = true; }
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

type SourceProps = {
  file: string;
  captureRef?: RefObject<(() => string) | null>;
  onViewDirection?: (pose: { eye: [number, number, number]; target: [number, number, number] }) => void;
};

function PageDetails({ url }: { url: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<SkowtDetails>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const assetId = /^https:\/\/skowt\.cc\/a\/([A-Za-z0-9]{9})(?:[?#/]|$)/.exec(url)?.[1];
  if (!assetId) return null;
  async function read(assetId: string) {
    setBusy(true);
    setFailed(false);
    try {
      const result = await window.electronAPI.forge({ action: 'inspectSkowt', assetId });
      if (!result.skowt) throw new Error('source');
      setData(result.skowt);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  if (!data) return <div className="space-y-1">
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void read(assetId)}>
      {busy ? t('foundry.skin.doctor.working') : t('foundry.skin.doctor.sources.inspectPage')}
    </Button>
    <p>{t('foundry.skin.doctor.sources.pageHint')}</p>
    {failed && <p role="alert">{t('foundry.skin.doctor.sources.pageError')}</p>}
  </div>;
  return <div className="space-y-1 rounded-sm bg-bg-sunken p-2 tabular-nums">
    <p className="text-text-primary">{t('foundry.skin.doctor.sources.pageStats', {
      bones: data.bones, vertices: data.vertices, height: data.heightM,
    })}</p>
    {data.animations.length > 0 && <details>
      <summary className="cursor-pointer">{t('foundry.skin.doctor.sources.pageClips', { count: data.animations.length })}</summary>
      <ul className="max-h-40 overflow-y-auto break-words" tabIndex={0}>
        {data.animations.map((a, i) => <li key={i}>{a.name} · {a.seconds} s {a.loop && '↻'}</li>)}
      </ul>
    </details>}
    {data.props.length > 0 && <details>
      <summary className="cursor-pointer">{t('foundry.skin.doctor.sources.pageProps')}</summary>
      <div className="max-h-40 overflow-y-auto break-words" tabIndex={0}>
        {data.props.map((prop, i) => <div key={i}>
          <strong>{prop.label}</strong>
          {prop.windows.map(w => <p key={w.clip}>{w.clip} · {w.start}–{w.end} s</p>)}
        </div>)}
      </div>
    </details>}
  </div>;
}

function PoseDetails({ url, onViewDirection }: { url: string; onViewDirection: SourceProps['onViewDirection'] }) {
  const { t } = useTranslation();
  const pose = useMemo(() => readSkowtPose(url), [url]);
  if (!pose) return null;
  const { eye, target, clip, time, joints, faces, chains } = pose;
  return <div className="space-y-1 rounded-sm bg-bg-sunken p-2">
    <p className="break-all text-sm text-text-primary">
      {clip ? t('foundry.skin.doctor.sources.poseTime', { clip, time: time.toFixed(2) })
        : t('foundry.skin.doctor.sources.savedPose')}
    </p>
    <p className="tabular-nums">{t('foundry.skin.doctor.sources.poseStats', { joints, faces, chains })}</p>
    {onViewDirection && <>
      <Button size="sm" variant="secondary" onClick={() => onViewDirection({ eye, target })}>
        {t('foundry.skin.doctor.sources.matchAngle')}
      </Button>
      <p>{t('foundry.skin.doctor.sources.angleHint')}</p>
    </>}
  </div>;
}

// Keep the full link for every action. A saved pose fragment can be tens of thousands of characters.
function shortLink(url: string) {
  const pose = url.indexOf('#pose=');
  const end = Math.min(96, pose < 0 ? url.length : pose);
  return end === url.length ? url : url.slice(0, end) + '…';
}

export default function ForgeSources({ file, captureRef, onViewDirection }: SourceProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return <div className="space-y-2 border-y border-border py-2">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <Button size="sm" variant="secondary" icon={Link2} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t('foundry.skin.doctor.sources.title')}</Button>
      {expanded && <SourceNotice />}
    </div>
    {expanded && <Shelf key={file} file={file} captureRef={captureRef} onViewDirection={onViewDirection} />}
  </div>;
}

type View = { reference: string; url: string; outfit?: string };

function ReferenceView({ view, file, close }: { view: View; file: string; close: () => void }) {
  const { t } = useTranslation();
  const title = t('foundry.skin.doctor.sources.reference');
  return <Modal size="none" panelClassName="max-w-7xl" ariaLabel={title} onClose={close}>
    <ModalHeader title={title} subtitle={view.url} subtitleTitle={view.url} onClose={close} />
    <ModalBody>
      <div className={view.outfit ? 'grid gap-4 sm:grid-cols-2' : ''}>
        <figure className="min-w-0 space-y-2">
          {view.outfit && <figcaption className="text-sm text-text-primary">{title}</figcaption>}
          <img decoding="async" className={view.outfit ? 'h-[53vh] w-full rounded-sm bg-bg-sunken object-contain'
            : 'h-[75vh] w-full rounded-sm bg-bg-sunken object-contain'}
            src={view.reference} alt={t('foundry.skin.doctor.sources.alt', { url: view.url })} />
        </figure>
        {view.outfit && <figure className="min-w-0 space-y-2">
          <figcaption className="truncate text-sm text-text-primary" title={file}>{file}</figcaption>
          <img decoding="async" className="h-[53vh] w-full rounded-sm bg-bg-sunken object-contain" src={view.outfit} alt={file} />
        </figure>}
      </div>
      {view.outfit && <ForgeOverlay reference={view.reference} preview={view.outfit} />}
    </ModalBody>
  </Modal>;
}

function Shelf({ file, captureRef, onViewDirection }: SourceProps) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<ForgeSource[]>([]);
  const [paired, setPaired] = useState<ForgeSource[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>();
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
  async function run(action: 'openSource' | 'addSource' | 'removeSource' | 'attachReference' | 'removeReference',
    url: string, target?: string, clear = false) {
    setBusy(true);
    setError('');
    try {
      if (action === 'openSource') await window.electronAPI.forge({ action, url });
      else {
        const response = await window.electronAPI.forge({ action, url, file: target });
        if (response.canceled) return;
        const sources = response.sources ?? [];
        (target ? setPaired : setSaved)(sources);
        // A link can appear on the shelf and on this outfit. Both use the same local PNG.
        if (action === 'attachReference' || action === 'removeReference') {
          const updated = sources.find(entry => entry.url === url);
          if (updated) (target ? setSaved : setPaired)(items => items.map(item => item.url === url ? updated : item));
        }
        if (clear) setDraft('');
      }
    } catch { setError(action); }
    finally { setBusy(false); }
  }
  function compare(reference: string, url: string) {
    try {
      const outfit = captureRef?.current?.();
      if (!outfit?.startsWith('data:image/png;base64,')) throw new Error('preview');
      setError('');
      setView({ reference, url, outfit });
    } catch { setError('preview'); }
  }
  function row(entry: ForgeSource, target?: string) {
    const skowt = entry.provider === 'skowt';
    const label = shortLink(entry.url);
    const reference = skowt && entry.reference?.startsWith('data:image/png;base64,') ? entry.reference : undefined;
    const attach = !target && file && !paired.some(item => item.url === entry.url);
    return <li key={entry.url} className="space-y-1 border-t border-border py-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Button size="sm" icon={ExternalLink} variant="ghost" onClick={() => void run('openSource', entry.url)}>
          {sites[entry.provider]}
        </Button>
        <div className="flex flex-wrap gap-1">
          {attach && <Button size="sm" variant="secondary" onClick={() => void run('addSource', entry.url, file)}>
            {t('foundry.skin.doctor.sources.attach')}
          </Button>}
          <IconButton size="sm" icon={Unlink} label={t('foundry.skin.doctor.sources.remove', { url: label })}
            onClick={() => void run('removeSource', entry.url, target)} />
        </div>
      </div>
      <p className="break-all">{label}</p>
      {skowt && <PageDetails url={entry.url} />}
      {skowt && <PoseDetails url={entry.url} onViewDirection={file ? onViewDirection : undefined} />}
      {reference && <img loading="lazy" decoding="async" className="max-h-60 w-full rounded-sm bg-bg-sunken object-contain"
        alt={t('foundry.skin.doctor.sources.alt', { url: label })} src={reference} />}
      {skowt && <div className="flex flex-wrap items-center gap-1 pt-1">
        {reference && <>
          {file && <Button size="sm" variant="secondary" icon={Columns2} onClick={() => compare(reference, label)}>
            {t('foundry.skin.doctor.sources.compare')}
          </Button>}
          <Button size="sm" variant="secondary" icon={Maximize2} onClick={() => setView({ reference, url: label })}>
            {t('foundry.skin.doctor.sources.enlarge')}
          </Button>
        </>}
        <Button size="sm" variant={reference ? 'ghost' : 'secondary'} icon={ImagePlus}
          onClick={() => void run('attachReference', entry.url, target)}>
          {reference ? t('foundry.skin.doctor.sources.replacePng') : t('foundry.skin.doctor.sources.attachPng')}
        </Button>
        {reference && <Button size="sm" variant="ghost" onClick={() => void run('removeReference', entry.url, target)}>
          {t('foundry.skin.doctor.sources.removePng')}
        </Button>}
      </div>}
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
      ? t('foundry.skin.doctor.sources.invalid') : error === 'preview' ? t('foundry.skin.doctor.sources.previewFailed')
      : error === 'attachReference' ? t('foundry.skin.doctor.sources.pngFailed') : t('foundry.skin.doctor.sources.failed')}</p>}
    {busy && <p role="status">{t('foundry.skin.doctor.working')}</p>}
    {!!paired.length && <ul>{paired.map(entry => row(entry, file))}</ul>}
    {!!saved.length && <>
      {file && <p className="text-text-primary">{t('foundry.skin.doctor.sources.shelf')}</p>}
      <ul>{saved.map(entry => row(entry))}</ul>
    </>}
    {view && <ReferenceView view={view} file={file} close={() => setView(undefined)} />}
  </fieldset>;
}
