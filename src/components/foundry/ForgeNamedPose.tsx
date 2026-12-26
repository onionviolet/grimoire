import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bone } from 'three';
import { mapPose, parseNamedPose, type NamedPose } from '../../lib/skowtNamedPose';
import { Textarea } from '../common/forms';
import { Button } from '../common/ui';

export function ForgeNamedPose({ bones, active, change }: {
  bones: Bone[]; active?: NamedPose; change: (value?: NamedPose) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const mapping = active && mapPose(active, bones);
  function preview() {
    const pose = parseNamedPose(text);
    if (!pose || !mapPose(pose, bones).size) { setError(true); return; }
    setError(false);
    change(pose);
  }
  return <details className="space-y-2">
    <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.namedPose.title')}</summary>
    <p>{t('foundry.skin.doctor.namedPose.hint')}</p>
    {active && mapping ? <>
      <p role="status">{t('foundry.skin.doctor.namedPose.matches', { matched: mapping.size,
        total: Object.keys(active.joints).length })}</p>
      {active.move && <p>{t('foundry.skin.doctor.sources.poseTime', { clip: active.move.name, time: active.move.time })}</p>}
      <ul className="max-h-32 overflow-y-auto break-all" tabIndex={0}>
        {Array.from(mapping, ([bone, name]) => <li key={name}>{name} → {bone.name}</li>)}
      </ul>
      {!!active.face && <p className="break-words">{Object.entries(active.face).map(([name, v]) => name + ' ' + v).join(', ')}</p>}
      <Button size="sm" variant="secondary" onClick={() => change()}>{t('foundry.skin.doctor.namedPose.reset')}</Button>
    </> : <>
      <Textarea inputSize="sm" rows={3} value={text} aria-label={t('foundry.skin.doctor.namedPose.title')}
        spellCheck={false} onChange={e => { setError(false); setText(e.target.value.slice(0, 65537)); }} />
      {error && <p role="alert">{t('foundry.skin.doctor.namedPose.invalid')}</p>}
      <Button size="sm" variant="secondary" disabled={!text.trim()} onClick={preview}>
        {t('foundry.skin.doctor.namedPose.apply')}
      </Button>
    </>}
  </details>;
}
