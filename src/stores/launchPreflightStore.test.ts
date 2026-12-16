import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api', () => ({ getLaunchPreflight: vi.fn() }));

import { getLaunchPreflight } from '../lib/api';
import { confirmModdedLaunch, prepareModdedLaunch, useLaunchPreflightStore } from './launchPreflightStore';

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

describe('prepareModdedLaunch', () => {
  const clear = { crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] };
  const risk = (modId: string) => ({ key: `key-${modId}`, modId, modName: modId, panoramaPaths: ['panorama/layout/a.vxml_c'], vdataPaths: [], missingPaths: [] });
  /** Reports the enabled skin until it is acknowledged, as the main process does. */
  const setup = () => {
    const state = { enabled: 'skin-a', acknowledged: new Set<string>() };
    vi.mocked(getLaunchPreflight).mockImplementation(async () => state.acknowledged.has(state.enabled)
      ? clear : { ...clear, patchRisks: [risk(state.enabled)] });
    const shuffle = vi.fn(async () => { state.enabled = 'skin-b'; });
    const answer = async (modId: string, launch: boolean) => {
      await vi.waitFor(() => expect(useLaunchPreflightStore.getState().review?.patchRisks[0]?.modId).toBe(modId));
      if (launch) state.acknowledged.add(modId);
      useLaunchPreflightStore.getState().close(launch);
    };
    return { state, shuffle, answer };
  };

  it('reviews a skin the shuffle turned on before the launch', async () => {
    const { state, shuffle, answer } = setup();
    const pending = prepareModdedLaunch(shuffle);
    await answer('skin-a', true);
    await answer('skin-b', true);
    await expect(pending).resolves.toBe(true);
    expect(shuffle).toHaveBeenCalledTimes(1);
    expect(state.acknowledged.has(state.enabled)).toBe(true);
  });

  it('does not launch when the shuffled set is declined', async () => {
    const { shuffle, answer } = setup();
    const pending = prepareModdedLaunch(shuffle);
    await answer('skin-a', true);
    await answer('skin-b', false);
    await expect(pending).resolves.toBe(false);
  });

  it('leaves the mods alone when the first review is declined', async () => {
    const { shuffle, answer } = setup();
    const pending = prepareModdedLaunch(shuffle);
    await answer('skin-a', false);
    await expect(pending).resolves.toBe(false);
    expect(shuffle).not.toHaveBeenCalled();
  });

  it('asks once when the shuffled set has nothing new to review', async () => {
    const { state, shuffle, answer } = setup();
    state.acknowledged.add('skin-b');
    const pending = prepareModdedLaunch(shuffle);
    await answer('skin-a', true);
    await expect(pending).resolves.toBe(true);
    expect(useLaunchPreflightStore.getState().review).toBeNull();
  });

  it('reviews once when no shuffle will run', async () => {
    vi.mocked(getLaunchPreflight).mockReset().mockResolvedValue(clear);
    await expect(prepareModdedLaunch(null)).resolves.toBe(true);
    expect(getLaunchPreflight).toHaveBeenCalledTimes(1);
  });
});
