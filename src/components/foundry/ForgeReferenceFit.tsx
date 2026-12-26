import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, ScanLine } from 'lucide-react';
import { cutoutPng } from '../../lib/forgeCutout';
import type { ForgeResult, ReferenceFit } from '../../types/skinDoctor';
import { Modal, ModalBody, ModalFooter } from '../common/Modal';
import { Button, ModalHeader } from '../common/ui';

type View = 'front' | 'side' | 'check';
type Inputs = Partial<Record<View, string>>;
type Props = {
  file: string;
  dirty: boolean;
  select: (response: ForgeResult) => void;
};
const views: View[] = ['front', 'side', 'check'];
const percent = (v: number) => (100 * v).toFixed(1) + '%';

function Scores({ report }: { report: ReferenceFit }) {
  const { t } = useTranslation();
  const [active, setActive] = useState<View>('front');
  const pair = report.images?.[active];
  const gear = report.attachments;
  const mm = (metres: number) => (metres * 1000).toFixed(1);
  return <div className="space-y-3" role="status">
    <strong className="text-text-primary">{report.improved
      ? t('foundry.skin.doctor.referenceFit.saved') : t('foundry.skin.doctor.referenceFit.kept')}</strong>
    <p>{t('foundry.skin.doctor.referenceFit.metric', { count: report.iterations })}</p>
    {pair && <>
      <div className="flex flex-wrap gap-1">
        {views.map(view => report.images?.[view] && <Button size="sm" key={view}
          variant={active === view ? 'primary' : 'secondary'} aria-pressed={active === view}
          onClick={() => setActive(view)}>{t(`foundry.skin.doctor.referenceFit.${view}`)}</Button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {pair.map((png, i) => <figure key={i} className="rounded-md bg-bg-sunken p-2 text-center">
          <img src={'data:image/png;base64,' + png} alt="" className="h-44 w-full object-contain sm:h-56" />
          <figcaption className="pt-1 text-text-primary">{i === 0
            ? t('foundry.skin.doctor.referenceFit.before') : t('foundry.skin.doctor.referenceFit.trial')}</figcaption>
        </figure>)}
      </div>
      <p>{t('foundry.skin.doctor.referenceFit.legend')}</p>
    </>}
    <table className="w-full text-right tabular-nums">
      <thead><tr>
        <th className="text-left">{t('foundry.skin.doctor.referenceFit.view')}</th>
        <th>{t('foundry.skin.doctor.referenceFit.before')}</th>
        <th>{t('foundry.skin.doctor.referenceFit.trial')}</th>
      </tr></thead>
      <tbody>{views.map(view => {
        const before = report.before[view], after = report.after[view];
        if (before == null || after == null) return null;
        return <tr key={view}>
          <th scope="row" className="text-left font-normal">{t(`foundry.skin.doctor.referenceFit.${view}`)}</th>
          <td>{percent(before)}</td>
          <td className={after < before ? 'text-state-warning' : 'text-text-primary'}>{percent(after)}</td>
        </tr>;
      })}</tbody>
    </table>
    {gear && <p className="text-text-primary">{t('foundry.skin.doctor.referenceFit.attachments', {
      parts: gear.parts, samples: gear.samples, before: mm(gear.before), after: mm(gear.after), change: mm(gear.maxChange),
    })}</p>}
  </div>;
}

export default function ForgeReferenceFit({ file, dirty, select }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<Inputs>({});
  const [originals, setOriginals] = useState<Inputs>({});
  const [busy, setBusy] = useState<'starter' | 'pick' | 'fit' | 'cancel'>();
  const running = useRef(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ReferenceFit>();
  const [canceled, setCanceled] = useState(false);
  const title = t('foundry.skin.doctor.referenceFit.title');
  useEffect(() => () => {
    if (running.current) void window.electronAPI.forge({ action: 'cancelReferenceFit' }).catch(() => {});
  }, []);

  async function start() {
    setError('');
    setBusy('starter');
    try {
      const response = await window.electronAPI.forge({ action: 'starterRig' });
      if (!response.file) throw new Error('starter');
      select(response);
    } catch { setError(t('foundry.skin.doctor.failed')); }
    finally { setBusy(undefined); }
  }
  function replace(view: View, value?: string, original?: string) {
    setOriginals(old => ({ ...old, [view]: original }));
    setImages(old => ({ ...old, [view]: value }));
    setReport(undefined);
    setError('');
    setCanceled(false);
  }
  async function cutout(view: View) {
    const current = images[view];
    if (!current || busy) return;
    if (originals[view]) return replace(view, originals[view]);
    setBusy('pick');
    try { replace(view, await cutoutPng(current), current); }
    catch { setError(t('foundry.skin.doctor.referenceFit.cutoutError')); }
    finally { setBusy(undefined); }
  }
  async function pick(view: View) {
    setBusy('pick');
    setError('');
    try {
      const response = await window.electronAPI.forge({ action: 'referenceImage' });
      if (response.referenceImage) replace(view, response.referenceImage);
    } catch { setError(t('foundry.skin.doctor.referenceFit.fitViews')); }
    finally { setBusy(undefined); }
  }
  async function fit() {
    const { front, side, check } = images;
    if (!file || !front || !side || busy || dirty) return;
    setError('');
    setCanceled(false);
    setReport(undefined);
    setBusy('fit');
    running.current = true;
    try {
      const result = await window.electronAPI.forge({ action: 'referenceFit', file, front, side, check });
      if (result.canceled) { setCanceled(true); return; }
      if (!result.referenceFit) throw new Error('fitFailed');
      setReport(result.referenceFit);
      if (result.file) select(result);
    } catch (err) {
      const reason = /\b(fitBusy|fitBlender|fitTimeout|fitLimit|fitViews|fitModel|changed)\b/.exec(String(err))?.[1];
      setError(reason === 'changed' ? t('foundry.skin.doctor.changed')
        : t(`foundry.skin.doctor.referenceFit.${reason ?? 'fitFailed'}`));
    } finally {
      running.current = false;
      setBusy(undefined);
    }
  }
  async function cancel() {
    setBusy('cancel');
    try { await window.electronAPI.forge({ action: 'cancelReferenceFit' }); }
    catch { if (running.current) setBusy('fit'); }
  }
  function close() {
    if (!busy) { setOpen(false); setError(''); setReport(undefined); setCanceled(false); }
  }
  return <div className="space-y-2">
    {!file ? <>
      <Button size="sm" variant="secondary" icon={Box} disabled={!!busy || dirty} onClick={() => void start()}>
        {t('foundry.skin.doctor.referenceFit.starter')}
      </Button>
      <p>{t('foundry.skin.doctor.referenceFit.starterHint')}</p>
    </> : <Button size="sm" variant="secondary" icon={ScanLine} disabled={dirty || !!busy}
      onClick={() => setOpen(true)}>{title}</Button>}
    {!open && error && <p role="alert">{error}</p>}
    {open && <Modal ariaLabel={title} size="lg" onClose={close} dismissable={!busy}>
      <ModalHeader title={title} subtitle={file} subtitleTitle={file} onClose={close} closeDisabled={!!busy} />
      <ModalBody className="space-y-4 text-sm text-text-secondary">
        {report && <Scores report={report} />}
        {!report?.improved && <>
        <p>{t('foundry.skin.doctor.referenceFit.hint')}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {views.map(view => <div className="min-w-0 space-y-2 rounded-md border border-border p-2" key={view}>
            <div className="flex h-32 items-center justify-center rounded-sm bg-bg-sunken">
              {images[view] ? <img alt={t(`foundry.skin.doctor.referenceFit.${view}`)} className="h-full w-full object-contain"
                src={'data:image/png;base64,' + images[view]} /> : <ScanLine aria-hidden="true" size={24} />}
            </div>
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void pick(view)}>
              {t(`foundry.skin.doctor.referenceFit.${view}`)}
            </Button>
            {images[view] && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void cutout(view)}>
              {t(originals[view] ? 'foundry.skin.doctor.referenceFit.undoCutout' : 'foundry.skin.doctor.referenceFit.cutout')}
            </Button>}
            {view === 'check' && images.check &&
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => replace('check')}>
                {t('foundry.skin.doctor.referenceFit.remove')}
              </Button>}
          </div>)}
        </div>
        <p>{t('foundry.skin.doctor.referenceFit.validation')}</p>
        </>}
        {error && <p role="alert" className="text-state-danger">{error}</p>}
        {canceled && <p role="status">{t('foundry.skin.doctor.referenceFit.canceled')}</p>}
        {(busy === 'fit' || busy === 'cancel') && <p role="status">{t('foundry.skin.doctor.referenceFit.running')}</p>}
      </ModalBody>
      <ModalFooter>
        {busy === 'fit' || busy === 'cancel'
          ? <Button variant="secondary" disabled={busy === 'cancel'} onClick={() => void cancel()}>
            {t('foundry.skin.doctor.referenceFit.cancel')}
          </Button>
          : <>
            <Button variant="secondary" disabled={!!busy} onClick={close}>
              {report?.improved ? t('foundry.skin.doctor.referenceFit.compare') : t('foundry.skin.doctor.referenceFit.close')}
            </Button>
            {!report?.improved && <Button disabled={!!busy || !images.front || !images.side || dirty} onClick={() => void fit()}>
              {t('foundry.skin.doctor.referenceFit.run')}
            </Button>}
          </>}
      </ModalFooter>
    </Modal>}
  </div>;
}
