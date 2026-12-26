// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ForgeReferenceFit from './ForgeReferenceFit';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const forge = vi.fn(), select = vi.fn();
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const click = async (key: string) => act(async () => {
  const button = Array.from(document.querySelectorAll('button')).find(el =>
    el.textContent === 'foundry.skin.doctor.referenceFit.' + key);
  expect(button, key).toBeDefined();
  button!.click();
});
beforeEach(async () => {
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { forge } });
  await act(async () => root.render(<ForgeReferenceFit file="base.glb" dirty={false} select={select} />));
  await click('title');
  forge.mockResolvedValueOnce({ referenceImage: 'a' }).mockResolvedValueOnce({ referenceImage: 'b' });
  await click('front');
  await click('side');
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  forge.mockReset();
  select.mockReset();
  Reflect.deleteProperty(window, 'electronAPI');
});

it('keeps the starting outfit on a rejected trial and opens the improved copy on retry', async () => {
  const referenceFit = { improved: false, before: { front: .5, side: .6, check: .75 },
    after: { front: .8, side: .8, check: .65 }, iterations: 3 };
  forge.mockResolvedValueOnce({ referenceImage: 'c' }).mockResolvedValueOnce({ referenceFit });
  await click('check');
  await click('run');
  expect(forge).toHaveBeenLastCalledWith({ action: 'referenceFit', file: 'base.glb', front: 'a', side: 'b', check: 'c' });
  expect(document.body.textContent).toContain('65.0%');
  expect(select).not.toHaveBeenCalled();
  await click('remove');
  expect(document.body.textContent).not.toContain('65.0%');
  forge.mockResolvedValueOnce({ file: 'Fit-copy.glb', referenceFit: { ...referenceFit, improved: true } });
  await click('run');
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ file: 'Fit-copy.glb' }));
  await click('compare');
  expect(document.querySelector('[role=dialog]')).toBeNull();
});

it('supports cancellation, retains images and reports a failed retry', async () => {
  let finish!: (value: unknown) => void;
  forge.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('run');
  forge.mockResolvedValueOnce({ canceled: true });
  await click('cancel');
  expect(forge).toHaveBeenLastCalledWith({ action: 'cancelReferenceFit' });
  await act(async () => finish({ canceled: true }));
  expect(document.body.textContent).toContain('referenceFit.canceled');
  forge.mockRejectedValueOnce(new Error('fitModel'));
  await click('run');
  expect(document.body.textContent).toContain('referenceFit.fitModel');
  expect(select).not.toHaveBeenCalled();
});
