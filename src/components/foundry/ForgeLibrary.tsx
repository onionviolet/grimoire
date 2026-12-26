import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../common/forms';
import { Button, Toggle } from '../common/ui';
import type { ForgeRequest, ForgeResult, Gear } from '../../types/skinDoctor';
import type { ForgeSkin } from './ForgeTools';

export default function ForgeLibrary({hero,file,skins,perform,result,dirty}:{
  hero:string;file:string;skins:ForgeSkin[];perform:(args:ForgeRequest)=>Promise<void>;result?:ForgeResult;dirty:boolean;
}) {
  const {t}=useTranslation();
  const [source,select]=useState(skins[0]?.id);
  const [pieces,choose]=useState<Gear[]>(['belt']);
  const [color,tint]=useState('#75dfff');
  const [transfer,enable]=useState(true);
  const [strength,set]=useState(22);
  const [material,scope]=useState('');
  const [family,target]=useState<'cloth'|'hair'|'trim'>('cloth');
  return <>
    {result?.port && <output className="block text-text-primary">{t('foundry.skin.doctor.prepared',result.port)}</output>}
    {!file && !!skins.length && <label className="block">{t('foundry.skin.doctor.fromSkin')}
      <Select inputSize="sm" value={source} onChange={e=>select(e.target.value)}>
        {skins.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
    </label>}
    {(file || source) && <details open={!file} className="space-y-2">
      <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.prepareGear')}</summary>
      <p>{t('foundry.skin.doctor.gearHint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {(['belt','pendant','earrings','halo'] as const).map(p=><Button key={p} size="sm"
          aria-pressed={pieces.includes(p)} variant={pieces.includes(p)?'primary':'secondary'}
          onClick={()=>choose(pieces.includes(p)?pieces.filter(k=>k!==p):[...pieces,p])}>{t(`foundry.skin.doctor.gear.${p}`)}</Button>)}
        <input type="color" value={color} aria-label={t('foundry.skin.doctor.tint')} onChange={e=>tint(e.target.value)}/>
      </div>
      <Toggle label={t('foundry.skin.doctor.moveWeights')} checked={transfer} onChange={enable}/>
      {transfer && <>
        <label className="flex items-center gap-2">{t('foundry.skin.doctor.weightCap')}
          <input className="min-w-0 flex-1" type="range" min="2" max="35" value={strength} onChange={e=>set(+e.target.value)}/>{strength}%
        </label>
        <input className="w-full rounded border border-border bg-surface p-2" maxLength={120} value={material}
          placeholder={t('foundry.skin.doctor.detectSurface')} aria-label={t('foundry.skin.doctor.material')} onChange={e=>scope(e.target.value)}/>
        {material.trim() && <Select inputSize="sm" aria-label={t('foundry.skin.doctor.moveWeights')} value={family}
          onChange={e=>target(e.target.value as typeof family)}>
          {(['cloth','hair','trim'] as const).map(k=><option value={k} key={k}>{t(`foundry.skin.doctor.gear.${k}`)}</option>)}
        </Select>}
      </>}
      <Button size="sm" variant="secondary" disabled={dirty} onClick={()=>void perform({action:'port',hero,...(file?{file}:{modId:source}),
        port:{pieces,color,transfer,strength:strength/100,regions:transfer && material.trim()?[{material:material.trim(),family}]:[]}})}>
        {t('foundry.skin.doctor.prepareCopy')}
      </Button>
    </details>}
  </>;
}
