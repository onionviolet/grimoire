// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ElectronAPI } from '../../types/electron';
import type { MergeRecipe } from '../../types/mergeRecipe';

const h = vi.hoisted(() => ({
  recipes: [] as MergeRecipe[], confirm: vi.fn(async () => true),
  save: vi.fn(async () => {}), rename: vi.fn(), remove: vi.fn(async () => {}), review: vi.fn(),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../common/confirmContext', () => ({ useConfirm: () => h.confirm }));
import MergeRecipeControls from './MergeRecipeControls';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const recipe = (id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name = 'Recipe'): MergeRecipe => ({
  id, name, strict: false, policy: { include: ['sounds/'], exclude: [] },
  sources: [{ sha256: 'a'.repeat(64), name: 'A' }, { sha256: 'b'.repeat(64), name: 'B' }],
  outputs: [{ path: 'sounds/a.wav', crc: 1, size: 2 }], createdAt: '2026-01-01T00:00:00Z',
});
const analysis = { reviewToken: 'fresh-review', unreadableModIds: [], sources: [{ modId: 'a' }, { modId: 'b' }] } as never;
let host: HTMLDivElement;
let root: Root;
let priorApi: ElectronAPI;
async function render() {
  await act(async () => root.render(<MergeRecipeControls name="Recipe" strict={false} modIds={['a', 'b']} analysis={analysis}
    policy={{ include: ['sounds/'], exclude: [] }} includeText="sounds/" excludeText="" onInclude={() => {}} onExclude={() => {}} onLoad={() => {}} />));
  await act(async () => { await Promise.resolve(); });
}
function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(item => item.textContent?.includes(label));
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
async function click(label: string) { await act(async () => { button(label).click(); await Promise.resolve(); }); }
async function select(id: string) {
  const control = host.querySelector('select')!;
  await act(async () => { control.value = id; control.dispatchEvent(new Event('change', { bubbles: true })); });
}
beforeEach(async () => {
  vi.clearAllMocks(); h.recipes = [recipe()]; h.confirm.mockResolvedValue(true);
  h.save.mockResolvedValue(); h.rename.mockResolvedValue(recipe(recipe().id, 'Renamed')); h.remove.mockResolvedValue();
  h.review.mockResolvedValue({ recipe: recipe(), analysis, added: [], removed: [], changed: [] });
  priorApi = window.electronAPI;
  window.electronAPI = {
    ...({} as ElectronAPI), listMergeRecipes: vi.fn(async () => h.recipes), saveMergeRecipe: h.save,
    renameMergeRecipe: h.rename, deleteMergeRecipe: h.remove, reviewMergeRecipe: h.review,
  };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host); await render();
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); window.electronAPI = priorApi;
});

describe('merge recipe controls', () => {
  it('requires overwrite confirmation and sends authorization only after acceptance', async () => {
    await click('mergeRecipes.save');
    expect(h.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'mergeRecipes.overwriteTitle' }));
    expect(h.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Recipe', overwrite: true }));
  });
  it('does not write when overwrite is cancelled', async () => {
    h.confirm.mockResolvedValue(false);
    await click('mergeRecipes.save');
    expect(h.save).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it('renames the selected recipe, keeps its selection, and shows failures', async () => {
    await select(recipe().id); await click('mergeRecipes.rename');
    const input = host.querySelector('input')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'Renamed'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('mergeRecipes.renameSave');
    expect(h.rename).toHaveBeenCalledWith(recipe().id, 'Renamed');
    expect((host.querySelector('select') as HTMLSelectElement).value).toBe(recipe().id);
    h.rename.mockRejectedValueOnce(new Error('collision'));
    await click('mergeRecipes.rename'); await click('mergeRecipes.renameSave');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('mergeRecipes.failed');
  });
  it('cancels rename editing without sending an update', async () => {
    await select(recipe().id); await click('mergeRecipes.rename'); await click('mergeRecipes.cancel');
    expect(h.rename).not.toHaveBeenCalled();
  });
  it('cancels delete without writing, then deletes and clears selection and diff', async () => {
    await select(recipe().id);
    await click('mergeRecipes.load');
    expect(host.querySelector('details')).not.toBeNull();
    h.confirm.mockResolvedValueOnce(false);
    await click('mergeRecipes.delete');
    expect(h.remove).not.toHaveBeenCalled();
    expect(host.querySelector('details')).not.toBeNull();
    h.confirm.mockResolvedValueOnce(true);
    h.recipes = [];
    await click('mergeRecipes.delete');
    expect(h.remove).toHaveBeenCalledWith(recipe().id);
    expect((host.querySelector('select') as HTMLSelectElement).value).toBe('');
    expect(host.querySelector('details')).toBeNull();
  });
  it('shows delete errors and keeps the selected recipe available', async () => {
    await select(recipe().id); h.remove.mockRejectedValueOnce(new Error('gone'));
    await click('mergeRecipes.delete');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('mergeRecipes.failed');
    expect((host.querySelector('select') as HTMLSelectElement).value).toBe(recipe().id);
  });
});
