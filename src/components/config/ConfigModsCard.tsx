import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { Button, Card, IconButton, ModalHeader } from '../common/ui';
import { Modal } from '../common/Modal';
import { useConfirm } from '../common/confirmContext';
import { showToast } from '../../stores/toastStore';
import type { ConfigMod, ConfigModFile, ConfigModsResult } from '../../types/configMods';

/** Downloaded .cfg mods. Turning one on always goes through its full contents. */
export default function ConfigModsCard({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [mods, setMods] = useState<ConfigMod[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{ mod: ConfigMod; files: ConfigModFile[] } | null>(null);

  const refresh = useCallback(() => {
    window.electronAPI.listConfigMods().then(setMods, failure => setError(String(failure)));
  }, []);
  useEffect(() => {
    refresh();
    return window.electronAPI.onConfigModInstalled(refresh);
  }, [refresh]);

  const run = async (action: () => Promise<ConfigModsResult>) => {
    setBusy(true); setError(null);
    try {
      const result = await action();
      setMods(result.mods);
      if (result.kept.length) showToast(t('configMods.kept', { files: result.kept.join(', ') }));
      onChanged();
    } catch (failure) {
      setError(String(failure));
      refresh();
    } finally { setBusy(false); }
  };
  const openReview = async (mod: ConfigMod) => {
    setError(null);
    try { setReview({ mod, files: await window.electronAPI.readConfigMod(mod.id) }); } catch (failure) { setError(String(failure)); }
  };
  const remove = async (mod: ConfigMod) => {
    if (!await confirm({ title: t('configMods.delete'), message: t('configMods.deleteMessage', { name: mod.name }), confirmLabel: t('configMods.delete') })) return;
    await run(() => window.electronAPI.deleteConfigMod(mod.id));
  };

  if (!mods.length && !error) return null;
  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="text-base font-medium">{t('configMods.title')}</h2>
        <p className="text-sm text-text-secondary">{t('configMods.description')}</p>
      </div>
      {error && <p role="alert" className="text-sm text-state-danger">{error}</p>}
      <ul className="divide-y divide-border">
        {mods.map(mod => (
          <li key={mod.id} className="flex flex-wrap items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium" title={mod.name}>{mod.name}</div>
              <div className="truncate text-xs text-text-secondary">
                {mod.active ? t('configMods.on') : t('configMods.off')}: {mod.files.join(', ')}
              </div>
              {mod.skipped.length > 0 && <div className="text-xs text-text-tertiary">{t('configMods.skipped', { files: mod.skipped.join(', ') })}</div>}
            </div>
            {mod.active
              ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => window.electronAPI.setConfigModActive(mod.id, false))}>{t('configMods.turnOff')}</Button>
              : <Button size="sm" variant="secondary" disabled={busy} onClick={() => void openReview(mod)}>{t('configMods.review')}</Button>}
            <IconButton size="sm" icon={Trash2} label={t('configMods.delete')} disabled={busy} onClick={() => void remove(mod)} />
          </li>
        ))}
      </ul>
      {review && (
        <Modal onClose={() => setReview(null)} size="lg" labelledBy="config-mod-review">
          <ModalHeader titleId="config-mod-review" title={review.mod.name} onClose={() => setReview(null)} />
          <div className="max-h-[60vh] space-y-4 overflow-y-auto p-5">
            <p className="text-sm text-text-secondary">{t('configMods.reviewHelp')}</p>
            {review.files.map(file => (
              <div key={file.name}>
                <h3 className="text-sm font-medium">{file.name}</h3>
                <p className="mb-1 text-xs text-text-secondary">
                  {file.name === 'autoexec.cfg' ? t('configMods.merges') : file.replaces ? t('configMods.replaces') : t('configMods.adds')}
                </p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-sm bg-bg-sunken p-3 font-mono text-xs">{file.content}</pre>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-border p-4">
            <Button variant="ghost" onClick={() => setReview(null)}>{t('common.actions.cancel')}</Button>
            <Button onClick={() => { const { id } = review.mod; setReview(null); void run(() => window.electronAPI.setConfigModActive(id, true)); }}>{t('configMods.turnOn')}</Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
