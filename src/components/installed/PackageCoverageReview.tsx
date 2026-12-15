import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PackageCoverage } from '../../types/electron';
import { Modal, ModalBody } from '../common/Modal';
import { Button, ModalHeader } from '../common/ui';

export default function PackageCoverageReview() {
  const { t } = useTranslation();
  const id = useId();
  const [rows, setRows] = useState<PackageCoverage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [onlyMasked, setOnlyMasked] = useState(false);
  const close = () => setRows(null);
  const inspect = async () => {
    setBusy(true);
    setFailed(false);
    setOnlyMasked(false);
    try { setRows(await window.electronAPI.reviewPackageCoverage()); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const masked = rows?.filter(row => !row.incomplete && row.files > 0 && !row.winning) ?? [];
  return <>
    <Button size="sm" variant="secondary" isLoading={busy} disabled={busy} onClick={inspect}>{t('player.coverage')}</Button>
    {failed && <p role="alert" className="text-sm text-state-danger">{t('player.scanFailed')}</p>}
    {rows && <Modal labelledBy={id} size="lg" onClose={close}>
      <ModalHeader titleId={id} title={t('player.coverage')} onClose={close} />
      <ModalBody>
        <p className="mb-3 text-sm text-text-secondary">{t('player.coverageHint')}</p>
        <Button size="sm" variant="secondary" disabled={!masked.length} aria-pressed={onlyMasked}
          onClick={() => setOnlyMasked(!onlyMasked)}>{onlyMasked ? t('player.all') : t('player.fullyMasked', { count: masked.length })}</Button>
        <ol className="mt-3 divide-y divide-border">
          {(onlyMasked ? masked : rows).map(row => <li key={row.path} className="space-y-1 py-3 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="break-all font-medium">{row.name}</span>
              <span className={row.winning && !row.incomplete ? 'text-text-primary' : 'text-state-warning'}>
                {row.incomplete ? t('player.unknown') : t('player.winning', { winning: row.winning, files: row.files })}
              </span>
            </div>
            <p className="break-all text-xs text-text-secondary">{row.path}</p>
            {!!row.overriddenBy.length && <p className="break-words text-xs text-text-secondary">
              {t('player.earlier', { names: row.overriddenBy.join(', ') })}
            </p>}
          </li>)}
        </ol>
      </ModalBody>
    </Modal>}
  </>;
}
