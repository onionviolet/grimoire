import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MergePathPolicy, MergeRecipe, MergeRecipeReview } from '../../types/mergeRecipe';
import type { MergeAnalysisResult } from '../../types/mod';
import { useConfirm } from '../common/confirmContext';
import { FormField, Input, Select, Textarea } from '../common/forms';
import { Button } from '../common/ui';

export default function MergeRecipeControls({ name, strict, modIds, analysis, policy, includeText, excludeText, onInclude, onExclude, onLoad }: {
  name: string; strict: boolean; modIds: string[]; analysis: MergeAnalysisResult | null; policy: MergePathPolicy;
  includeText: string; excludeText: string; onInclude: (text: string) => void; onExclude: (text: string) => void; onLoad: (review: MergeRecipeReview) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [recipes, setRecipes] = useState<MergeRecipe[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [diff, setDiff] = useState<MergeRecipeReview | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  useEffect(() => {
    let active = true;
    window.electronAPI.listMergeRecipes().then(items => { if (active) setRecipes(items); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const save = async () => {
    if (!analysis?.reviewToken || busy) return;
    setBusy(true); setFailed(false); setSaved(false);
    try {
      const normalizedName = name.trim();
      const existing = recipes.find(recipe => recipe.name === normalizedName);
      const overwrite = existing ? await confirm({ title: t('mergeRecipes.overwriteTitle'), message: t('mergeRecipes.overwriteMessage', { name: normalizedName }),
        confirmLabel: t('mergeRecipes.overwrite'), variant: 'primary' }) : false;
      if (existing && !overwrite) return;
      await window.electronAPI.saveMergeRecipe({ name: normalizedName, strict, policy, modIds: [...analysis.sources].reverse().map(source => source.modId), reviewToken: analysis.reviewToken, ...(existing ? { overwrite: true } : {}) });
      setRecipes(await window.electronAPI.listMergeRecipes()); setSaved(true);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const rename = async () => {
    if (!selected || busy) return;
    setBusy(true); setFailed(false); setSaved(false);
    try {
      const renamed = await window.electronAPI.renameMergeRecipe(selected, renameValue);
      setRecipes(await window.electronAPI.listMergeRecipes());
      setSelected(renamed.id); setRenaming(false); setSaved(true);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!selected || busy) return;
    const recipe = recipes.find(item => item.id === selected);
    if (!recipe) return;
    setBusy(true); setFailed(false); setSaved(false);
    try {
      const accepted = await confirm({ title: t('mergeRecipes.deleteTitle'), message: t('mergeRecipes.deleteMessage', { name: recipe.name }),
        confirmLabel: t('mergeRecipes.delete'), variant: 'danger' });
      if (!accepted) return;
      await window.electronAPI.deleteMergeRecipe(selected);
      setRecipes(await window.electronAPI.listMergeRecipes());
      setSelected(''); setDiff(null); setRenaming(false); setRenameValue('');
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const load = async () => {
    setBusy(true); setFailed(false); setSaved(false);
    try { const review = await window.electronAPI.reviewMergeRecipe(selected, modIds); setDiff(review); onLoad(review); }
    catch { setDiff(null); setFailed(true); }
    finally { setBusy(false); }
  };
  return <section className="space-y-3 rounded-sm border border-border p-3">
    <p className="text-sm text-text-primary">{t('mergeRecipes.title')}</p>
    <p className="text-xs text-text-secondary">{t('mergeRecipes.help')}</p>
    <FormField label={t('mergeRecipes.include')}>
      <Textarea rows={2} value={includeText} disabled={busy} onChange={event => { onInclude(event.target.value); setDiff(null); setSaved(false); }} />
    </FormField>
    <FormField label={t('mergeRecipes.exclude')}>
      <Textarea rows={2} value={excludeText} disabled={busy} onChange={event => { onExclude(event.target.value); setDiff(null); setSaved(false); }} />
    </FormField>
    <div className="flex flex-wrap gap-3">
      <Select aria-label={t('mergeRecipes.select')} value={selected} disabled={busy} className="max-w-80" onChange={event => { setSelected(event.target.value); setDiff(null); setRenaming(false); setFailed(false); setSaved(false); }}>
        <option value="">{t('mergeRecipes.select')}</option>
        {recipes.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}
      </Select>
      <Button size="sm" variant="secondary" disabled={busy || !selected} onClick={() => void load()}>{t('mergeRecipes.load')}</Button>
      <Button size="sm" variant="secondary" disabled={busy || !name.trim() || !analysis?.reviewToken || !!analysis.unreadableModIds.length} onClick={() => void save()}>{t('mergeRecipes.save')}</Button>
      {selected && !renaming && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setRenameValue(recipes.find(recipe => recipe.id === selected)?.name ?? ''); setRenaming(true); }}>{t('mergeRecipes.rename')}</Button>}
      {selected && <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{t('mergeRecipes.delete')}</Button>}
    </div>
    {renaming && <div className="flex flex-wrap items-end gap-3">
      <FormField label={t('mergeRecipes.renameLabel')} className="min-w-48 flex-1"><Input value={renameValue} disabled={busy} maxLength={120} onChange={event => setRenameValue(event.target.value)} /></FormField>
      <Button size="sm" variant="secondary" disabled={busy || !renameValue.trim()} isLoading={busy} onClick={() => void rename()}>{t('mergeRecipes.renameSave')}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setRenaming(false); setRenameValue(''); }}>{t('mergeRecipes.cancel')}</Button>
    </div>}
    {saved && <p role="status" className="text-xs text-text-secondary">{t('mergeRecipes.saved')}</p>}
    {failed && <p role="alert" className="text-xs text-state-danger">{t('mergeRecipes.failed')}</p>}
    {diff && <details className="text-xs text-text-secondary">
      <summary className="cursor-pointer">{t('mergeRecipes.diff', { added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length })}</summary>
      <ul className="max-h-48 overflow-y-auto">
        {(['added', 'removed', 'changed'] as const).flatMap(kind => diff[kind].map(path => <li key={`${kind}:${path}`} className="break-all py-1">{t(`mergeRecipes.${kind}`)}: {path}</li>))}
      </ul>
    </details>}
  </section>;
}
