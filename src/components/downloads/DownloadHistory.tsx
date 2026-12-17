import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ModalHeader } from '../common/ui';
import { Modal, ModalBody } from '../common/Modal';
import { ConfirmModal } from '../common/PageComponents';
import type { DownloadJob } from '../../types/downloadJobs';

const readable = (failure: unknown) => String(failure).replace(/^Error: (Error invoking remote method '[^']+': (Error: )?)?/, '');

/** `triggerHidden` keeps an open list on screen while the live queue replaces its button. */
export default function DownloadHistory({ compact = false, triggerHidden = false }: { compact?: boolean; triggerHidden?: boolean }) {
  const { t } = useTranslation();
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const refresh = async () => {
    try { setJobs(await window.electronAPI.getDownloadJobs()); setError(null); }
    catch (failure) { setError(String(failure)); }
  };
  useEffect(() => {
    let active = true;
    const load = () => { void window.electronAPI.getDownloadJobs().then(next => { if (active) setJobs(next); }).catch(failure => { if (active) setError(String(failure)); }); };
    load();
    const unsubscribe = window.electronAPI.onDownloadQueueUpdated(load);
    return () => { active = false; unsubscribe(); };
  }, []);
  // A request settles only once its mod is installed, so each row waits on its
  // own and the main process queues them in the order they were sent.
  const retry = async (targets: DownloadJob[]) => {
    const ids = targets.map(job => job.id);
    setBusy(current => new Set([...current, ...ids])); setError(null);
    const failures = await Promise.all(ids.map(async id => {
      try { await window.electronAPI.retryDownloadJob(id); return null; }
      catch (failure) { return String(failure); }
      finally { setBusy(current => new Set([...current].filter(other => other !== id))); }
    }));
    await refresh();
    // Cancelling is the player's choice, and the row already says so.
    const failure = failures.find(message => message && !/cancelled/i.test(message));
    if (failure) setError(readable(failure));
  };
  // The targets outlive `open` so the count holds still while the dialog fades out.
  const [confirm, setConfirm] = useState<{ open: boolean; targets: DownloadJob[] }>({ open: false, targets: [] });
  const closeConfirm = () => setConfirm(current => ({ ...current, open: false }));
  const remove = async (targets: DownloadJob[]) => {
    closeConfirm(); setError(null);
    try { await window.electronAPI.removeDownloadJobs(targets.map(job => job.id)); await refresh(); }
    catch (failure) { setError(readable(failure)); }
  };
  const resumable = jobs.filter(job => ['paused', 'failed'].includes(job.state));
  const ready = resumable.filter(job => !busy.has(job.id));
  const content = <div className="space-y-3">
    <p className="text-sm text-text-secondary">{t('downloadHistory.help')}</p>
    {error && <p role="alert" className="break-all text-sm text-state-danger">{error}</p>}
    {ready.length > 1 && <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={() => void retry(ready)}>{t('downloadHistory.resumeAll', { count: ready.length })}</Button>
      <Button variant="danger" size="sm" onClick={() => setConfirm({ open: true, targets: ready })}>{t('downloadHistory.removeAll', { count: ready.length })}</Button>
    </div>}
    {[...jobs].reverse().filter((job, index) => index < 30 || resumable.includes(job)).map(job => <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
      <div className="min-w-0"><p className="break-all text-sm text-text-primary">{job.args.modName || job.args.fileName}</p>
        {job.args.modName && job.args.modName !== job.args.fileName && <p className="break-all text-xs text-text-secondary">{job.args.fileName}</p>}
        <p className="text-xs text-text-secondary">{t(`downloadHistory.states.${job.state}`)}</p>
        {job.error && <p className="break-all text-xs text-state-warning">{job.error}</p>}</div>
      {['paused', 'failed', 'cancelled'].includes(job.state) && <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={busy.has(job.id)} onClick={() => void remove([job])}>{t('downloadHistory.remove')}</Button>
        <Button variant="secondary" size="sm" isLoading={busy.has(job.id)} onClick={() => void retry([job])}>{t('downloadHistory.retry')}</Button>
      </div>}
    </div>)}
    {!jobs.length && <p className="text-sm text-text-secondary">{t('downloadHistory.empty')}</p>}
    <Button variant="ghost" size="sm" onClick={() => void refresh()}>{t('common.actions.refresh')}</Button>
    <ConfirmModal isOpen={confirm.open} variant="danger" title={t('downloadHistory.removeAllTitle')}
      message={t('downloadHistory.removeAllMessage', { count: confirm.targets.length })} confirmLabel={t('downloadHistory.remove')}
      onCancel={closeConfirm} onConfirm={() => void remove(confirm.targets)} />
  </div>;
  if (!compact) return <Card title={t('downloadHistory.title')} className="p-4">{content}</Card>;
  return <>
    {!triggerHidden && resumable.length > 0 && <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>{t('downloadHistory.unfinished', { count: resumable.length })}</Button>}
    <Modal open={open} onClose={() => setOpen(false)} size="lg" labelledBy="download-history-title">
      <ModalHeader title={t('downloadHistory.title')} titleId="download-history-title" onClose={() => setOpen(false)} />
      <ModalBody>{content}</ModalBody>
    </Modal>
  </>;
}
