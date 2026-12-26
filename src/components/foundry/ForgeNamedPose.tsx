import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bone } from 'three';
import { motionTextLimit, parseNamedMotion } from '../../lib/forgeMotion';
import { mapPose, type NamedPose } from '../../lib/skowtNamedPose';
import { Textarea } from '../common/forms';
import { Button } from '../common/ui';

export function ForgeNamedPose({ bones, active, change }: {
  bones: Bone[]; active?: NamedPose[]; change: (value?: NamedPose[]) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const mapping = active && mapPose(active[0], bones);
  function preview() {
    const pose = parseNamedMotion(text);
    if (!pose || !mapPose(pose[0], bones).size) { setError(true); return; }
    setError(false);
    change(pose);
  }
  return <details open={active ? true : undefined} className="space-y-2">
    <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.namedPose.title')}</summary>
    <p>{t('foundry.skin.doctor.namedPose.hint')}</p>
    {active && mapping ? <>
      <p role="status">{t('foundry.skin.doctor.namedPose.matches', { matched: mapping.size,
        total: Object.keys(active[0].joints).length })}</p>
      {active[0].move && <p className="break-words">{active.length > 1
        ? t('foundry.skin.doctor.namedPose.frames', { clip: active[0].move.name, total: active.length })
        : t('foundry.skin.doctor.sources.poseTime', { clip: active[0].move.name, time: active[0].move.time })}</p>}
      <ul className="max-h-32 overflow-y-auto break-all" tabIndex={0}>
        {Array.from(mapping, ([bone, name]) => <li key={name}>{name} → {bone.name}</li>)}
      </ul>
      {active.length === 1 && !!active[0].face && <p className="break-words">{Object.entries(active[0].face).map(([name, v]) => name + ' ' + v).join(', ')}</p>}
      <Button size="sm" variant="secondary" onClick={() => change()}>{t('foundry.skin.doctor.namedPose.reset')}</Button>
    </> : <>
      <Textarea inputSize="sm" rows={3} value={text} aria-label={t('foundry.skin.doctor.namedPose.title')}
        spellCheck={false} onChange={e => { setError(false); setText(e.target.value.slice(0, motionTextLimit + 1)); }} />
      {error && <p role="alert">{t('foundry.skin.doctor.namedPose.invalid')}</p>}
      <Button size="sm" variant="secondary" disabled={!text.trim()} onClick={preview}>
        {t('foundry.skin.doctor.namedPose.apply')}
      </Button>
    </>}
  </details>;
}
