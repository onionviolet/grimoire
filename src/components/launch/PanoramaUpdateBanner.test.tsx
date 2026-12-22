// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanoramaUpdateBanner } from './PanoramaUpdateBanner';
import { LaunchPreflightHost } from './LaunchPreflightHost';
import { useAppStore } from '../../stores/appStore';
import { useLaunchPreflightStore } from '../../stores/launchPreflightStore';
import { realCatalogT } from '../../test/fakeMain';
import type { PanoramaUpdateNotice } from '../../types/launchPreflight';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: realCatalogT, i18n: { language: 'en' } }),
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('PanoramaUpdateBanner', () => {
  let host: HTMLDivElement;
  let root: Root;
  let notice: PanoramaUpdateNotice | null;
  const disableMod = vi.fn(async () => ({}));
  const launchModded = vi.fn();

  const render = async () => {
    root = createRoot(host);
    await act(async () => root.render(<MemoryRouter><LaunchPreflightHost /><PanoramaUpdateBanner /></MemoryRouter>));
  };
  const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });
  const click = (el: HTMLElement | null | undefined) => act(async () => { expect(el).toBeTruthy(); el!.click(); });
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text);
  const hideButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Hide until the next game update"]');

  beforeEach(async () => {
    localStorage.clear();
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.append(host);
    notice = { build: 'b1', mods: [{ modId: 'h', modName: 'Clean HUD' }] };
    window.electronAPI = {
      getPanoramaUpdateNotice: async () => notice,
      getLaunchPreflight: async () => ({ crashSuspects: [], brokenDependencies: [], unverified: [], patchRisks: [
        { key: 'k', modId: 'h', modName: 'Clean HUD', panoramaPaths: ['panorama/layout/hud.vxml_c'], vdataPaths: [], missingPaths: [] },
        { key: 'o', modId: 'other', modName: 'Unrelated', panoramaPaths: [], vdataPaths: ['scripts/abilities.vdata_c'], missingPaths: [] }] }),
      getMods: async () => [],
      disableMod,
      launchModded,
    } as unknown as Window['electronAPI'];
    useAppStore.setState({ mods: [], modsLoaded: true, settings: { deadlockPath: 'X:/game', devMode: false } as never });
    useLaunchPreflightStore.setState({ review: null, settle: null });
    await render();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('names the mods, and appears when an update lands while the app is open', async () => {
    expect(host.textContent).toContain('Clean HUD');
    notice = { build: 'b1', mods: [] };
    await focus();
    expect(host.textContent).toBe('');
    notice = { build: 'b2', mods: [{ modId: 'h', modName: 'Clean HUD' }, { modId: 'm', modName: 'Menu' }] };
    await focus();
    expect(host.textContent).toContain('2 HUD or menu mods may be broken: Clean HUD, Menu');
  });

  it('stays hidden across restarts for this build, but not for a new mod or the next build', async () => {
    await click(hideButton());
    expect(host.textContent).toBe('');
    await act(async () => root.unmount());
    await render();
    expect(host.textContent).toBe('');
    notice = { build: 'b1', mods: [{ modId: 'h', modName: 'Clean HUD' }, { modId: 'm', modName: 'Menu' }] };
    await focus();
    expect(host.textContent).toContain('may be broken: Menu');
    notice = { build: 'b2', mods: [{ modId: 'h', modName: 'Clean HUD' }] };
    await focus();
    expect(host.textContent).toContain('Clean HUD');
  });

  it('reviews and disables without launching the game', async () => {
    await click(button('Review'));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('panorama/layout/hud.vxml_c');
    expect(dialog?.textContent).not.toContain('Unrelated');
    expect(button('Launch anyway')).toBeUndefined();
    await click(button('Disable it'));
    expect(disableMod.mock.calls).toEqual([['h']]);
    expect(launchModded).not.toHaveBeenCalled();
    expect(useLaunchPreflightStore.getState().review).toBeNull();
  });
});
