import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mod } from '../types/mod';

const api = vi.hoisted(() => ({ importCustomMods: vi.fn(), deleteMods: vi.fn(), getMods: vi.fn() }));
vi.mock('../lib/api', async (original) => ({ ...await original<typeof import('../lib/api')>(), ...api }));
vi.mock('../i18n', () => ({
  default: { changeLanguage: vi.fn(), t: (key: string) => key }, applyLanguagePreference: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('./toastStore', async (original) => ({ ...await original<typeof import('./toastStore')>(), showToast: toast }));
import { useAppStore } from './appStore';

const mod = (over: Partial<Mod> & { id: string }): Mod => ({
  name: 'Neon Haze', fileName: `${over.id}.vpk`, path: `/addons/${over.id}.vpk`, metaKey: `${over.id}.vpk`,
  enabled: false, priority: 1, size: 1, installedAt: '2026-12-01T00:00:00Z', localImport: true, sha256: over.id, ...over,
});
const importReplacing = (outgoing: Mod) => {
  const incoming = mod({ id: 'new' });
  useAppStore.setState({ mods: [outgoing] });
  api.importCustomMods.mockResolvedValue({
    mods: [outgoing, incoming],
    results: [{ vpkPath: 'n.vpk', ok: true, imported: 1, importedModIds: ['new'] }],
  });
  return useAppStore.getState().importCustomMods([{ vpkPath: 'n.vpk', name: 'Neon Haze', replaceModId: outgoing.id }]);
};

describe('replacing a local mod on import', () => {
  const swapMods = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ swapMods });
    api.deleteMods.mockResolvedValue({ skipped: [] });
  });

  it('swaps an enabled mod into place before deleting the old file', async () => {
    swapMods.mockResolvedValue('swapped');
    await importReplacing(mod({ id: 'old', enabled: true }));
    expect(api.importCustomMods.mock.calls[0][0]).toEqual([{ vpkPath: 'n.vpk', name: 'Neon Haze', keepDisabled: true }]);
    expect(swapMods).toHaveBeenCalledWith('sha:new', ['sha:old']);
    expect(api.deleteMods.mock.calls[0][0]).toEqual([{ id: 'old', size: 1, installedAt: '2026-12-01T00:00:00Z' }]);
    expect(useAppStore.getState().mods.map((m) => m.id)).toEqual(['new']);
    expect(toast).not.toHaveBeenCalled();
  });

  it.each(['blocked', 'cancelled', 'failed'])('keeps both files when the swap is %s', async (outcome) => {
    swapMods.mockResolvedValue(outcome);
    await importReplacing(mod({ id: 'old', enabled: true }));
    expect(api.deleteMods).not.toHaveBeenCalled();
    expect(useAppStore.getState().mods.map((m) => m.id)).toEqual(['old', 'new']);
    expect(toast).toHaveBeenCalledWith('installed.batchImport.replaceKept', expect.objectContaining({ tone: 'warning' }));
  });

  it('replaces a disabled mod without enabling anything', async () => {
    await importReplacing(mod({ id: 'old' }));
    expect(swapMods).not.toHaveBeenCalled();
    expect(useAppStore.getState().mods).toMatchObject([{ id: 'new', enabled: false }]);
  });
});
