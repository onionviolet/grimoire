import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mod } from '../types/mod';
import * as api from '../lib/api';
import { launchWithRecovery } from '../lib/launchRecovery';
import { confirmSoloSet, freshModsScan, soloSetProblem } from '../lib/soloLaunch';
import { modRestoreKey } from '../lib/soloRestore';
import { invalidateModsReads, useAppStore } from './appStore';

vi.mock('../i18n', () => ({ applyLanguagePreference: vi.fn() }));
vi.mock('../lib/api', () => ({ applyModToggleBatch: vi.fn(), getMods: vi.fn() }));

/**
 * "Start with only this mod" without the UI: the real appStore (soloMod, restoreSoloMods, loadMods), the real freshModsScan/confirmSoloSet and the real
 * launchWithRecovery, over a disposable in-memory library. The fake launcher counts starts and, like the main process, refuses a flagged mod.
 */
const refusal = () => new Error("Error invoking remote method 'launch-modded': Error: LAUNCH_PREFLIGHT_REQUIRED: Review the mods flagged before launch.");
const keyOf = (name: string) => modRestoreKey({ name, size: 1 } as Mod);

type World = ReturnType<typeof makeWorld>;
function makeWorld() {
  const enabled = new Set(['U', 'S1', 'S2']);          // the player's prior selection
  const w = {
    enabled, starts: 0, scanFails: false, supersedeOnScan: false, flagged: new Set(['S2']),
    list: (): Mod[] => ['U', 'S1', 'S2'].map((id) => ({ id, name: id, fileName: `${id}.vpk`, path: `/addons/${id}.vpk`, metaKey: `${id}.vpk`, enabled: enabled.has(id), priority: 1, size: 1, installedAt: '2026-01-01T00:00:00Z' }) as Mod),
    launch: async () => {
      if ([...enabled].some((id) => w.flagged.has(id))) throw refusal();
      w.starts++;
    },
    // The review's "Disable" button: disables the flagged mod through the main process, without touching the store.
    review: async () => { for (const id of w.flagged) enabled.delete(id); return true; },
  };
  return w;
}
function wire(w: World) {
  vi.mocked(api.getMods).mockImplementation(async () => {
    if (w.supersedeOnScan) invalidateModsReads();    // a newer mutation lands while the scan runs
    if (w.scanFails) throw new Error('EBUSY: scan failed');
    return w.list();
  });
  vi.mocked(api.applyModToggleBatch).mockImplementation(async (enable: string[], disable: string[]) => {
    for (const id of enable) w.enabled.add(id);
    for (const id of disable) w.enabled.delete(id);
    return { mods: w.list(), failures: [] };
  });
}
/** Solo the chosen keys, then run the same launch step the Installed page runs. Returns the outcome and the first message. */
async function soloStart(w: World, chosen: string[], ids: string[] = chosen) {
  const keys = chosen.map(keyOf);
  void ids;
  const result = await useAppStore.getState().soloMod(keys, chosen.join('+'));
  expect(result.applied).toBe(true);
  let message: string | null = null;
  const outcome = await launchWithRecovery(w.launch, w.review, {
    verify: async () => { const p = await confirmSoloSet(keys); return p ? p.kind : null; },
    onUnconfirmed: (m) => { message = m; },
  });
  return { outcome, message };
}

describe('solo launch recovery on a disposable library', () => {
  let w: World;
  beforeEach(async () => {
    w = makeWorld();
    vi.mocked(api.getMods).mockReset();
    vi.mocked(api.applyModToggleBatch).mockReset();
    wire(w);
    useAppStore.setState({ mods: w.list(), modsError: null, modsNotice: null, modsLoaded: true, soloRestore: null });
  });

  it('a clean solo choice starts exactly once with only that mod, and Restore gives back the prior set', async () => {
    const r = await soloStart(w, ['S1']);
    expect(r.outcome).toBe('launched');
    expect(w.starts).toBe(1);
    expect([...w.enabled]).toEqual(['S1']);
    await freshModsScan();
    expect(await useAppStore.getState().restoreSoloMods()).toEqual({ failures: 0 });
    expect([...w.enabled].sort()).toEqual(['S1', 'S2', 'U']);
  });

  it('Disable of the chosen (flagged) mod gives 0 starts, then Restore gives back the prior set including that mod', async () => {
    const r = await soloStart(w, ['S2']);
    expect(r.outcome).toBe('unconfirmed');
    expect(r.message).toBe('empty');
    expect(w.starts).toBe(0);
    expect(useAppStore.getState().soloRestore?.keys.length).toBe(3);
    expect(await useAppStore.getState().restoreSoloMods()).toEqual({ failures: 0 }); // freshModsScan inside confirmSoloSet already synced the store
    expect([...w.enabled].sort()).toEqual(['S1', 'S2', 'U']);
  });

  it('a failed scan after Disable gives 0 starts and keeps the prior-set snapshot; once the list loads, the retry starts the remaining chosen mod once', async () => {
    w.scanFails = true;
    const first = await soloStart(w, ['S1', 'S2']);          // group: S2 is disabled by the review, S1 remains
    expect(first.outcome).toBe('unconfirmed');
    expect(first.message).toBe('scan');
    expect(w.starts).toBe(0);
    expect(useAppStore.getState().soloRestore?.keys.length).toBe(3);
    w.scanFails = false;                                      // Retry check after the list loads
    const keys = ['S1', 'S2'].map(keyOf);
    const retry = await launchWithRecovery(w.launch, w.review, { verify: async () => { const p = await confirmSoloSet(keys); return p ? p.kind : null; } });
    expect(retry).toBe('launched');
    expect(w.starts).toBe(1);
    expect([...w.enabled]).toEqual(['S1']);
  });

  it('a superseded scan (generation bumped, no modsError) cannot hide the disabled mod: 0 starts, and Restore returns the right set', async () => {
    w.supersedeOnScan = true;
    await soloStart(w, ['S2']).then((r) => { expect(r.outcome).toBe('unconfirmed'); });
    expect(w.starts).toBe(0);
    // Why the store's own loadMods cannot be trusted for this decision: the superseded scan is dropped, the list is kept, and there is no error.
    const before = useAppStore.getState().mods;
    await useAppStore.getState().loadMods({ force: true });
    expect(useAppStore.getState().modsError).toBeNull();
    expect(useAppStore.getState().mods).toBe(before);
    expect(await useAppStore.getState().restoreSoloMods()).toEqual({ failures: 0 });
    expect([...w.enabled].sort()).toEqual(['S1', 'S2', 'U']);
  });

  it('an extra enabled mod in the fresh scan blocks the start and names it', async () => {
    const mods = w.list().map((m) => (m.id === 'U' ? { ...m, enabled: true } : { ...m, enabled: m.id === 'S1' }));
    expect(soloSetProblem(mods, ['S1'].map(keyOf))).toEqual({ kind: 'extra', names: ['U'] });
    expect(soloSetProblem(mods.map((m) => ({ ...m, enabled: false })), ['S1'].map(keyOf))).toEqual({ kind: 'empty' });
    expect(soloSetProblem(mods.map((m) => ({ ...m, enabled: m.id === 'S1' })), ['S1'].map(keyOf))).toBeNull();
  });
});
