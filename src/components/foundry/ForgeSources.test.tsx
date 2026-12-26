// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ForgeSources from './ForgeSources';
import { ForgeTools } from './ForgeTools';

vi.mock('../../stores/appStore', () => ({ useAppStore: {} }));
vi.mock('./ForgePreview', () => ({ default: ({ file }: { file: string }) => <output>{file}</output> }));
vi.mock('./ForgeLibrary', () => ({ default: () => null }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const forge = vi.fn();
const link = { provider: 'skowt', url: 'https://skowt.cc/a/hHC6oqoke' };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { forge } });
  forge.mockResolvedValue({ sources: [] });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  forge.mockReset();
  Reflect.deleteProperty(window, 'electronAPI');
});
const click = async (name: string) => act(async () => {
  const buttons = Array.from(host.querySelectorAll('button'));
  buttons.find(button => button.textContent === 'foundry.skin.doctor.sources.' + name)!.click();
});
it('shows one nonblocking notice, saves a reference offline and pairs it only on request', async () => {
  await act(async () => root.render(<ForgeSources file="" />));
  expect(forge).not.toHaveBeenCalled();
  await click('title');
  expect(host.querySelector('[role="note"]')).not.toBeNull();
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, link.url);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  forge.mockResolvedValueOnce({ sources: [link] });
  await click('save');
  expect(forge).toHaveBeenLastCalledWith({ action: 'addSource', file: undefined, url: link.url });
  expect(host.textContent).toContain(link.url);
  await click('title');
  await act(async () => root.render(<ForgeSources file="body.glb" />));
  forge.mockResolvedValueOnce({ sources: [link] });
  await click('title');
  expect(host.querySelector('[role="note"]')).toBeNull();
  await click('rules');
  expect(host.querySelector('[role="note"]')).not.toBeNull();
  forge.mockRejectedValueOnce(new Error('invalid'));
  await click('attach');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  forge.mockResolvedValueOnce({ sources: [link] });
  await click('attach');
  expect(forge).toHaveBeenLastCalledWith({ action: 'addSource', file: 'body.glb', url: link.url });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(forge.mock.calls.every(([request]) => request.action !== 'openSource')).toBe(true);
  await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); });
  expect(forge).toHaveBeenLastCalledWith({ action: 'openSource', url: link.url });
});
it('switches between sibling outfits without fitting again and keeps unrelated characters separate', async () => {
  forge.mockResolvedValue({
    files: ['red.glb', 'other.glb', 'original.glb', 'blue.glb'],
    families: { 'red.glb': 'original.glb', 'blue.glb': 'original.glb' },
  });
  await act(async () => root.render(<ForgeTools hero="Celeste" skins={[]} />));
  const details = host.querySelector('details')!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  const select = (index: number, name: string) => act(async () => {
    const control = host.querySelectorAll('select')[index];
    control.value = name;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await select(0, 'library');
  await select(1, 'original.glb');
  const looks = host.querySelectorAll('select')[2];
  expect(Array.from(looks.options, item => item.value)).toEqual(['red.glb', 'original.glb', 'blue.glb']);
  await select(2, 'blue.glb');
  expect(host.querySelectorAll('select')[2].value).toBe('blue.glb');
  await select(2, 'red.glb');
  expect(host.querySelectorAll('select')[2].value).toBe('red.glb');
  await select(1, 'other.glb');
  expect(host.querySelectorAll('select')[2].options).toHaveLength(1);
  expect(forge.mock.calls.every(([request]) => request.action === 'files')).toBe(true);
});
it('ignores a delayed response after changing the current outfit', async () => {
  let finish!: (result: unknown) => void;
  forge.mockResolvedValueOnce({ sources: [] }).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<ForgeSources file="old.glb" />));
  await click('title');
  await act(async () => root.render(<ForgeSources file="new.glb" />));
  await act(async () => finish({ sources: [link] }));
  expect(host.textContent).not.toContain(link.url);
});
