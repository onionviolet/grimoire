import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api', () => ({ getLaunchPreflight: vi.fn() }));

import { getLaunchPreflight } from '../lib/api';
import { confirmModdedLaunch, useLaunchPreflightStore } from './launchPreflightStore';

const crash = { id: 'c', modId: 'm', modName: 'Mod', entry: 'panorama/layout/hud.vxml_c', crashedAt: 1, gameBuild: '1',
  attribution: 'last-known' as const, confirmed: false };

beforeEach(() => useLaunchPreflightStore.setState({ review: null, settle: null }));

describe('confirmModdedLaunch', () => {
  it('launches straight away when nothing is flagged', async () => {
    vi.mocked(getLaunchPreflight).mockResolvedValue({ crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] });
    await expect(confirmModdedLaunch()).resolves.toBe(true);
    expect(useLaunchPreflightStore.getState().review).toBeNull();
  });

  it('waits for the review dialog and follows its choice', async () => {
    vi.mocked(getLaunchPreflight).mockResolvedValue({ crashSuspects: [crash], patchRisks: [], brokenDependencies: [], unverified: [] });
    const pending = confirmModdedLaunch();
    await vi.waitFor(() => expect(useLaunchPreflightStore.getState().review).not.toBeNull());
    useLaunchPreflightStore.getState().close(false);
    await expect(pending).resolves.toBe(false);
  });

  it('cancels an earlier review when launch is clicked again', async () => {
    vi.mocked(getLaunchPreflight).mockResolvedValue({ crashSuspects: [crash], patchRisks: [], brokenDependencies: [], unverified: [] });
    const first = confirmModdedLaunch();
    await vi.waitFor(() => expect(useLaunchPreflightStore.getState().review).not.toBeNull());
    const second = confirmModdedLaunch();
    await expect(first).resolves.toBe(false);
    await vi.waitFor(() => expect(useLaunchPreflightStore.getState().settle).not.toBeNull());
    useLaunchPreflightStore.getState().close(true);
    await expect(second).resolves.toBe(true);
  });

  it('opens the dialog for an unverified-only review and does not launch unless the user chooses to', async () => {
    vi.mocked(getLaunchPreflight).mockResolvedValue({ crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [{ reason: 'build-unreadable' }] });
    const pending = confirmModdedLaunch();
    await vi.waitFor(() => expect(useLaunchPreflightStore.getState().review?.unverified).toHaveLength(1));
    useLaunchPreflightStore.getState().close(false);
    await expect(pending).resolves.toBe(false);
  });

  it('defers to the launch when the review itself fails', async () => {
    vi.mocked(getLaunchPreflight).mockRejectedValue(new Error('no path'));
    await expect(confirmModdedLaunch()).resolves.toBe(true);
  });
});
