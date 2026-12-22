import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, ModalHeader } from '../common/ui';
import { Modal } from '../common/Modal';
import { acknowledgeLaunchPreflight, disableMod } from '../../lib/api';
import { useLaunchPreflightStore } from '../../stores/launchPreflightStore';
import { useCrashAdvisoryStore } from '../../stores/crashAdvisoryStore';
import { useAppStore } from '../../stores/appStore';
import { showToast } from '../../stores/toastStore';

const PATHS_SHOWN = 3;

/** Mounted once. Opens when a modded launch asks for review, or read-only from the game update notice. */
export function LaunchPreflightHost() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const review = useLaunchPreflightStore(state => state.review);
  const close = useLaunchPreflightStore(state => state.close);
  const launching = useLaunchPreflightStore(state => state.settle !== null);
  const [busy, setBusy] = useState<'disable' | 'launch' | null>(null);
  const crashes = review?.crashSuspects ?? [];
  const risks = review?.patchRisks ?? [];
  const broken = review?.brokenDependencies ?? [];
  // An unverified check cannot be acknowledged: only cancel or isolation remain.
  const unverified = (review?.unverified.length ?? 0) > 0;
  // A mod that already crashed this build from the copy the game loads is a confirmed culprit, like a confirmed missing file.
  const confirmedCrashes = crashes.filter(item => item.confirmed);
  // Confirmed or unknown findings cannot be acknowledged. Disabling the named mods stays available when every finding names one.
  const blocked = unverified || broken.length > 0 || confirmedCrashes.length > 0;
  const canDisable = !(review?.unverified ?? []).some(item => !item.modId);
  const unreadable = (review?.unverified ?? []).filter(item => item.reason === 'dependencies-unreadable');
  const incomplete = (review?.unverified ?? []).filter(item => item.reason === 'data-check-incomplete');
  const reader = (review?.unverified ?? []).find(item => item.reason === 'reader-unavailable');
  const steam = (review?.unverified ?? []).find(item => item.reason === 'steam-install-pending');
  const modIds = [...new Set([...crashes.map(item => item.modId), ...risks.map(item => item.modId), ...broken.map(item => item.modId),
    ...[...unreadable, ...incomplete].flatMap(item => item.modId ? [item.modId] : [])])];

  const finish = (launch: boolean) => {
    setBusy(null);
    close(launch);
  };

  const disableAndLaunch = async () => {
    setBusy('disable');
    try {
      for (const id of modIds) await disableMod(id);
      void useAppStore.getState().loadMods();
      finish(true);
    } catch (err) {
      showToast(t('launchPreflight.disableFailed', { error: String(err).replace(/^Error:\s*/, '') }), { tone: 'error' });
      void useAppStore.getState().loadMods();
      finish(false);
    }
  };

  const launchAnyway = async () => {
    setBusy('launch');
    try {
      await acknowledgeLaunchPreflight({ crashSuspectIds: crashes.map(item => item.id), patchRiskKeys: risks.map(item => item.key) });
      void useCrashAdvisoryStore.getState().refresh();
      finish(true);
    } catch (err) {
      showToast(String(err).replace(/^Error:\s*/, ''), { tone: 'error' });
      finish(false);
    }
  };

  return <Modal open={!!review} onClose={() => { if (!busy) finish(false); }} size="md" labelledBy="launch-preflight-title">
    <ModalHeader titleId="launch-preflight-title"
      title={unverified ? t('launchPreflight.unverifiedTitle') : broken.length ? t('launchPreflight.brokenTitle') : crashes.length ? t('launchPreflight.crashTitle') : t('launchPreflight.patchTitle')}
      onClose={() => { if (!busy) finish(false); }} />
    {review && <div className="space-y-4 p-4">
      {steam && <p className="text-sm text-text-primary">{t(`launchPreflight.steamPending_${steam.detail === 'update' ? 'update' : steam.detail === 'busy' ? 'busy' : 'damaged'}`)}</p>}
      {(review?.unverified ?? []).some(item => item.reason === 'build-unreadable') && <p className="text-sm text-text-primary">{t('launchPreflight.unverifiedExplanation')}</p>}
      {review.unverified?.some(item => item.reason === 'hud-incomplete') && <p className="text-sm text-text-primary">{t('launchPreflight.hudIncomplete')}</p>}
      {review.unverified?.some(item => item.reason === 'panels-incomplete') && <p className="text-sm text-text-primary">{t('launchPreflight.panelsIncomplete')}</p>}
      {reader && <section className="space-y-1">
        <p className="text-sm text-text-primary">{t('launchPreflight.readerUnavailableExplanation')}</p>
        {reader.detail && <span className="block break-all font-mono text-2xs text-text-secondary">{reader.detail}</span>}
      </section>}
      {incomplete.length > 0 && <section className="space-y-2">
        <p className="text-sm text-text-primary">{t('launchPreflight.dataIncompleteExplanation', { count: incomplete.length })}</p>
        <ul className="space-y-1">{incomplete.map(item => <li key={item.modId} className="font-mod-title break-words text-sm text-text-primary">{item.modName}</li>)}</ul>
      </section>}
      {unreadable.length > 0 && <section className="space-y-2">
        <p className="text-sm text-text-primary">{t('launchPreflight.unreadableExplanation', { count: unreadable.length })}</p>
        <ul className="space-y-1">{unreadable.map(item => <li key={item.modId} className="font-mod-title break-words text-sm text-text-primary">{item.modName}</li>)}</ul>
      </section>}
      {broken.length > 0 && <section className="space-y-2">
        <p className="text-sm text-text-primary">{t('launchPreflight.brokenExplanation', { count: new Set(broken.map(item => item.modId)).size })}</p>
        <ul className="max-h-56 space-y-2 overflow-y-auto">
          {broken.map(item => <li key={`${item.modId}:${item.entry}:${item.missing}`} className="text-sm text-text-primary">
            <span className="font-mod-title break-words">{item.modName}</span>
            <span className="block break-all font-mono text-2xs text-text-secondary">{item.unknownPanelType
              ? t('launchPreflight.brokenPanelTypeDetail', { entry: item.entry, type: item.missing, line: item.unknownPanelType.line })
              : item.doubleLoadLayout
                ? t('launchPreflight.brokenDoubleLoadDetail', { entry: item.entry, missing: item.missing, layout: item.doubleLoadLayout })
                : t('launchPreflight.brokenDetail', { entry: item.entry, missing: item.missing })}</span>
            {item.doubleLoadLayout && <span className="block text-xs text-text-secondary">{t('launchPreflight.brokenDoubleLoadReason')}</span>}
            {item.unknownPanelType && <span className="block text-xs text-text-secondary">{t('launchPreflight.brokenPanelTypeReason')}</span>}
            {item.disabledSupplier && <span className="block text-xs text-text-secondary">{t('launchPreflight.brokenSupplier', { name: item.disabledSupplier })}</span>}
            {item.outranks?.length ? <span className="block text-xs text-text-secondary">{t('launchPreflight.brokenOutranks', { names: item.outranks.join(', ') })}</span> : null}
          </li>)}
        </ul>
      </section>}
      {crashes.length > 0 && <section className="space-y-2">
        <p className="text-sm text-text-primary">{t('launchPreflight.crashExplanation', { count: crashes.length })}</p>
        {confirmedCrashes.length > 0 && <p className="text-sm text-text-primary">{t('launchPreflight.crashConfirmedExplanation', { count: confirmedCrashes.length })}</p>}
        <ul className="space-y-1">
          {crashes.map(item => <li key={item.id} className="text-sm text-text-primary">
            <span className="font-mod-title break-words">{item.modName}</span>
            <span className="block break-all font-mono text-2xs text-text-secondary">{item.entry}</span>
          </li>)}
        </ul>
      </section>}
      {risks.length > 0 && <section className="space-y-2">
        <p className="text-sm text-text-primary">{t('launchPreflight.patchExplanation', { count: risks.length })}</p>
        <ul className="max-h-56 space-y-2 overflow-y-auto">
          {risks.map(item => {
            const models = item.modelPaths ?? [];
            const paths = [...item.panoramaPaths, ...item.vdataPaths, ...item.missingPaths, ...models];
            return <li key={item.key} className="text-sm text-text-primary">
              <span className="font-mod-title break-words">{item.modName}</span>
              {item.panoramaPaths.length > 0 && <span className="block text-xs text-text-secondary">{t('launchPreflight.panoramaReason')}</span>}
              {item.vdataPaths.length > 0 && <span className="block text-xs text-text-secondary">{t('launchPreflight.vdataReason')}</span>}
              {item.missingPaths.length > 0 && <span className="block text-xs text-text-secondary">{t('launchPreflight.missingReason')}</span>}
              {models.length > 0 && <span className="block text-xs text-text-secondary">{t('launchPreflight.modelReason')}</span>}
              {paths.slice(0, PATHS_SHOWN).map(path => <span key={path} className="block break-all font-mono text-2xs text-text-secondary">{path}</span>)}
              {paths.length > PATHS_SHOWN && <span className="block text-2xs text-text-tertiary">{t('launchPreflight.morePaths', { count: paths.length - PATHS_SHOWN })}</span>}
            </li>;
          })}
        </ul>
      </section>}
      {launching && !blocked && <p className="text-xs text-text-secondary">{t('launchPreflight.verifyNote')}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={!!busy} onClick={() => finish(false)}>{t('common.actions.cancel')}</Button>
        <Button variant="secondary" disabled={!!busy} onClick={() => {
          finish(false);
          navigate('/recovery?focus=isolation');
        }}>{t('recovery.tools.isolationTitle')}</Button>
        {launching && !blocked && <Button variant="secondary" disabled={!!busy} isLoading={busy === 'launch'} onClick={() => void launchAnyway()}>
          {t('launchPreflight.launchAnyway')}
        </Button>}
        {canDisable && modIds.length > 0 && <Button variant="primary" disabled={!!busy} isLoading={busy === 'disable'} onClick={() => void disableAndLaunch()}>
          {t(launching ? 'launchPreflight.disableAndLaunch' : 'launchPreflight.disableOnly', { count: modIds.length })}
        </Button>}
      </div>
    </div>}
  </Modal>;
}
