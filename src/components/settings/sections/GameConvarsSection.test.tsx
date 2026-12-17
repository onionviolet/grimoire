// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PerformanceConfigStatus } from '../../../types/electron';
import GameConvarsSection from './GameConvarsSection';

const mocks = vi.hoisted(() => ({
  status: null as unknown as PerformanceConfigStatus,
  availability: null as Record<string, string> | null,
  clear: vi.fn(),
  setHud: vi.fn(),
}));
vi.mock('../../../lib/api', () => ({
  getPerformanceConfigStatus: async () => mocks.status,
  getGameConvarAvailability: async () => mocks.availability,
  clearPerformanceConvars: mocks.clear,
  setPerformanceHudConvars: mocks.setHud,
  setPerformanceAdvancedConvars: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => (options && 'value' in options ? `${key} ${options.value}` : key) }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = (value: string | null) => ({ value, origin: value === null ? 'game-default' : 'user-override', gameDefault: null, engineDefault: null });

describe('settings the game no longer has', () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = async () => {
    await act(async () => root.render(<MemoryRouter><GameConvarsSection /></MemoryRouter>));
    await act(async () => {});
  };
  const labels = (scope: ParentNode) => [...scope.querySelectorAll('span.text-sm.font-medium, label')].map((node) => node.textContent);
  const label = (key: string) => `settings.gameConvars.controls.${key}.label`;

  beforeEach(() => {
    mocks.clear.mockReset().mockResolvedValue({ state: 'applied', message: 'removed' });
    mocks.status = {
      state: 'applied',
      convarStates: {
        citadel_unit_status_use_v2: state('true'),
        citadel_unit_status_use_new: state(null),
        citadel_unit_status_allies_see_thru_walls: state(null),
        minimap_update_rate_hz: state(null),
      },
    } as unknown as PerformanceConfigStatus;
    mocks.availability = {
      citadel_unit_status_use_v2: 'missing',
      citadel_unit_status_use_new: 'missing',
      citadel_unit_status_allies_see_thru_walls: 'client',
      minimap_update_rate_hz: 'server',
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it('moves them into a folded group and keeps the working ones in place', async () => {
    await render();
    const group = host.querySelector('details')!;
    expect(group.querySelector('summary')!.textContent).toBe('settings.gameConvars.gone.title');
    expect(labels(group)).toEqual([label('citadel_unit_status_use_v2'), label('citadel_unit_status_use_new')]);
    const outside = [...host.children[0].children].filter((child) => child !== group);
    expect(outside.flatMap(labels)).toContain(label('citadel_unit_status_allies_see_thru_walls'));
    expect(outside.flatMap(labels)).not.toContain(label('citadel_unit_status_use_v2'));
    // Nothing in the group can be switched on.
    expect(group.querySelectorAll('[role="switch"], input[type="range"], select')).toHaveLength(0);
    expect(group.textContent).toContain('settings.gameConvars.gone.written true');
  });

  it('can still remove a line Grimoire wrote for a missing setting', async () => {
    await render();
    const resets = [...host.querySelectorAll<HTMLButtonElement>('details button[aria-label]')];
    expect(resets.map((button) => button.disabled)).toEqual([false, true]);
    await act(async () => resets[0].click());
    const apply = [...host.querySelectorAll('button')].find((button) => button.textContent === 'settings.gameConvars.pending.apply')!;
    await act(async () => apply.click());
    expect(mocks.clear).toHaveBeenCalledWith(['citadel_unit_status_use_v2']);
  });

  it('says when only the server code has a setting', async () => {
    await render();
    expect(host.textContent).toContain('settings.gameConvars.serverOnly');
  });

  it('shows everything as before when the game files cannot be read', async () => {
    mocks.availability = null;
    await render();
    expect(host.querySelector('details')).toBeNull();
    expect(labels(host)).toContain(label('citadel_unit_status_use_v2'));
    expect(host.textContent).not.toContain('settings.gameConvars.serverOnly');
  });
});
