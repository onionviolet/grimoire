import { vi } from 'vitest';
import en from '../locales/en/translation.json';
import type { Mod } from '../types/mod';

/** react-i18next stand-in that resolves keys against the REAL English catalog (plural suffixes and {{vars}} included), so the tests read the wording a player reads. */
export function realCatalogT(key: string, options?: Record<string, unknown>): string {
  const opts = options ?? {};
  const find = (k: string): unknown => k.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), en);
  const count = typeof opts.count === 'number' ? opts.count : undefined;
  let value = count !== undefined ? find(`${key}_${count === 1 ? 'one' : 'other'}`) : undefined;
  if (typeof value !== 'string') value = find(key);
  if (typeof value !== 'string') value = typeof opts.defaultValue === 'string' ? opts.defaultValue : key;
  return (value as string).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts[name] ?? ''));
}

const refusal = () => new Error("Error invoking remote method 'launch-modded': Error: LAUNCH_PREFLIGHT_REQUIRED: Review the mods flagged before launch, then launch again.");

export interface FakeLibrary {
  mods: Mod[];
  parked: string[];            // ids parked by a vanilla stash (not enabled until the launch restores them)
  flagged: Set<string>;        // ids the (fake) detector confirms as broken while enabled
  launchCalls: number;         // every launchModded IPC call
  starts: number;              // game starts the fake launcher actually made
  startedWith: string[];       // enabled ids at the last start
  disabled: string[];          // ids disabled through disableMod (the review's Disable)
  scanFailsAfterDisable: boolean;
}

export function makeMod(id: string, enabled: boolean): Mod {
  return { id, name: `Mod ${id}`, fileName: `${id}.vpk`, path: `/addons/${id}.vpk`, metaKey: `${id}.vpk`, enabled, priority: 1, size: 100 + id.charCodeAt(0), installedAt: '2026-01-01T00:00:00Z', sha256: `sha-${id}` } as Mod;
}

export function makeLibrary(ids: Array<[string, boolean]>, flagged: string[] = []): FakeLibrary {
  return { mods: ids.map(([id, on]) => makeMod(id, on)), parked: [], flagged: new Set(flagged), launchCalls: 0, starts: 0, startedWith: [], disabled: [], scanFailsAfterDisable: false };
}

const enabledIds = (lib: FakeLibrary) => lib.mods.filter((mod) => mod.enabled).map((mod) => mod.id);
const setEnabled = (lib: FakeLibrary, id: string, on: boolean) => { lib.mods = lib.mods.map((mod) => (mod.id === id ? { ...mod, enabled: on } : mod)); };

/** The preload/IPC/main boundary, faked: counts launchModded calls and starts, restores a parked stash inside launchModded AFTER the first gate, then refuses a flagged set like the main-process recheck. */
export function installFakeElectron(lib: FakeLibrary): void {
  const review = () => ({
    crashSuspects: [], patchRisks: [], unverified: [],
    brokenDependencies: lib.mods.filter((mod) => mod.enabled && lib.flagged.has(mod.id)).map((mod) => ({
      modId: mod.id, modName: mod.name, entry: 'panorama/layout/hud/hud.vxml', missing: 'panorama/styles/ability_property_icons.vcss',
    })),
  });
  const named: Record<string, unknown> = {
    getMods: async () => {
      if (lib.scanFailsAfterDisable && lib.disabled.length > 0) throw new Error('EBUSY: scan failed');
      return lib.mods.map((mod) => ({ ...mod }));
    },
    getLaunchPreflight: async () => review(),
    acknowledgeLaunchPreflight: async () => review(),
    disableMod: async (id: string) => { lib.disabled.push(id); setEnabled(lib, id, false); return lib.mods.find((mod) => mod.id === id); },
    applyModToggleBatch: async (enable: string[], disable: string[]) => {
      for (const id of enable) setEnabled(lib, id, true);
      for (const id of disable) setEnabled(lib, id, false);
      return { mods: lib.mods.map((mod) => ({ ...mod })), failures: [] };
    },
    launchModded: async () => {
      lib.launchCalls++;
      for (const id of lib.parked) setEnabled(lib, id, true);   // the stash restore happens inside launchModded, after the renderer's and the handler's first gate
      lib.parked = [];
      if (enabledIds(lib).some((id) => lib.flagged.has(id))) throw refusal();
      lib.starts++;
      lib.startedWith = enabledIds(lib);
    },
    getVanillaStashStatus: async () => ({ active: lib.parked.length > 0 }),
    restoreVanillaStash: async () => { for (const id of lib.parked) setEnabled(lib, id, true); lib.parked = []; return { restored: 0, failed: [], skipped: 0 }; },
    getProfiles: async () => [],
    getDownloadQueue: async () => [],
    getCurrentDownload: async () => null,
    getGameRunningStatus: async () => ({ running: false, lockedModIds: [] }),
    getSettings: async () => ({ deadlockPath: 'X:/fake-game-not-real', devMode: false }),
  };
  const callable = (path: string): unknown => new Proxy(function () {}, {
    get: (_t, prop: string) => (prop === 'then' ? undefined : callable(`${path}.${prop}`)),
    apply: () => (/(^|\.)on[A-Z]/.test(path) ? () => {} : Promise.resolve(undefined)),
  });
  const api = new Proxy({} as Record<string, unknown>, {
    get: (_t, prop: string) => (prop in named ? vi.fn(named[prop] as (...a: unknown[]) => unknown) : callable(prop)),
  });
  (globalThis as unknown as { electronAPI: unknown }).electronAPI = api;
  (window as unknown as { electronAPI: unknown }).electronAPI = api;
}
