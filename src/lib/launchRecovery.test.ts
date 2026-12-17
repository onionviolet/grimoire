import { describe, expect, it } from 'vitest';
import { isLaunchRefusal, launchWithRecovery } from './launchRecovery';

// Electron delivers a rejected main handler to the renderer as "Error invoking remote method '<channel>': Error: <message>".
const refusal = () => new Error("Error invoking remote method 'launch-modded': Error: LAUNCH_PREFLIGHT_REQUIRED: Review the mods flagged before launch, then launch again.");

/** A fake launcher: starts only when nothing flagged is enabled, and counts every start. */
function fakeGame(flagged = true) {
  const g = { flagged, starts: 0, reviews: 0, reviewAnswer: true, onReview: () => { g.flagged = false; } };
  const launch = async () => {
    if (g.flagged) throw refusal();
    g.starts++;
  };
  const review = async () => {
    g.reviews++;
    if (g.reviewAnswer) g.onReview();
    return g.reviewAnswer;
  };
  return { g, launch, review };
}

describe('launchWithRecovery (ordinary Start and solo launch share it)', () => {
  it('matches the refusal code inside the Electron wrapper', () => {
    expect(isLaunchRefusal(refusal())).toBe(true);
    expect(isLaunchRefusal(new Error('LAUNCH_PREFLIGHT_REQUIRED: x'))).toBe(true);
    expect(isLaunchRefusal(new Error("Error invoking remote method 'launch-modded': Error: EACCES: permission denied"))).toBe(false);
  });

  it('a clean set starts exactly once and never opens the review', async () => {
    const { g, launch, review } = fakeGame(false);
    expect(await launchWithRecovery(launch, review)).toBe('launched');
    expect(g.starts).toBe(1);
    expect(g.reviews).toBe(0);
  });

  it('a restored conflict is refused before launch, the review is offered once, and the corrected set starts exactly once', async () => {
    const { g, launch, review } = fakeGame(true);
    expect(await launchWithRecovery(launch, review)).toBe('launched');
    expect(g.reviews).toBe(1);
    expect(g.starts).toBe(1);
  });

  it('Cancel in the review gives 0 starts and calls launch only once', async () => {
    const { g, launch, review } = fakeGame(true);
    g.reviewAnswer = false;
    let calls = 0;
    expect(await launchWithRecovery(async () => { calls++; return launch(); }, review)).toBe('cancelled');
    expect(g.starts).toBe(0);
    expect(calls).toBe(1);
  });

  it('an unrelated wrapped error stays generic: rethrown, 0 starts, no review', async () => {
    const { g, review } = fakeGame(false);
    const err = new Error("Error invoking remote method 'launch-modded': Error: EACCES: permission denied, open 'C:\\Steam\\x'");
    await expect(launchWithRecovery(async () => { throw err; }, review)).rejects.toBe(err);
    expect(g.starts).toBe(0);
    expect(g.reviews).toBe(0);
  });

  it('a failed confirmation blocks BOTH the first launch and the launch after a review (0 starts)', async () => {
    const first = fakeGame(false);
    const messages: string[] = [];
    expect(await launchWithRecovery(first.launch, first.review, { verify: async () => 'cannot confirm', onUnconfirmed: (m) => messages.push(m) })).toBe('unconfirmed');
    expect(first.g.starts).toBe(0);
    expect(messages).toEqual(['cannot confirm']);

    const second = fakeGame(true);
    let verifies = 0;
    const outcome = await launchWithRecovery(second.launch, second.review, { verify: async () => (++verifies === 2 ? 'chosen mod was disabled' : null), onUnconfirmed: (m) => messages.push(m) });
    expect(outcome).toBe('unconfirmed');
    expect(second.g.reviews).toBe(1);
    expect(second.g.starts).toBe(0);
    expect(messages[1]).toBe('chosen mod was disabled');
  });

  it('a confirmed set after the review starts exactly once', async () => {
    const { g, launch, review } = fakeGame(true);
    expect(await launchWithRecovery(launch, review, { verify: async () => null })).toBe('launched');
    expect(g.starts).toBe(1);
  });
});
