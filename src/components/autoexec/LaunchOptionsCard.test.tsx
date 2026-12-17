// @vitest-environment jsdom

import '../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SteamLaunchOptionsStatus } from '../../types/electron';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  settings: { steamLaunchOptions: '+con_logfile qollock_console.log', steamLaunchOptionsManaged: true } as Record<string, unknown>,
  status: null as unknown,
  setSettings: vi.fn(async (_patch: Record<string, unknown>) => ({})),
}));

vi.mock('../../lib/api', () => ({
  getSettings: async () => h.settings,
  setSettings: h.setSettings,
}));

import LaunchOptionsCard from './LaunchOptionsCard';

const STEAM = '+closecaption true +con_logfile qollock_console.log -condebug';

function status(patch: Partial<SteamLaunchOptionsStatus>): SteamLaunchOptionsStatus {
  return { available: true, configPath: 'x', currentValue: STEAM, steamRunning: false, sync: 'steam-changed', ...patch };
}

describe('LaunchOptionsCard Steam change state', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    h.setSettings.mockClear();
    h.status = status({});
    (window as unknown as { electronAPI: unknown }).electronAPI = { getSteamLaunchOptionsStatus: async () => h.status };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function render() {
    await act(async () => { root.render(<LaunchOptionsCard />); });
  }

  it('says Steam differs and never promises an overwrite', async () => {
    await render();
    expect(host.textContent).toContain('leave Steam\'s as they are');
    expect(host.textContent).not.toMatch(/overwrite/i);
    expect(host.textContent).toContain(STEAM);
  });

  it('adopts the Steam value on one click', async () => {
    await render();
    const button = [...host.querySelectorAll('button')].find(b => b.textContent?.includes("Use Steam's options"));
    expect(button).toBeTruthy();
    await act(async () => { button!.click(); });
    expect(h.setSettings).toHaveBeenCalledWith({
      steamLaunchOptions: STEAM,
      steamLaunchOptionsManaged: true,
      steamLaunchOptionsBaseline: STEAM,
    });
  });

  it('offers no adopt button when the saved options will be applied', async () => {
    h.status = status({ sync: 'will-apply' });
    await render();
    expect(host.textContent).toContain('go into Steam the next time');
    expect(host.textContent).not.toContain("Use Steam's options");
  });
});
