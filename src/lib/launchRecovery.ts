/**
 * Shared "launch, and if the main-process gate refuses, review and continue" step. Used by the Sidebar launch and "Start with only this mod".
 * The gate can refuse AFTER the renderer's review: a shuffle, or a vanilla-stash restore inside launchModded, can change the set. Electron delivers the
 * refusal as "Error invoking remote method 'launch-modded': Error: LAUNCH_PREFLIGHT_REQUIRED: ...", so the code is matched inside the message.
 * Nothing retries on its own: a continue happens only after the player chose in the review dialog.
 *
 * An optional `verify` runs before EVERY launch call (the first one and the one after a review). It returns null when the live mod set is confirmed,
 * or a message when it is not; then nothing launches and the outcome is 'unconfirmed'. A caller that cares which mods are active (solo launch) uses it.
 */
export type LaunchOutcome = 'launched' | 'cancelled' | 'unconfirmed';

export const isLaunchRefusal = (err: unknown): boolean => String(err).includes('LAUNCH_PREFLIGHT_REQUIRED');

export interface LaunchRecoveryOptions {
  onRefused?: () => void;
  verify?: () => Promise<string | null>;
  onUnconfirmed?: (message: string) => void;
}

export async function launchWithRecovery(
  launch: () => Promise<void>,
  review: () => Promise<boolean>,
  options: LaunchRecoveryOptions = {},
): Promise<LaunchOutcome> {
  const confirmed = async (): Promise<boolean> => {
    if (!options.verify) return true;
    const problem = await options.verify();
    if (problem === null) return true;
    options.onUnconfirmed?.(problem);
    return false;
  };
  if (!(await confirmed())) return 'unconfirmed';
  try {
    await launch();
    return 'launched';
  } catch (err) {
    if (!isLaunchRefusal(err)) throw err;
    options.onRefused?.();
    if (!(await review())) return 'cancelled';
    if (!(await confirmed())) return 'unconfirmed';
    await launch();
    return 'launched';
  }
}
