// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MaintenanceSection from './MaintenanceSection';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (
      String(values?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => (
        String(values?.[name] ?? '')
      ))
    ),
    i18n: { resolvedLanguage: 'en', language: 'en' },
  }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe('MaintenanceSection', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    window.electronAPI = {
      getSyncStatus: vi.fn(async () => ({})),
      getPreviewCacheSize: vi.fn(async () => ({ bytes: 0 })),
      isSyncInProgress: vi.fn(async () => false),
      onSyncProgress: vi.fn(() => vi.fn()),
      getGameBananaFileServerDiagnostics: vi.fn(async () => ({
        status: 'healthy',
        availableServers: 13,
        totalServers: 13,
        needsProbe: true,
        testedServers: [],
      })),
      refreshGameBananaFileServerCache: vi.fn(),
      testGameBananaFileServers: vi.fn(),
      getCurrentDownload: vi.fn(async () => null),
      getGameBananaDownloadProxy: vi.fn(async () => ({ enabled: false, url: '', hasCredentials: false })),
      onDownloadQueueUpdated: vi.fn(() => vi.fn()),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('keeps cached counts visible through failure and retries without a wipe', async () => {
    const api = window.electronAPI;
    api.syncAllMods = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ success: true });
    vi.mocked(api.getSyncStatus).mockResolvedValue({ Mod: { lastSync: 1, count: 42 } });
    await act(async () => root.render(<MaintenanceSection />));
    const sync = () => [...host.querySelectorAll('button')].find(node => /Sync Database|settings.cache.retrySync/.test(node.textContent!))!;
    await act(async () => sync().click());
    expect(host.textContent).toContain('settings.cache.syncIncomplete');
    expect(host.textContent).toContain('42');
    await act(async () => sync().click());
    expect(api.syncAllMods).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain('settings.cache.syncIncomplete');
  });

  it('places download routing diagnostics before the storage caches', async () => {
    await act(async () => {
      root.render(<MaintenanceSection />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const content = host.textContent ?? '';
    expect(content.indexOf('Maintenance')).toBeGreaterThanOrEqual(0);
    expect(content.indexOf('Download servers')).toBeGreaterThan(content.indexOf('Maintenance'));
    expect(content.indexOf('Mod Database Cache')).toBeGreaterThan(content.indexOf('Download servers'));
    expect(content.indexOf('Local preview cache')).toBeGreaterThan(content.indexOf('Mod Database Cache'));
  });
});
