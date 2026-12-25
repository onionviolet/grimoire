import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, History } from 'lucide-react';
import { Button } from '../common/ui';
import { useModBackupsStore } from '../../stores/modBackupsStore';
import { useAppStore } from '../../stores/appStore';
import { restoreModBackup } from '../../lib/api';
import type { PatchDashboard as Status } from '../../types/patchIntel';

export function PatchDashboard({busy}:{busy:boolean}) {
  const {t}=useTranslation();
  const [state,setState]=useState<Status>();
  const [waiting,setWaiting]=useState(false);
  const [error,setError]=useState(false);
  const [confirm,setConfirm]=useState('');
  const backups=useModBackupsStore(s=>s.backups);
  const api=window.electronAPI?.updater?.patchIntel;
  useEffect(()=>{
    if(!api||waiting)return;
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const result=await api();
        if(live){setState(result);timer=setTimeout(poll,result.busy?1500:30000);}
      }catch{if(live)setError(true);}
    };
    void poll();
    return ()=>{live=false;clearTimeout(timer);};
  },[api,waiting]);
  if(!api)return null;
  const report=state?.report;
  const inventory=report?.inventory;
  const locked=waiting||busy||state?.busy;
  async function act(fn:()=>Promise<unknown>){
    setWaiting(true);setError(false);
    try{await fn();setConfirm('');}
    catch{setError(true);}
    finally{setWaiting(false);}
  }
  return <details className="mb-4 rounded-lg border border-border bg-bg-secondary">
    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-text-primary">
      {t('patchReview.title')}
      <span className="ml-3 text-xs font-normal text-text-secondary">
        {state?.failed||error?t('patchReview.failed'):waiting||state?.busy?t('patchReview.busy'):report?
          t('patchReview.count',{total:inventory?.previews.length,build:report.local}):t('patchReview.empty')}
      </span>
    </summary>
    <div className="space-y-3 border-t border-border p-4 text-xs text-text-secondary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!state?.automatic} disabled={!state||waiting}
            onChange={e=>{const on=e.currentTarget.checked;void act(async()=>setState(await api(on)));}}/>
          {t('patchReview.automatic')}
        </label>
        <Button size="sm" variant="secondary" icon={RefreshCw} disabled={locked}
          onClick={()=>void act(async()=>setState(await api('refresh')))}>{t('patchReview.refresh')}</Button>
      </div>
      {(error||state?.failed)&&<p role="alert" className="text-state-warning">{t('patchReview.retry')}</p>}
      {report&&inventory&&<>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded bg-bg-sunken p-3">
            <p className="text-sm font-semibold text-text-primary">{t('patchReview.builds',{local:report.local,remote:report.build})}</p>
            <p>{new Date(report.checked).toLocaleString()}</p>
            {/^https:\/\/github\.com\/SteamTracking\/GameTracking-Deadlock\/compare\/[a-f0-9.]+$/.test(report.link)&&
              <a href={report.link} target="_blank" rel="noreferrer" className="text-accent underline">{t('patchReview.github')}</a>}
          </div>
          <div className="rounded bg-bg-sunken p-3">
            <p className="text-sm font-semibold text-text-primary">{t('patchReview.snapshot',{total:inventory.snapshot.count,mb:(inventory.snapshot.bytes/1048576).toFixed(1)})}</p>
            {inventory.snapshot.previous?t('patchReview.previous',{build:inventory.snapshot.previous}):t('patchReview.first')}
          </div>
        </div>
        {(!report.aligned||report.truncated)&&<p className="text-state-warning">{t('patchReview.partial')}</p>}
        <details><summary className="cursor-pointer">{t('patchReview.changed',{total:report.files.length})}</summary>
          {report.files.map((key,i)=><p key={i} className="break-all py-1">{key}</p>)}
        </details>
        {inventory.affected.map((row,i)=><p key={i} className="break-words">
          <strong className="text-text-primary">{row.mod}</strong> · {row.wins?t('patchReview.active'):t('patchReview.masked')} · {row.key}
        </p>)}
        <p>{t('patchReview.scope')}</p>
        <div className="divide-y divide-border">
          {inventory.previews.map(row=><details key={row.key} className="py-2">
            <summary className="cursor-pointer break-words text-sm text-text-primary">
              {row.providers[0]} <span className="text-xs text-text-secondary">· {row.key.split('/').pop()}</span>
              <span className="mt-1 block pl-4 text-xs text-text-secondary">{t('patchReview.totals',{keep:row.keep.length,restore:row.restore.length,review:row.conflicts.length,refs:row.dependencies})}</span>
              {(row.incomplete||row.missing.length>0)&&<span className="pl-4 text-xs text-state-warning">{t('patchReview.blocked')}</span>}
            </summary>
            <div className="space-y-2 break-all py-2 pl-4">
              <p>{row.key}</p>
              {row.providers.slice(1).map((name,i)=><p key={i}>{t('patchReview.masked')} · {name}</p>)}
              {!row.historical&&<p>{t('patchReview.noBase')}</p>}
              {([[t('patchReview.missing'),row.missing],[t('patchReview.resolved'),row.resolved],[t('patchReview.keep'),row.keep],[t('patchReview.restore'),row.restore],[t('patchReview.review'),row.conflicts]] as const)
                .map(([label,items])=>items.length>0&&<details key={label}><summary className="cursor-pointer text-text-primary">{label} ({items.length})</summary>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-bg-sunken p-2">{items.join('\n')}</pre></details>)}
            </div>
          </details>)}
        </div>
        {!!inventory.unreadable.length&&<details><summary className="cursor-pointer text-state-warning">{t('patchReview.unreadable',{total:inventory.unreadable.length})}</summary>
          {inventory.unreadable.map((name,i)=><p key={i} className="break-all">{name}</p>)}</details>}
      </>}
      <details onToggle={e=>{if(!e.currentTarget.open)setConfirm('');}}>
        <summary className="cursor-pointer">{t('patchReview.backups',{total:backups.length})}</summary>
        {backups.map(b=><div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{b.modName} · {new Date(b.createdAt).toLocaleString()}</span>
          {confirm===b.id?<><p>{t('patchReview.replace',{name:b.modName})}</p>
            <Button size="sm" variant="secondary" disabled={locked} onClick={()=>setConfirm('')}>{t('patchReview.cancel')}</Button>
            <Button size="sm" disabled={locked} onClick={()=>void act(async()=>{
              await restoreModBackup(b.id);
              await useAppStore.getState().loadMods({silent:true,force:true});
              if(state?.automatic)setState(await api('refresh'));
            })}>{t('patchReview.confirm')}</Button></>:
          <Button size="sm" variant="secondary" icon={History} disabled={locked} onClick={()=>setConfirm(b.id)}>{t('patchReview.rollback')}</Button>}
        </div>)}
      </details>
    </div>
  </details>;
}
