// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModelReplacement } from './ModelReplacement';

const { loadMods, skinDoctor } = vi.hoisted(() => ({ loadMods: vi.fn(), skinDoctor: vi.fn() }));
vi.mock('../../stores/appStore', () => ({
  useAppStore: Object.assign(
    (select: (state: object) => unknown) => select({ settings: { hideNsfwPreviews: true } }),
    { getState: () => ({ loadMods }) },
  ),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const source = { heroName: 'Test pilot', fingerprint: 'f'.repeat(64), skinSources: [] };
const first = {
  state: 'installed', hash: 'a'.repeat(64),
  replacement: { name: 'Amber suit', part: 'body', thumbnailUrl: 'data:image/png;base64,YW1iZXI=' },
};
const second = {
  state: 'installed', hash: 'b'.repeat(64),
  replacement: { name: 'Indigo suit', part: 'both', thumbnailUrl: 'data:image/png;base64,aW5kaWdv' },
};

let host: HTMLDivElement;
let root: Root;
const button = (key: string) => Array.from(host.querySelectorAll('button'))
  .find(b => b.textContent === 'foundry.skin.doctor.' + key);
const click = (key: string) => act(async () => { button(key)!.click(); });
async function open() {
  await act(async () => root.render(<ModelReplacement source={source} />));
  await act(async () => {
    const details = host.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electronAPI', { skinDoctor });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('keeps the installed name and picture through a cancelled file choice, replacement and undo', async () => {
  skinDoctor.mockResolvedValueOnce(first).mockResolvedValueOnce({ state: 'cancelled' })
    .mockResolvedValueOnce(second).mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ state: 'undone' }).mockResolvedValueOnce(first);
  await open();
  expect(host.textContent).toContain('foundry.skin.doctor.replacement.installed');
  expect(host.textContent).toContain(first.replacement.name);
  expect(host.querySelector('img')?.getAttribute('src')).toBe(first.replacement.thumbnailUrl);
  await click('both');
  await click('replace');
  expect(loadMods).not.toHaveBeenCalled();
  expect(host.textContent).toContain(first.replacement.name);
  await click('replace');
  expect(skinDoctor).toHaveBeenCalledWith(expect.objectContaining({
    action: 'modelInstall', expected: first.hash, part: 'both',
  }));
  expect(host.textContent).not.toContain(first.replacement.name);
  expect(host.textContent).toContain(second.replacement.name);
  expect(host.querySelector('img')?.getAttribute('src')).toBe(second.replacement.thumbnailUrl);
  await click('modelUndo');
  expect(skinDoctor).toHaveBeenCalledWith(expect.objectContaining({ action: 'modelUndo', expected: second.hash }));
  expect(host.textContent).toContain(first.replacement.name);
  expect(host.textContent).not.toContain(second.replacement.name);
  expect(loadMods).toHaveBeenCalledTimes(2);
});

it('removes a superseded image on conflict and supports older installs with no picture', async () => {
  skinDoctor.mockResolvedValueOnce(first).mockResolvedValueOnce({ state: 'conflict' })
    .mockResolvedValueOnce({ state: 'installed', hash: second.hash });
  await open();
  await click('replace');
  expect(host.querySelector('img')).toBeNull();
  expect(host.textContent).not.toContain(first.replacement.name);
  expect(button('modelInstall')?.disabled).toBe(true);
  expect(button('modelUndo')).toBeUndefined();
  await click('retry');
  expect(host.querySelector('img')).toBeNull();
  expect(button('replace')?.disabled).toBe(false);
  expect(button('modelUndo')).toBeDefined();
});
