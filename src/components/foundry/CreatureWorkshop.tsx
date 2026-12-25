import { lazy, Suspense, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../common/forms';
import { Button } from '../common/ui';
import type { CreatureRequest, CreatureSlots, CreatureSource, ForgeResult } from '../../types/skinDoctor';

const Preview = lazy(()=>import('./ForgePreview'));
const blank:CreatureSlots = {body:'',pet:'',portrait:'',effects:'',sound:''};
type Slot = keyof CreatureSlots;
type Props = Pick<CreatureRequest,'hero'>;
type Gravity = NonNullable<CreatureRequest['gravity']>;
type SetItem = {gravity?:Gravity;name:string;slots:CreatureSlots;repair:boolean};
const keys = Object.keys(blank) as Slot[];
const pick = <T,>(items:T[]) => items[Math.floor(Math.random()*items.length)];

export function CreatureWorkshop({hero}:Props) {
  const {t} = useTranslation();
  const [open,toggle] = useState(false);
  return <details className="space-y-3 text-xs text-text-secondary" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-medium text-text-primary">{t('foundry.skin.doctor.workshop')} · {t(`foundry.skin.doctor.animal.${hero}`)}</summary>
    {open && <Editor hero={hero}/>}
  </details>;
}

function Editor({hero}:Props) {
  const {t} = useTranslation();
  const storage = 'forge-sets-v1-'+hero;
  const [sets,save] = useState<SetItem[]>(()=>{
    try {
      const items = JSON.parse(localStorage.getItem(storage) || '[]');
      return Array.isArray(items) ? items.filter(item=>typeof item?.name==='string' && typeof item.repair==='boolean'
        && keys.every(k=>typeof item.slots?.[k]==='string')) : [];
    } catch { return []; }
  });
  const [name,rename] = useState('');
  const [slots,set] = useState(blank);
  const [locks,lock] = useState<Slot[]>([]);
  const [repair,fix] = useState(false);
  const [catalog,list] = useState<CreatureSource[]>();
  const [target,view] = useState<'pet'|'body'>('pet');
  const [loaded,show] = useState<{key:string;result:ForgeResult}>();
  const [message,say] = useState('');
  const [busy,wait] = useState(false);
  const fail = t('foundry.skin.doctor.failedSet');
  useEffect(()=>{
    let active = true;
    window.electronAPI.forge({action:'creature',hero,mode:'list',target:'pet',slots:blank,repair:false})
      .then(r=>{if(active) list(r.catalog??[]);}).catch(()=>{if(active) say(fail);});
    return ()=>{active=false;};
  },[hero,fail]);
  const [gravity,tune] = useState<Gravity>('normal');
  const [audit,report] = useState<ForgeResult['outfit']>();
  const bodyGravity=target==='body' ? gravity : 'normal';
  useEffect(()=>{
    if (!catalog || !Object.values(slots).some(Boolean)) return;
    let live=true;
    const timer=setTimeout(()=>{
      window.electronAPI.forge({action:'creature',hero,mode:'check',slots,repair:false,target:'body'})
        .then(r=>{if(live) report(r.outfit);}).catch(()=>{if(live) say(fail);});
    },180);
    return ()=>{live=false;clearTimeout(timer);};
  },[slots,catalog,hero,fail]);
  const id = slots[target];
  const modelKey=JSON.stringify([target,id,bodyGravity,target==='pet' && repair]);
  const model=loaded?.key===modelKey ? loaded.result : undefined;
  const patch = target==='pet' && repair;
  useEffect(()=>{
    if (!catalog) return;
    let active = true;
    window.electronAPI.forge({action:'creature',hero,mode:'preview',slots:{...blank,[target]:id},target,repair:patch,gravity:bodyGravity})
      .then(r=>{if(active) show({key:modelKey,result:r});}).catch(()=>{if(active) say(fail);});
    return ()=>{active=false;};
  },[hero,target,id,catalog,patch,bodyGravity,modelKey,fail]);

  const choices = (key:Slot)=>[
    ...(key==='pet'||key==='body' ? [{id:'@stock',name:t('foundry.skin.doctor.forceStock')}] : []),
    ...(catalog?.filter(s=>s.slots.includes(key))??[]),
  ];
  function apply(next:CreatureSlots,restore=false) {
    if (keys.some(k=>next[k] && !choices(k).some(c=>c.id===next[k]))) return say(t('foundry.skin.doctor.missing'));
    if (next.body!==slots.body) tune('normal');
    report(undefined);
    set(next);
    fix(!!next.pet && next.pet!=='@stock' && restore);
    say('');
  }
  function roll(match:boolean) {
    const next = {...slots};
    for (const k of keys) if (!locks.includes(k)) {
      const ids=choices(k).map(s=>s.id);
      next[k]=match ? (ids.includes(slots.body) ? slots.body : '') : pick(['',...ids]);
    }
    apply(next,next.pet===slots.pet && repair);
  }
  function store(items:SetItem[]) {
    try { localStorage.setItem(storage,JSON.stringify(items));save(items);say(t('foundry.skin.doctor.savedSet')); }
    catch { say(fail); }
  }
  function select(item:SetItem) {
    rename(item.name);
    const next = {...item.slots};
    for (const k of locks) next[k]=slots[k];
    apply(next,locks.includes('pet') ? repair : item.repair);
    if (!locks.includes('body')) tune(item.gravity??'normal');
  }
  async function output(library=false) {
    wait(true);
    say('');
    try {
      const r = await window.electronAPI.forge({action:'creature',hero,slots,repair,target,gravity,name:name.trim(),mode:library?'library':'export'});
      if (r.saved) {
        if (library) {
          const {useAppStore}=await import('../../stores/appStore');
          await useAppStore.getState().loadMods({silent:true,force:true});
        }
        say(t(library?'foundry.skin.doctor.added':'foundry.skin.doctor.setExported'));
      }
    } catch {say(fail);} finally {wait(false);}
  }
  return <fieldset className="min-w-0 space-y-3" disabled={busy}>
    <p>{t('foundry.skin.doctor.exportHint')}</p>
    {catalog && <>
      {keys.map(k=><div key={k} className="flex items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-text-primary"><span>{t(`foundry.skin.doctor.${k}`)}</span>
          <Select inputSize="sm" className="w-full" value={slots[k]} disabled={!choices(k).length}
            onChange={e=>apply({...slots,[k]:e.target.value},k!=='pet' && repair)}>
            <option value="">{t(k==='body'||k==='pet'?'foundry.skin.doctor.basePet':'foundry.skin.doctor.keep')}</option>
            {choices(k).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label className="flex items-center gap-1 py-2">
          <input type="checkbox" aria-label={t('foundry.skin.doctor.locked')+' '+t(`foundry.skin.doctor.${k}`)}
            checked={locks.includes(k)} onChange={e=>lock(e.target.checked?[...locks,k]:locks.filter(x=>x!==k))}/>
          {t('foundry.skin.doctor.locked')}
        </label>
      </div>)}
      {hero==='Rem' && slots.pet && slots.pet!=='@stock' && <label className="flex items-center gap-2">
        <input type="checkbox" checked={repair} onChange={e=>fix(e.target.checked)}/>{t('foundry.skin.doctor.repair')}
      </label>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={!slots.body} onClick={()=>roll(true)}>{t('foundry.skin.doctor.matchSet')}</Button>
        <Button size="sm" variant="secondary" onClick={()=>roll(false)}>{t('foundry.skin.doctor.shuffle')}</Button>
      </div>
      <div className="flex gap-2">
        <input className="min-w-0 flex-1 rounded border border-border bg-surface px-2 text-text-primary" maxLength={48}
          value={name} onChange={e=>rename(e.target.value)} aria-label={t('foundry.skin.doctor.setName')} placeholder={t('foundry.skin.doctor.setName')}/>
        <Button size="sm" disabled={!name.trim()} onClick={()=>store([...sets.filter(s=>s.name!==name.trim()),{name:name.trim(),slots,repair,gravity}])}>{t('foundry.skin.doctor.saveSet')}</Button>
      </div>
      {sets.length>0 && <div className="flex flex-wrap gap-2">
        {sets.map(s=><Button key={s.name} size="sm" variant="secondary" className="max-w-full truncate" onClick={()=>select(s)}>{s.name}</Button>)}
        {sets.some(s=>s.name===name.trim()) && <Button size="sm" variant="secondary"
          onClick={()=>{store(sets.filter(s=>s.name!==name.trim()));rename('');}}>
          {t('foundry.skin.doctor.removeSet',{name:name.trim()})}
        </Button>}
        <Button size="sm" variant="secondary" onClick={()=>select(pick(sets))}>{t('foundry.skin.doctor.roll')}</Button>
      </div>}
      {slots.body && <label className="block space-y-1">{t('foundry.skin.doctor.gravity')}
        <Select inputSize="sm" value={gravity} onChange={e=>{tune(e.target.value as Gravity);view('body');}}>
          {(['normal','light','heavy'] as const).map(g=><option key={g} value={g}>{t(`foundry.skin.doctor.${g}`)}</option>)}
        </Select>
        <span className="block">{t('foundry.skin.doctor.rigHint')}</span>
      </label>}
      {audit && <div className="space-y-1 break-words">
        <strong className="text-text-primary">{t('foundry.skin.doctor.score',audit)}</strong>
        <p>{t('foundry.skin.doctor.sourceHint')}</p>
        {audit.disabled.length>0 && <p>{t('foundry.skin.doctor.disabledSource')} · {audit.disabled.join(', ')}</p>}
        {audit.masked.length>0 && <p>{t('foundry.skin.doctor.masked')} · {audit.masked.join(', ')}</p>}
        {audit.conflicts.length>0 && <p className="break-all">{t('foundry.skin.doctor.different')} · {audit.conflicts.join(', ')}</p>}
        {audit.unchecked && <p>{t('foundry.skin.doctor.unchecked')}</p>}
      </div>}
      <p>{t('foundry.skin.doctor.poolHint')}</p>
      <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={!slots.body || !slots.pet || !name.trim() || !audit || audit.unchecked || !!audit.disabled.length || !!audit.conflicts.length}
        onClick={()=>void output(true)}>{t('foundry.skin.doctor.library')}</Button>
      <Button size="sm" disabled={!Object.values(slots).some(Boolean)} onClick={()=>void output()}>{t('foundry.skin.doctor.exportSet')}</Button>
      </div>
      <div className="flex gap-2 border-t border-border pt-3">
        {(['pet','body'] as const).map(k=><Button key={k} size="sm" aria-pressed={target===k}
          variant={target===k?'primary':'secondary'} onClick={()=>view(k)}>{t(`foundry.skin.doctor.${k}`)}</Button>)}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {model?.tuned && <p>{t('foundry.skin.doctor.tuned',{count:model.tuned})}</p>}
    {model?.weightedEars && <p>{t('foundry.skin.doctor.weighted',{count:model.weightedEars})}</p>}
    {model?.bytes ? <Suspense><Preview creature={target==='pet'} key={target+id+patch} supplied={model.bytes} file={hero+' '+target}
      hero={hero} match={false} perform={async()=>{}}/></Suspense> : !message && <p role="status">{t('foundry.skin.doctor.working')}</p>}
  </fieldset>;
}
