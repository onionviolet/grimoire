// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import '../i18n';
import AppUpdateBanner from './AppUpdateBanner';

it('remembers only the dismissed Windows portable release across mounts', async () => {
  const el = document.createElement('div');
  let version = '1.2.3';
  const updater = {
    getInstallSource: async () => 'manual',
    getStatus: async () => ({ available: true, updateInfo: { version } }),
    onStatus: () => () => {},
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electronAPI', { platform: 'win32', updater });
  const root = createRoot(el);
  const mount = async (key: number) => { await act(async () => root.render(<AppUpdateBanner key={key} />)); };
  try {
    await mount(1);
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label]')!.click());
    await mount(2);
    expect(el.textContent).toBe('');
    version = '1.2.4';
    await mount(3);
    expect(el.textContent).toContain(version);
    vi.stubGlobal('electronAPI', { platform: 'darwin', updater });
    version = '1.2.3';
    await mount(4);
    expect(el.textContent).toContain(version);
  } finally {
    act(() => root.unmount());
    localStorage.removeItem('grimoire.portable.dismissedVersion');
    vi.unstubAllGlobals();
  }
});
