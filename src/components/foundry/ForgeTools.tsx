import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../common/forms';
import { Button, Toggle } from '../common/ui';
import { useAppStore } from '../../stores/appStore';
import type { ForgeRequest, ForgeResult, MotionOutfit } from '../../types/skinDoctor';
import type { Mod } from '../../types/mod';

const ForgeSources = lazy(() => import('./ForgeSources'));
const ForgeLibrary = lazy(() => import('./ForgeLibrary'));
const ForgePreview = lazy(() => import('./ForgePreview'));

export type ForgeSkin = Pick<Mod, 'id' | 'name' | 'metaKey'>;

export function ForgeTools({ skins, hero, initial }: { skins: ForgeSkin[]; hero: string; initial?: string }) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<string[]>([]);
  const [file, setFile] = useState('');
  const [families, setFamilies] = useState<Record<string, string>>({});
  const rootOf = (name: string) => families[name] || name;
  const roots = [...new Set(files.map(rootOf))];
  const siblings = files.filter(name => rootOf(name) === rootOf(file));
  const choose = (name: string) => { reset(); setDirty(false); setFile(name); };
  const [mode, setMode] = useState(skins.length ? 'fit' : 'match');
  const [body, setBody] = useState(skins.find(s => s.metaKey === initial)?.id ?? skins[0]?.id ?? '');
  const [weapon, setWeapon] = useState('');
  const [selected, setSelected] = useState(skins.slice(0, 8).map(s => s.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ForgeResult>();
  const [repair, setRepair] = useState(true);
  const wardrobe = mode === 'wardrobe';
  const [motion, setMotion] = useState(false);
  const [outfit, setOutfit] = useState<MotionOutfit>({ socket: 'none', trigger: 'off', tint: '#75dfff' });
  const available = wardrobe && hero === 'Holliday';
  const library = mode === 'library';
  const [dirty,setDirty] = useState(false);
  const match = mode === 'match' || library;
  const visual = wardrobe || match;
  const batch = mode === 'batch';
  const mix = mode === 'mix';
  const name = (id: string) => skins.find(s => s.id === id)?.name ?? id;
  const reset = () => { setResult(undefined); setError(''); };
  const perform = async (args: ForgeRequest) => {
    setBusy(true);
    setError('');
    if (args.action === 'stage' || args.action === 'batch') setResult(undefined);
    try {
      const response = await window.electronAPI.forge(args);
      if (args.action === 'review') return;
      if (args.action === 'import' || args.action === 'tint' || args.action === 'adjust' || args.action === 'port') {
        if (response.file) {
          reset();
          setFiles(Array.from(new Set([response.file, ...response.files ?? []])));
          setFamilies(response.families ?? {});
          setFile(response.file);
          setDirty(false);
          if (response.port) setResult({port:response.port});
        }
        return;
      }
      if (args.action === 'rank') {
        setResult(prev => ({ ...prev, ...response }));
        return;
      }
      if (args.action === 'pack') {
        setResult(prev => prev && { ...prev, saved: response.saved });
        return;
      }
      setResult(response);
      if (response.installedHash) await useAppStore.getState().loadMods({ silent: true, force: true });
    } catch (reason) {
      setError(String(reason));
    } finally { setBusy(false); }
  };
  const review = (image?: string) => image && <Button variant="secondary" size="sm"
    onClick={() => void perform({ action: 'review', image })}>{t('foundry.skin.doctor.compareModels')}</Button>;
  const report = result?.report;
  const warnings = report?.review?.rows?.flatMap(row => row.flags.length ? [row.clip] : []);
  const validIds = selected.filter(id => skins.some(s => s.id === id));
  const canBuild = batch ? validIds.length > 0 : match ? !!file : (!wardrobe || !!file) && skins.some(s => s.id === body)
    && (!mix || skins.some(s => s.id === weapon && s.id !== body));
  return <details onToggle={event => {
    if (event.currentTarget.open) void window.electronAPI.forge({ action: 'files' }).then(data => {
      setFiles(data.files ?? []);
      setFamilies(data.families ?? {});
      if (file && !data.files?.includes(file)) { reset(); setFile(''); }
    }).catch(reason => setError(String(reason)));
  }} className="min-w-0 border-b border-border py-2 text-xs text-text-secondary">
    <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.scope')}</summary>
    <fieldset className="min-w-0 space-y-3 pt-3" disabled={busy}>
      <Select inputSize="sm" aria-label={t('foundry.skin.doctor.scope')} value={mode}
        onChange={e => { reset(); setDirty(false); setMode(e.target.value); }}>
        <option value="fit">{t('foundry.skin.doctor.autoFit')}</option>
        <option value="wardrobe">{t('foundry.skin.doctor.wardrobe')}</option>
        <option value="library">{t('foundry.skin.doctor.characterLibrary')}</option>
        <option value="match">{t('foundry.skin.doctor.match')}</option>
        <option value="mix">{t('foundry.skin.doctor.mixer')}</option>
        <option value="batch">{t('foundry.skin.doctor.batch')}</option>
      </Select>
      {batch ? <>
        <p>{t('foundry.skin.doctor.batchHint')}</p>
        <div className="max-h-52 space-y-1 overflow-y-auto">
          {skins.map(s => <Toggle key={s.id} label={s.name} checked={validIds.includes(s.id)}
            disabled={busy || (validIds.length >= 8 && !validIds.includes(s.id))}
            onChange={checked => { reset(); setSelected(checked ? [...validIds, s.id] : validIds.filter(id => id !== s.id)); }} />)}
        </div>
      </> : <>
        {!match && <label className="block space-y-1">{t('foundry.skin.doctor.body')}
          <Select inputSize="sm" value={body} onChange={e => { reset(); setBody(e.target.value); setWeapon(''); setFile(''); }}>
            {skins.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </label>}
        {visual && <>
          <p>{library ? t('foundry.skin.doctor.libraryHint') : match ? t('foundry.skin.doctor.matchHint', { hero }) : t('foundry.skin.doctor.wardrobeHint')}</p>
          <Button size="sm" variant="secondary" disabled={dirty} onClick={() => void perform({ action: 'import' })}>{t('foundry.skin.doctor.importGlb')}</Button>
        </>}
        {library && !!files.length && <>
          <label className="block space-y-1">{t('foundry.skin.doctor.character')}
            <Select inputSize="sm" disabled={dirty} value={rootOf(file)} onChange={e => {
              const root = e.target.value;
              choose(files.includes(root) ? root : files.find(f => rootOf(f) === root) ?? '');
            }}>
              <option value="">{t('foundry.skin.doctor.choose')}</option>
              {roots.map(root => <option key={root} value={root}>{root}</option>)}
            </Select>
          </label>
          {file && <label className="block space-y-1">{t('foundry.skin.doctor.outfits', { total: siblings.length })}
            <Select inputSize="sm" disabled={dirty} value={file} onChange={e => choose(e.target.value)}>
              {siblings.map(name => <option key={name} value={name}>{name}</option>)}
            </Select>
          </label>}
        </>}
        {!library && !mix && !!files.length && <label className="block space-y-1">{t('foundry.skin.doctor.variant')}
          <Select inputSize="sm" value={file} onChange={e => { reset(); setDirty(false); setFile(e.target.value); }}>
            <option value="">{t(visual ? 'foundry.skin.doctor.choose' : 'foundry.skin.doctor.fromSkin')}</option>
            {files.map(f => <option key={f} value={f}>{f}</option>)}
          </Select>
        </label>}
        {mix && <>
          <label className="block space-y-1">{t('foundry.skin.doctor.gun')}
            <Select inputSize="sm" value={weapon} onChange={e => { reset(); setWeapon(e.target.value); }}>
              <option value="">{t('foundry.skin.doctor.pickWeapon')}</option>
              {skins.filter(s => s.id !== body).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </label>
          <Toggle label={t('foundry.skin.doctor.autoFit')} checked={repair} onChange={on => { reset(); setRepair(on); }} />
        </>}
        {available && <>
          <Toggle label={t('foundry.skin.doctor.motionRig')} checked={motion}
            onChange={on => { reset(); setMotion(on); }} />
          {motion && <div className="space-y-2">
            <p>{t('foundry.skin.doctor.motionNote')}</p>
            <label className="block space-y-1">{t('foundry.skin.doctor.crystal')}
              <Select inputSize="sm" value={outfit.socket} onChange={e => {
                reset(); setOutfit({ ...outfit, socket: e.target.value as MotionOutfit['socket'] });
              }}>
                <option value="none">{t('foundry.skin.doctor.noCrystal')}</option>
                <option value="belt">{t('foundry.skin.doctor.beltCrystal')}</option>
                <option value="ear">{t('foundry.skin.doctor.earCrystal')}</option>
              </Select>
            </label>
            <label className="block space-y-1">{t('foundry.skin.doctor.tintMode')}
              <Select inputSize="sm" value={outfit.trigger} onChange={e => {
                reset(); setOutfit({ ...outfit, trigger: e.target.value as MotionOutfit['trigger'] });
              }}>
                <option value="off">{t('foundry.skin.doctor.untinted')}</option>
                <option value="steady">{t('foundry.skin.doctor.steadyTint')}</option>
                <option value="speed">{t('foundry.skin.doctor.speedTint')}</option>
                <option value="health">{t('foundry.skin.doctor.healthTint')}</option>
                <option value="pulse">{t('foundry.skin.doctor.pulseTint')}</option>
              </Select>
            </label>
            {outfit.trigger !== 'off' && <label className="flex items-center justify-between gap-2">
              {t('foundry.skin.doctor.outfitTint')}
              <input type="color" value={outfit.tint} onChange={e => { reset(); setOutfit({ ...outfit, tint: e.target.value }); }} />
            </label>}
          </div>}
        </>}
        {library && <Suspense fallback={<p>{t('foundry.skin.doctor.working')}</p>}>
          <ForgeSources file={file} />
          <ForgeLibrary key={file} {...{hero,file,perform,skins,result,dirty}} />
        </Suspense>}
        {visual && file && <Suspense fallback={<p>{t('foundry.skin.doctor.working')}</p>}>
          <ForgePreview editing={library ? setDirty : undefined} key={hero + file + mode} file={file} hero={hero} match={match} result={result} perform={perform} />
        </Suspense>}
        {!visual && !mix && file && <p>{t('foundry.skin.doctor.variantHint')}</p>}
        {!visual && <p>{t(mix ? 'foundry.skin.doctor.mixHint' : 'foundry.skin.doctor.autoHint')}</p>}
      </>}
      {library ? <Button size="sm" disabled={!file || dirty || busy} onClick={()=>{reset();setMode('match');}}>
        {t('foundry.skin.doctor.continueFit',{hero})}
      </Button> : <Button size="sm" variant="secondary" disabled={!canBuild || busy}
        onClick={() => void perform(batch ? { action: 'batch', hero, modIds: validIds }
          : { action: 'stage', hero, modId: body, file: mix ? undefined : file || undefined, nativeRig: wardrobe, match, outfit: available && motion ? outfit : undefined,
            autoFit: !wardrobe && (!mix || repair), nativeMaterials: !match && !mix, weaponModId: mix ? weapon : undefined })}>
        {t(batch ? 'foundry.skin.doctor.scanSkins' : 'foundry.skin.doctor.stage')}
      </Button>}
      {busy && <p role="status">{t('foundry.skin.doctor.working')}</p>}
      {result?.batch?.map(item => <div key={item.modId} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <div className="min-w-0 break-words"><p className="text-text-primary">{name(item.modId)}</p>
          <p>{item.error ? t('foundry.skin.doctor.failed') : t('foundry.skin.doctor.alerts', { total: item.flags })}</p></div>
        {review(item.review?.image)}
        {item.review?.images?.map((img,i) => <div key={img} className="w-full break-all">
          {item.review?.rows?.slice(i*3,i*3+3).map(row => <p key={row.clip}>{row.clip} {row.flags.join(', ')}</p>)}
          {review(img)}
        </div>)}
        {!!item.review?.skipped?.length && <p>{t('foundry.skin.doctor.omitted')} {item.review.skipped.join(', ')}</p>}
      </div>)}
      {report && <div className="space-y-2 border-t border-border pt-2" role="status">
        {report.physics && <p>{t('foundry.skin.doctor.hair', report.physics)}</p>}
        {report.autoFit && <p>{t('foundry.skin.doctor.fitResult', { passes: report.autoFit.selected,
          before: report.autoFit.trials[0].worst, after: report.autoFit.trials.find(x => x.passes === report.autoFit?.selected)?.worst })}</p>}
        <p className="break-all">{result?.output}</p>
        <p>{warnings ? (warnings.length ? t('foundry.skin.doctor.checkClips', { clips: warnings.join(', ') })
          : t('foundry.skin.doctor.clean')) : t('foundry.skin.doctor.noReview')}</p>
        {result?.status?.state === 'conflict' && <p className="text-state-warning">{t('foundry.skin.doctor.modelConflict')}</p>}
        {result?.installedHash && <p className="text-state-success">{t('foundry.skin.doctor.modelActive')}</p>}
        <div className="flex flex-wrap gap-2">{review(report.review?.image)}
          {result?.id && result.sha256 && !result.installedHash && result.status && ['ready','installed'].includes(result.status.state) &&
            <Button size="sm" onClick={() => void perform({ action: 'install', id: result.id!, sha256: result.sha256!,
              expected: result.status?.hash ?? null })}>{t('foundry.skin.doctor.installFit')}</Button>}
        </div>
      </div>}
      {result?.saved && <p role="status">{t('foundry.skin.doctor.packSaved')}</p>}
      {error && <p role="alert" className="text-state-danger">{t(error.includes('running') ? 'foundry.skin.doctor.running'
        : error.includes('changed') ? 'foundry.skin.doctor.changed' : 'foundry.skin.doctor.failed')}</p>}
    </fieldset>
  </details>;
}
