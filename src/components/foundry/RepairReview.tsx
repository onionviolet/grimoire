import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RepairPreview } from '../../types/mcp';
import { revealPath } from '../../lib/api';
import { useAppStore } from '../../stores/appStore';
import { showToast } from '../../stores/toastStore';
import AudioPreviewPlayer from '../AudioPreviewPlayer';
import { Modal, ModalBody, ModalFooter } from '../common/Modal';
import { Button, ModalHeader } from '../common/ui';

export function RepairReview() {
  const { t } = useTranslation();
  const volume = useAppStore(state => state.soundVolume);
  const [preview, setPreview] = useState<RepairPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const deciding = useRef(false);
  useEffect(() => {
    const api = window.electronAPI.repairReview;
    let revision = 0;
    const sync = () => {
      const current = ++revision;
      void api.preview().then(value => { if (current === revision) setPreview(value); });
    };
    const unsubscribe = api.onChanged(sync);
    sync();
    return () => { revision++; unsubscribe(); };
  }, []);

  if (!preview) return null;
  const { id, changes, sound } = preview;
  const decide = async (approve: boolean) => {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(true);
    try {
      const result = await window.electronAPI.repairReview.decide(id, approve);
      if (result.status === 'applied' && result.backupPath) {
        const path = result.backupPath;
        showToast(t('installed.repairs.repaired', { count: changes.length }), {
          tone: 'success', duration: 15000, actionLabel: t('installed.repairs.backups'), onAction: () => void revealPath(path),
        });
        void useAppStore.getState().loadMods({ afterCurrent: true, force: true });
      } else if (result.status !== 'declined') {
        showToast(t('installed.review.failed'), { tone: 'warning' });
      }
    } catch {
      showToast(t('installed.review.failed'), { tone: 'error' });
    } finally {
      deciding.current = false;
      setBusy(false);
    }
  };
  const close = () => void decide(false);
  return <Modal size="lg" onClose={close} dismissable={!busy} labelledBy="repair-review-title" panelClassName="flex max-h-[85vh] flex-col">
    <ModalHeader title={preview.fromMcp ? t('installed.review.ai') : t('installed.review.editor')}
      titleId="repair-review-title" onClose={close} closeDisabled={busy} />
    <ModalBody>
      <div className="space-y-4 text-sm text-text-secondary">
        <div className="break-words">
          <h3 className="font-semibold text-text-primary">{preview.name}</h3>
          <p className="text-xs">{preview.location}</p>
        </div>
        {changes.map(item => <div key={item.entry} className="space-y-1 rounded-lg bg-bg-tertiary p-3">
          <p className="break-all font-mono text-xs text-text-primary">{item.entry}</p>
          {item.fixes.map(fix => <p key={fix.kind}>
            {fix.kind === 'data' ? t('installed.repairs.data', { count: fix.changes })
              : fix.kind === 'localization' ? t('installed.repairs.localization', { count: fix.changes })
                : fix.kind === 'sounds' ? t('installed.repairs.sounds') : t('installed.repairs.skeleton')}
          </p>)}
          {item.winner !== undefined && <p className="text-state-warning">{item.winner
            ? t('installed.review.winner', { file: item.winner }) : t('installed.review.inactive')}</p>}
        </div>)}
        {sound && <div className="space-y-2">
          {sound.before && <><p>{t('installed.review.before')}</p><AudioPreviewPlayer src={sound.before} volume={volume} /></>}
          <p>{sound.gainDb === undefined ? t('installed.review.after') : t('installed.review.gain', { gain: sound.gainDb })}</p>
          <AudioPreviewPlayer src={sound.after} volume={volume} />
        </div>}
        <p>{t('installed.review.notice')}</p>
      </div>
    </ModalBody>
    <ModalFooter>
      <Button variant="secondary" disabled={busy} onClick={close}>{t('installed.review.decline')}</Button>
      <Button isLoading={busy} disabled={busy} onClick={() => void decide(true)}>{t('installed.review.approve')}</Button>
    </ModalFooter>
  </Modal>;
}
