import { lazy, Suspense, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../common/forms';
import { Button } from '../common/ui';
import type { CreatureRequest, CreatureSlots, CreatureSource, ForgeResult } from '../../types/skinDoctor';

const Preview = lazy(()=>import('./ForgePreview'));
const blank:CreatureSlots = {body:'',pet:'',portrait:'',effects:'',sound:''};
type Slot = keyof CreatureSlots;
type Props = Pick<CreatureRequest,'hero'>;
type SetItem = {name:string;slots:CreatureSlots;repair:boolean};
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
  const [model,show] = useState<ForgeResult>();
  const [message,say] = useState('');
  const [busy,wait] = useState(false);
  const fail = t('foundry.skin.doctor.failedSet');
  useEffect(()=>{
    let active = true;
    window.electronAPI.forge({action:'creature',hero,mode:'list',target:'pet',slots:blank,repair:false})
      .then(r=>{if(active) list(r.catalog??[]);}).catch(()=>{if(active) say(fail);});
    return ()=>{active=false;};
  },[hero,fail]);
  const id = slots[target];
  const patch = target==='pet' && repair;
  useEffect(()=>{
    if (!catalog) return;
    let active = true;
    show(undefined);
    say('');
    window.electronAPI.forge({action:'creature',hero,mode:'preview',slots:{...blank,[target]:id},target,repair:patch})
      .then(r=>{if(active) show(r);}).catch(()=>{if(active) say(fail);});
    return ()=>{active=false;};
  },[hero,target,id,catalog,patch,fail]);

  const choices = (key:Slot)=>[
    ...(key==='pet'||key==='body' ? [{id:'@stock',name:t('foundry.skin.doctor.forceStock')}] : []),
    ...(catalog?.filter(s=>s.slots.includes(key))??[]),
  ];
  function apply(next:CreatureSlots,restore=false) {
    if (keys.some(k=>next[k] && !choices(k).some(c=>c.id===next[k]))) return say(t('foundry.skin.doctor.missing'));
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
  }
  async function output() {
    wait(true);
    say('');
    try {
      const r = await window.electronAPI.forge({action:'creature',hero,slots,repair,target,mode:'export'});
      if (r.saved) say(t('foundry.skin.doctor.setExported'));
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
        <Button size="sm" disabled={!name.trim()} onClick={()=>store([...sets.filter(s=>s.name!==name.trim()),{name:name.trim(),slots,repair}])}>{t('foundry.skin.doctor.saveSet')}</Button>
      </div>
      {sets.length>0 && <div className="flex flex-wrap gap-2">
        {sets.map(s=><Button key={s.name} size="sm" variant="secondary" className="max-w-full truncate" onClick={()=>select(s)}>{s.name}</Button>)}
        {sets.some(s=>s.name===name.trim()) && <Button size="sm" variant="secondary"
          onClick={()=>{store(sets.filter(s=>s.name!==name.trim()));rename('');}}>
          {t('foundry.skin.doctor.removeSet',{name:name.trim()})}
        </Button>}
        <Button size="sm" variant="secondary" onClick={()=>select(pick(sets))}>{t('foundry.skin.doctor.roll')}</Button>
      </div>}
      <Button size="sm" disabled={!Object.values(slots).some(Boolean)} onClick={()=>void output()}>{t('foundry.skin.doctor.exportSet')}</Button>
      <div className="flex gap-2 border-t border-border pt-3">
        {(['pet','body'] as const).map(k=><Button key={k} size="sm" aria-pressed={target===k}
          variant={target===k?'primary':'secondary'} onClick={()=>view(k)}>{t(`foundry.skin.doctor.${k}`)}</Button>)}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {model?.weightedEars && <p>{t('foundry.skin.doctor.weighted',{count:model.weightedEars})}</p>}
    {model?.bytes ? <Suspense><Preview creature={target==='pet'} key={target+id+patch} supplied={model.bytes} file={hero+' '+target}
      hero={hero} match={false} perform={async()=>{}}/></Suspense> : !message && <p role="status">{t('foundry.skin.doctor.working')}</p>}
  </fieldset>;
}
