// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ForgeSources from './ForgeSources';
import { ForgeTools } from './ForgeTools';

vi.mock('../../stores/appStore', () => ({ useAppStore: {} }));
vi.mock('./ForgePreview', () => ({ default: ({ file }: { file: string }) => <output>{file}</output> }));
vi.mock('./ForgeOverlay', () => ({ ForgeOverlay: () => null }));
vi.mock('./ForgeLibrary', () => ({ default: () => null }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, string>) =>
  key.endsWith('.poseTime') ? `${values?.clip} at ${values?.time} s` : key }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const forge = vi.fn();
const link = { provider: 'skowt', url: 'https://skowt.cc/a/hHC6oqoke' };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.removeItem('grimoire.forge.sourceNoticeSeen');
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
it('reads public model details on click and sends only the asset ID', async () => {
  forge.mockResolvedValue({ sources: [{ ...link, url: link.url + '#pose=private' }] });
  await act(async () => root.render(<ForgeSources file="" />));
  await click('title');
  expect(forge.mock.calls.every(([req]) => req.action === 'sources')).toBe(true);
  forge.mockRejectedValueOnce(new Error('offline'));
  await click('inspectPage');
  expect(host.textContent).toContain('pageError');
  forge.mockResolvedValueOnce({ skowt: { bones: 2, vertices: 4, heightM: 1, props: [],
    animations: [{ name: 'Jump', seconds: 3, loop: false }] } });
  await click('inspectPage');
  expect(forge).toHaveBeenLastCalledWith({ action: 'inspectSkowt', assetId: 'hHC6oqoke' });
  expect(host.textContent).toContain('Jump');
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

const reference = 'data:image/png;base64,cG5n';
it('updates both copies of a Skowt link, preserves the PNG on cancel or failure, and removes only the PNG', async () => {
  const pose = { ...link, url: link.url + '?pose=idle#coat' };
  forge.mockResolvedValue({ sources: [pose] });
  await act(async () => root.render(<ForgeSources file="coat.glb" />));
  await click('title');
  forge.mockResolvedValueOnce({ sources: [{ ...pose, reference }] });
  await click('attachPng');
  expect(forge).toHaveBeenLastCalledWith({ action: 'attachReference', url: pose.url, file: 'coat.glb' });
  expect(Array.from(host.querySelectorAll('img'), image => image.src)).toEqual([reference, reference]);
  forge.mockResolvedValueOnce({ canceled: true });
  await click('replacePng');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelectorAll('img')).toHaveLength(2);
  forge.mockRejectedValueOnce(new Error('PNG'));
  await click('replacePng');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('pngFailed');
  expect(host.querySelectorAll('img')).toHaveLength(2);
  await click('removePng');
  expect(forge).toHaveBeenLastCalledWith({ action: 'removeReference', url: pose.url, file: 'coat.glb' });
  expect(host.querySelectorAll('img')).toHaveLength(0);
  expect(host.querySelectorAll('li')).toHaveLength(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
it('compares the current pose only after capture is ready and closes the comparison on outfit change', async () => {
  const captureRef: { current: (() => string) | null } = { current: null };
  const preview = 'data:image/png;base64,bG9vaw==';
  forge.mockResolvedValueOnce({ sources: [{ ...link, reference }] });
  await act(async () => root.render(<ForgeSources file="coat.glb" captureRef={captureRef} />));
  await click('title');
  await click('compare');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('previewFailed');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  captureRef.current = () => preview;
  await click('compare');
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(Array.from(dialog.querySelectorAll('figure img'), image => image.getAttribute('src'))).toEqual([reference, preview]);
  expect(dialog.textContent).toContain('coat.glb');
  expect(forge.mock.calls.every(([request]) => request.action === 'sources')).toBe(true);
  await act(async () => root.render(<ForgeSources file="boots.glb" captureRef={captureRef} />));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector('img')).toBeNull();
});
it('never loads remote image URLs and keeps non-Skowt providers link-only', async () => {
  forge.mockResolvedValueOnce({ sources: [
    { ...link, reference: 'https://skowt.cc/image.png' },
    { url: 'https://hub.vroid.com/', provider: 'vroidHub', reference },
  ] });
  await act(async () => root.render(<ForgeSources file="" />));
  await click('title');
  expect(host.querySelector('img')).toBeNull();
  const rows = host.querySelectorAll('li');
  expect(rows[0].textContent).toContain('attachPng');
  expect(rows[1].textContent).not.toContain('attachPng');
  expect(rows[1].textContent).toContain('https://hub.vroid.com/');
});

it('shows a saved clip and applies only the viewing direction once a model is ready', async () => {
  // Synthetic v1 share, Idle at 1.25 seconds, camera at (0, 0, 3).
  const url = link.url + '#pose=AQEABElkbGV9AAAAAAAAAAAAAABAQAAAAAAAAAAAAAAAAAA';
  const onViewDirection = vi.fn();
  forge.mockResolvedValueOnce({ sources: [{ ...link, url }, { ...link, url: link.url + '#pose=' + 'A'.repeat(50000) }] });
  await act(async () => root.render(<ForgeSources file="coat.glb" />));
  await click('title');
  expect(host.innerHTML).not.toContain('#pose=');
  expect(host.textContent).toContain('Idle at 1.25 s');
  expect(host.textContent).not.toContain('matchAngle');
  await act(async () => root.render(<ForgeSources file="coat.glb" onViewDirection={onViewDirection} />));
  expect(host.querySelectorAll('li')[1].textContent).not.toContain('matchAngle');
  await click('matchAngle');
  expect(onViewDirection).toHaveBeenCalledExactlyOnceWith({ eye: [0, 0, 3], target: [0, 0, 0] });
  expect(forge.mock.calls.every(([request]) => request.action === 'sources')).toBe(true);
  await click('attach');
  expect(forge).toHaveBeenLastCalledWith({ action: 'addSource', file: 'coat.glb', url });
});
