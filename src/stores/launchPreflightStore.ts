import { create } from 'zustand';
import type { LaunchPreflight } from '../types/launchPreflight';
import { getLaunchPreflight } from '../lib/api';

interface LaunchPreflightState {
  review: LaunchPreflight | null;
  /** Null when the review was opened to read, not by a launch. The dialog then offers no launch. */
  settle: ((launch: boolean) => void) | null;
  close: (launch: boolean) => void;
}

export const useLaunchPreflightStore = create<LaunchPreflightState>((set, get) => ({
  review: null,
  settle: null,
  close: launch => {
    const { settle } = get();
    set({ review: null, settle: null });
    settle?.(launch);
  },
}));

export function hasLaunchFindings(review: LaunchPreflight): boolean {
  return review.crashSuspects.length > 0 || review.patchRisks.length > 0 || review.brokenDependencies.length > 0 || review.unverified.length > 0;
}

/**
 * Run before every modded launch. Resolves true when the launch may proceed:
 * nothing was flagged, or the player chose in the review dialog. The main
 * process enforces the same gate, so a skipped or failed review cannot launch
 * a flagged setup.
 */
export async function confirmModdedLaunch(): Promise<boolean> {
  let review: LaunchPreflight;
  try {
    review = await getLaunchPreflight();
  } catch {
    // Let the launch report the underlying problem (no game path, unreadable folder).
    return true;
  }
  if (!hasLaunchFindings(review)) return true;
  // A second launch click while the dialog is open replaces the first request.
  useLaunchPreflightStore.getState().settle?.(false);
  return new Promise<boolean>(settle => useLaunchPreflightStore.setState({ review, settle }));
}

/**
 * Show what was found about these mods, without launching. Findings on other
 * mods stay out, so Disable touches only the mods the player was told about.
 * Resolves false when there is nothing to show.
 */
export async function openLaunchReview(modIds: string[]): Promise<boolean> {
  const all = await getLaunchPreflight();
  const about = (item: { modId?: string }) => item.modId !== undefined && modIds.includes(item.modId);
  const review: LaunchPreflight = {
    crashSuspects: all.crashSuspects.filter(about),
    patchRisks: all.patchRisks.filter(about),
    brokenDependencies: all.brokenDependencies.filter(about),
    unverified: all.unverified.filter(about),
  };
  // A launch that asked meanwhile owns the dialog.
  if (useLaunchPreflightStore.getState().settle) return true;
  if (!hasLaunchFindings(review)) return false;
  useLaunchPreflightStore.setState({ review });
  return true;
}

/**
 * Review, shuffle, then review what the shuffle picked. The first review runs
 * before the shuffle so cancelling leaves the mods alone. The second covers
 * skins the first never saw: without it the main-process gate rejects them,
 * and every retry shuffles again. Pass null when no shuffle will run.
 */
export async function prepareModdedLaunch(shuffle: (() => Promise<void>) | null): Promise<boolean> {
  if (!(await confirmModdedLaunch())) return false;
  if (!shuffle) return true;
  await shuffle();
  return confirmModdedLaunch();
}
