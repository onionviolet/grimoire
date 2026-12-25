// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Installed from './Installed';
import { LaunchPreflightHost } from '../components/launch/LaunchPreflightHost';
import { ConfirmProvider } from '../components/common/confirm';
import { ToastStack } from '../components/common/ToastStack';
import { useAppStore } from '../stores/appStore';
import { useLaunchPreflightStore } from '../stores/launchPreflightStore';
import { useToastStore } from '../stores/toastStore';
import { installFakeElectron, makeLibrary, realCatalogT, type FakeLibrary } from '../test/fakeMain';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({ t: realCatalogT, i18n: { language: 'en' } }),
}));
// Layout-only fake: jsdom has no geometry, so the virtual window would render zero rows. Every entry renders through the real renderEntry.
vi.mock('../components/installed/InstalledVirtualGrid', () => ({
  InstalledVirtualGrid: ({ entries, renderEntry, getEntryKey }: { entries: Array<{ key: string }>; renderEntry: (e: unknown, c: boolean) => unknown; getEntryKey?: (e: unknown) => string }) =>
    <div data-testid="grid">{entries.map((e) => <div key={getEntryKey ? getEntryKey(e) : e.key}>{renderEntry(e, true) as never}</div>)}</div>,
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

describe('Installed solo start in the real components', () => {
  let host: HTMLDivElement; let root: Root; let lib: FakeLibrary;
  beforeEach(async () => {
    lib = makeLibrary([['A', true], ['B', true], ['C', false]]);
    installFakeElectron(lib);
    useAppStore.setState({ mods: lib.mods.map((m) => ({ ...m })), modsLoaded: true, modsError: null, soloRestore: null });
    useLaunchPreflightStore.setState({ review: null, settle: null });
    useToastStore.setState({ toasts: [] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root.render(<MemoryRouter><ConfirmProvider><LaunchPreflightHost /><ToastStack /><Installed /></ConfirmProvider></MemoryRouter>));
    await flush();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  it('leaves grouped cards for Table without losing collapsed lists', async () => {
    const key = 'installedListView';
    const previous = localStorage.getItem(key);
    const layout = localStorage.getItem('installedLayout');
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
    try {
      localStorage.setItem(key, JSON.stringify({ view: 'lists', collapsed: ['saved'] }));
      await act(async () => root.render(null));
      await act(async () => root.render(<MemoryRouter><ConfirmProvider><Installed /></ConfirmProvider></MemoryRouter>));
      await flush();
      await click(document.querySelector('button[title="Options"]'));
      await click(all('button').find(button => button.textContent?.trim() === 'Table'));
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ view: 'all', collapsed: ['saved'] });
    } finally {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
      if (layout === null) localStorage.removeItem('installedLayout');
      else localStorage.setItem('installedLayout', layout);
      window.matchMedia = original;
    }
  });

  const click = async (el: Element | undefined | null) => { expect(el, 'element to click').toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 40)); }); };
  const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
  const withText = (sel: string, re: RegExp) => all(sel).find((el) => re.test((el.getAttribute('aria-label') ?? '') + ' ' + (el.textContent ?? '')));
  const dialogText = () => (document.querySelector('[role="dialog"]')?.textContent ?? '');
  const toastText = () => useToastStore.getState().toasts.map((t) => t.message).join(' || ');
  const enabled = () => lib.mods.filter((m) => m.enabled).map((m) => m.id).sort();
  const soloVia = async (name: string) => {
    const trigger = withText('button', new RegExp(`More actions for ${name}\\s*$`));
    expect(trigger, 'More actions trigger').toBeTruthy();
    await act(async () => { trigger!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, cancelable: true })); await new Promise((r) => setTimeout(r, 40)); });
    if (!document.querySelector('[role="menu"]')) console.log('NO MENU AFTER POINTERDOWN; roles:', all('[role]').map((e) => e.getAttribute('role')).join(','));
    await click(withText('[role="menuitem"]', /only this mod/i));
  };
  const rerenderFromLibrary = async () => { await act(async () => { useAppStore.setState({ mods: lib.mods.map((m) => ({ ...m })) }); }); await flush(); };

  it('solo then Disable of that mod: explains why nothing started, 0 launches, prior set kept and restorable', async () => {
    lib.flagged = new Set(['A']);                             // A is the chosen mod and the detector confirms it broken, so the review opens before any launch
    await soloVia('Mod A');
    expect(enabled()).toEqual(['A']);                         // solo disabled B
    expect(dialogText()).toContain('Mod A');                  // the review names the chosen mod
    expect(lib.launchCalls).toBe(0);
    const disable = withText('[role="dialog"] button', /Disable/);
    await click(disable);                                     // the player disables the very mod they chose
    expect(lib.disabled).toEqual(['A']);
    expect(lib.launchCalls).toBe(0);                          // nothing started
    expect(lib.starts).toBe(0);
    expect(toastText()).toMatch(/no longer enabled|not launched/i);   // the UI says why
    expect(toastText()).toContain('Mod A');
    expect(useAppStore.getState().soloRestore?.keys.length).toBe(2);  // prior selection (A and B) kept
    const restore = withText('button', /Restore mods/i);
    expect(restore, 'Restore mods control stays visible').toBeTruthy();
    await click(restore);
    expect(enabled()).toEqual(['A', 'B']);                    // restores exactly the prior set, not C
    expect(lib.launchCalls).toBe(0);
  });

  it('solo Cancel on the review: the dialog closes with a message, 0 launches, Restore mods returns the prior set', async () => {
    lib.flagged = new Set(['A']);
    await soloVia('Mod A');
    await click(withText('[role="dialog"] button', /^\s*Cancel\s*$/));
    expect(useLaunchPreflightStore.getState().review).toBeNull();
    expect(toastText()).toMatch(/Launch cancelled/);          // not a silent close
    expect(lib.launchCalls).toBe(0);
    expect(enabled()).toEqual(['A']);
    await click(withText('button', /Restore mods/i));
    expect(enabled()).toEqual(['A', 'B']);
  });

  it('solo while a vanilla stash is pending: refuses with a reason, changes nothing, 0 launches', async () => {
    lib.parked = ['C'];                                       // a stash is waiting (getVanillaStashStatus reports active)
    await soloVia('Mod A');
    expect(toastText()).toMatch(/vanilla stash is waiting/i);
    expect(enabled()).toEqual(['A', 'B']);                    // nothing was disabled
    expect(useAppStore.getState().soloRestore).toBeNull();
    expect(lib.launchCalls).toBe(0);
  });

  it('the corrected choice (solo on another mod) launches exactly once with only that mod', async () => {
    lib.flagged = new Set(['A']);
    await soloVia('Mod A');
    await click(withText('[role="dialog"] button', /Disable/));
    await click(withText('button', /Restore mods/i));
    expect(lib.launchCalls).toBe(0);
    await rerenderFromLibrary();
    await soloVia('Mod B');
    expect(lib.launchCalls).toBe(1);
    expect(lib.starts).toBe(1);
    expect(lib.startedWith).toEqual(['B']);
  });
});
