import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AudioPreviewPlayer from '../AudioPreviewPlayer';
import { Modal, ModalBody, ModalFooter } from '../common/Modal';
import { Button, ModalHeader } from '../common/ui';
import { Select } from '../common/forms';
import { useAppStore } from '../../stores/appStore';

type Variant = { id: string; fileName: string; variantLabel?: string; enabled: boolean };

export function InstalledAudio({ name, variants, onClose }: {
  name: string; variants: readonly Variant[]; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, select] = useState(() => variants.find(mod => mod.enabled)?.id ?? variants[0]?.id);
  const mod = variants.find(item => item.id === selected) ?? variants[0];
  return <Modal size="lg" labelledBy="local-sound-title" onClose={onClose} panelClassName="flex max-h-[85vh] flex-col">
    <ModalHeader title={t('installed.audio.title')} titleId="local-sound-title" onClose={onClose} />
    <ModalBody>
      <div className="space-y-3 text-sm">
        <p className="break-words font-semibold text-text-primary">{name}</p>
        <Select className="w-full" aria-label={t('installed.audio.variant')} value={mod.id}
          onChange={event => select(event.currentTarget.value)}>
          {variants.map(item => <option key={item.id} value={item.id}>
            {[item.variantLabel, item.fileName].filter(Boolean).join(' · ')}
          </option>)}
        </Select>
        <SoundPicker key={mod.id} modId={mod.id} onReview={onClose} />
      </div>
    </ModalBody>
    <ModalFooter><Button variant="secondary" onClick={onClose}>{t('common.actions.close')}</Button></ModalFooter>
  </Modal>;
}

function SoundPicker({ modId, onReview }: { modId: string; onReview: () => void }) {
  const { t } = useTranslation();
  const volume = useAppStore(state => state.soundVolume);
  const [entries, setEntries] = useState<string[]>();
  const [entry, setEntry] = useState('');
  const [audio, setAudio] = useState<string | null>();
  const [error, setError] = useState(false);
  const [file, setFile] = useState<File>();
  const [local, setLocal] = useState<string | null>();
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    window.electronAPI.foundry.installedSounds(modId).then(paths => {
      if (active) { setEntries(paths); setEntry(paths[0] ?? ''); }
    }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [modId]);
  useEffect(() => {
    if (!entry) return;
    let active = true;
    window.electronAPI.foundry.auditionSourceClip(modId, entry).catch(() => null).then(url => {
      if (active) setAudio(url);
    });
    return () => { active = false; };
  }, [modId, entry]);
  useEffect(() => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setLocal(String(reader.result));
    reader.onerror = () => setLocal(null);
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);

  return <>
    <p className="text-xs text-text-secondary">{t('installed.audio.source')}</p>
    {entries?.length === 0 && <p>{t('installed.audio.empty')}</p>}
    {entry && <Select className="w-full" aria-label={t('installed.audio.clip')} value={entry}
      onChange={event => { setAudio(undefined); setEntry(event.currentTarget.value); setError(false); }}>
      {entries?.map(path => <option key={path} value={path}>{path}</option>)}
    </Select>}
    {!error && (!entries || (entry && audio === undefined)) && <p role="status">{t('installed.audio.loading')}</p>}
    {audio && <>
      <AudioPreviewPlayer key={entry} src={audio} volume={volume} />
      <Button variant="secondary" onClick={() => void window.electronAPI.foundry.exportInstalledSound(modId, entry)
        .catch(() => setError(true))}>{t('installed.audio.export')}</Button>
    </>}
    {(error || audio === null) && <p role="alert" className="text-state-warning">{t('installed.audio.unavailable')}</p>}
    <div className="space-y-2 border-t border-border pt-3">
      <input hidden type="file" ref={input} accept="audio/*" onChange={event => {
        const next = event.target.files?.[0];
        event.target.value = '';
        if (!next) return;
        setImportFailed(false);
        const valid = next.size <= 32 * 1024 * 1024 && next.type.startsWith('audio/');
        setFile(valid ? next : undefined);
        setLocal(valid ? undefined : null);
      }} />
      <Button variant="secondary" onClick={() => input.current?.click()}>{t('installed.audio.open')}</Button>
      {file && <p className="break-all text-xs text-text-secondary">{file.name}</p>}
      {local && <AudioPreviewPlayer key={local.slice(-64)} src={local} volume={volume} />}
      {local && file && entry && /\.mp3$/i.test(file.name) && <Button variant="secondary" isLoading={importing}
        disabled={importing} onClick={async () => {
          setImportFailed(false);
          setImporting(true);
          try {
            const opened = await window.electronAPI.repairReview.importSound(modId, entry, new Uint8Array(await file.arrayBuffer()));
            if (opened) onReview();
            else setImportFailed(true);
          } catch { setImportFailed(true); }
          finally { setImporting(false); }
        }}>{t('installed.audio.import')}</Button>}
      {importFailed && <p role="alert" className="text-state-warning">{t('installed.audio.importFailed')}</p>}
      {local === null && <p role="alert" className="text-state-warning">{t('installed.audio.invalid')}</p>}
    </div>
  </>;
}
