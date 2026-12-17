// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Sidebar from './Sidebar';
import { LaunchPreflightHost } from './launch/LaunchPreflightHost';
import { useAppStore } from '../stores/appStore';
import { useLaunchPreflightStore } from '../stores/launchPreflightStore';
import { installFakeElectron, makeLibrary, realCatalogT, type FakeLibrary } from '../test/fakeMain';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({ t: realCatalogT, i18n: { language: 'en' } }),
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const buttons = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button')];
const byText = (host: HTMLElement, text: string) => buttons(host).find((b) => (b.textContent ?? '').trim().startsWith(text));

describe('Sidebar Start in the real components (fake IPC boundary, fake launcher)', () => {
  let host: HTMLDivElement; let root: Root; let lib: FakeLibrary;
  beforeEach(async () => {
    lib = makeLibrary([['U', false], ['S1', false], ['S2', false]], ['S2']);
    lib.parked = ['U', 'S1', 'S2'];                       // every mod is parked by a vanilla stash; the restore will bring S2 back after the first gate
    installFakeElectron(lib);
    useAppStore.setState({ mods: lib.mods.map((m) => ({ ...m })), modsLoaded: true, modsError: null, settings: { deadlockPath: 'X:/fake-game-not-real', devMode: false } as never });
    useLaunchPreflightStore.setState({ review: null, settle: null });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root.render(<MemoryRouter><LaunchPreflightHost /><Sidebar /></MemoryRouter>));
    await flush();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  const click = async (el: Element | undefined | null) => { expect(el, 'element to click').toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 40)); }); };
  const dialog = () => document.querySelector('[role="dialog"]');
  const enabled = () => lib.mods.filter((m) => m.enabled).map((m) => m.id).sort();

  it('first Start click: a conflict that only appears after the stash restore opens the review, naming mod and file, with 0 starts', async () => {
    await click(byText(host, 'Launch Modded'));
    expect(dialog(), 'review dialog is open').toBeTruthy();
    expect(dialog()!.textContent).toContain('Mod S2');
    expect(dialog()!.textContent).toContain('ability_property_icons.vcss');
    expect(lib.starts).toBe(0);                      // the game never started
    expect(lib.launchCalls).toBe(1);                 // one IPC call, refused by the main-process recheck after the restore
    expect(byText(host, 'Launch Modded')?.disabled).toBe(true);   // still busy while the review is open
  });

  it('Cancel on that review: 0 starts, says so, mods stay as restored, Start is usable again', async () => {
    await click(byText(host, 'Launch Modded'));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /^Cancel$/.test((b.textContent ?? '').trim())));
    expect(useLaunchPreflightStore.getState().review).toBeNull();   // closed (the dialog node lingers for its exit animation)
    expect(lib.starts).toBe(0);
    expect(lib.launchCalls).toBe(1);
    expect(host.textContent).toMatch(/Launch cancelled\. The mods restored from your vanilla stash stay enabled/);   // the Sidebar shows its own inline toast
    expect(enabled()).toEqual(['S1', 'S2', 'U']);
    expect(byText(host, 'Launch Modded')?.disabled).toBe(false);
  });

  it('the corrected choice (Disable) launches exactly once more with the conflict removed', async () => {
    await click(byText(host, 'Launch Modded'));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Disable/.test(b.textContent ?? '')));
    expect(lib.disabled).toEqual(['S2']);
    expect(lib.launchCalls).toBe(2);
    expect(lib.starts).toBe(1);
    expect([...lib.startedWith].sort()).toEqual(['S1', 'U']);
  });
});
