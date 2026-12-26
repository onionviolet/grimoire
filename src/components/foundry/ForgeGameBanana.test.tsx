// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ForgeGameBanana from './ForgeGameBanana';
import { ForgeTools } from './ForgeTools';

vi.mock('../../stores/appStore', () => ({ useAppStore: {} }));
vi.mock('./ForgeSources', () => ({ default: () => null }));
vi.mock('./ForgeLibrary', () => ({ default: () => null }));
vi.mock('./ForgePreview', () => ({ default: ({ file }: { file: string }) => <output>{file}</output> }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const forge = vi.fn();
const importFile = vi.fn();
const single = { gameBananaFiles: [{ id: 17, fileName: 'body.glb' }] };
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { forge } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  forge.mockReset();
  importFile.mockReset();
  Reflect.deleteProperty(window, 'electronAPI');
});
const button = (key: string) => Array.from(host.querySelectorAll('button'))
  .find(el => el.textContent === 'foundry.skin.doctor.gameBanana.' + key)!;
const click = (key: string) => act(async () => { button(key).click(); });
const paste = (value: string) => act(async () => {
  const input = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const picker = (dirty = false) => act(async () => {
  root.render(<ForgeGameBanana dirty={dirty} importFile={importFile} />);
});

it('lists only on request, downloads the chosen ZIP by ID and previews its first model without installing', async () => {
  forge.mockImplementation(async ({ action }) => {
    if (action === 'files') return { files: [] };
    if (action === 'gameBananaFiles') return { gameBananaFiles: [...single.gameBananaFiles, { id: 18, fileName: 'outfits.zip' }] };
    if (action === 'importGameBanana') return {
      file: 'coat.glb', imported: ['coat.glb', 'hat.glb'], files: ['coat.glb', 'hat.glb'],
    };
    throw new Error(action);
  });
  await act(async () => root.render(<ForgeTools hero="Celeste" skins={[]} />));
  const details = host.querySelector('details')!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  const mode = host.querySelector('select')!;
  await act(async () => {
    mode.value = 'library';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('title');
  await paste('https://gamebanana.com/mods/22?share=example#files');
  expect(forge.mock.calls.every(([req]) => req.action === 'files')).toBe(true);
  await click('list');
  expect(forge).toHaveBeenLastCalledWith({ action: 'gameBananaFiles', modId: 22 });
  expect(button('download').disabled).toBe(true);
  const files = host.querySelectorAll('select')[1];
  expect(Array.from(files.options, option => option.value)).toEqual(['', '17', '18']);
  await act(async () => {
    files.value = '18';
    files.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('download');
  expect(forge).toHaveBeenLastCalledWith({ action: 'importGameBanana', modId: 22, fileId: 18 });
  expect(host.querySelector('output')?.textContent).toBe('coat.glb');
  expect(host.textContent).toContain('hat.glb');
  expect(button('download').disabled).toBe(true);
  expect(forge.mock.calls.every(([req]) => ['files', 'gameBananaFiles', 'importGameBanana'].includes(req.action))).toBe(true);
});

it('rejects other pages and ignores a late result after changing the URL', async () => {
  await picker();
  await click('title');
  for (const url of ['https://fakegamebanana.com/mods/1', 'https://gamebanana.com/sounds/1', 'https://gamebanana.com/dl/1']) {
    await paste(url);
    await click('list');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  }
  expect(forge).not.toHaveBeenCalled();
  let finish!: (result: unknown) => void;
  forge.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(single);
  await paste('https://gamebanana.com/mods/1');
  await click('list');
  await paste('https://gamebanana.com/mods/2');
  await click('list');
  await act(async () => finish({ gameBananaFiles: [{ id: 99, fileName: 'old.zip' }] }));
  expect(host.querySelector('select')!.value).toBe('17');
  expect(host.textContent).not.toContain('old.zip');
  await paste('https://gamebanana.com/mods/3');
  expect(host.querySelector('select')).toBeNull();
  expect(importFile).not.toHaveBeenCalled();
});

it('recovers from failed and empty listings, protects edits, and allows retry after a download error', async () => {
  await picker(true);
  await click('title');
  await paste('https://gamebanana.com/mods/2');
  forge.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ gameBananaFiles: [] }).mockResolvedValueOnce(single);
  await click('list');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('listFailed');
  await click('list');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('empty');
  await click('list');
  await click('download');
  expect(importFile).not.toHaveBeenCalled();
  await picker();
  importFile.mockRejectedValueOnce(new Error('archive')).mockResolvedValueOnce(['body.glb']);
  await click('download');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('importFailed');
  await click('download');
  expect(importFile).toHaveBeenLastCalledWith(2, 17);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain('added');
});
