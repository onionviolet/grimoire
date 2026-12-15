import { setTimeout as delay } from 'node:timers/promises';
import { installedVariantGroupKey } from '../../../src/lib/localVariantEligibility';
import { isChatWheelAddon } from '../../../src/lib/chatWheelAddon';
import { previewTrialSlot, scanModsReadOnly, scanMods, disableModUnlocked, enableModUnlocked, runExclusiveModMutation } from './mods';
import { isLaunchInFlight, probeDeadlockRunning, readStash } from './launch';
import { clearRecoveryJournal, journalRecoveryMetadata, createRecoveryJournal, markModTrialLaunchRequested, readRecoveryJournal, withRecoveryMutationJournal } from './recoveryJournal';
import { recoverInterruptedUnlocked } from './profileRecovery';
import { assertVpkSafety } from './modSafety';
import { getActiveDeadlockPath, loadSettings } from './settings';
import { setModTrialWindow } from './vanillaWindow';
import { hasPendingGameLaunch } from './gameSessionMods';
import { shouldIgnoreFile } from './conflicts';
import { findChunkSiblingNames, parseVpkDirectoriesAsync } from './vpk';
import { getModMetadata, setModMetadata } from './metadata';
import { getGameinfoStatus } from './system';
import { randomUUID } from 'crypto';
import { fingerprintFile } from './fileMatch';
import { getGameinfoPath } from './deadlock';
import { basename, dirname, join } from 'path';
import { promises as fs } from 'fs';
import { managedMounts } from './gameinfoSearchPaths';

const LAUNCH_TIMEOUT = 60_000;
const POLL_DELAY = 2_000;
let pending = false;

type TrialOffer = { token: string; name: string };
type TrialResult = (restored: boolean, offer?: TrialOffer) => void;
interface TrialChoice extends TrialOffer { gamePath: string; modId: string; replaceIds: string[]; state: string }
let lastTrial: TrialChoice | undefined;

export async function keepModTrial(token: string) {
    const choice = lastTrial;
    if (!choice || choice.token !== token) throw new Error('This trial has expired.');
    await launchModTrial(choice.gamePath, choice.modId, choice.replaceIds, async () => {}, () => {}, choice);
}

function assertNoModTrialPending(): void {
    if (pending) throw new Error('Finish the one-launch mod trial first.');
}

export async function assertNoModTrial(gamePath: string): Promise<void> {
    assertNoModTrialPending();
    if ((await readRecoveryJournal(gamePath))?.modTrial) throw new Error('Restore the one-launch mod trial from Recovery first.');
    assertNoModTrialPending();
}

/** Clears the in-memory trial flags between tests. */
export function resetModTrialForTests(): void {
    pending = false;
    lastTrial = undefined;
    setModTrialWindow(false);
}

function endTrial(): void {
    setModTrialWindow(false);
    pending = false;
}

export async function reviewModTrial(gamePath: string, modId: string, replacedIds: string[]) {
    const mods = await scanMods(gamePath);
    const target = mods.find(mod => mod.id === modId && !mod.enabled);
    if (!target) throw new Error('The selected trial mod is no longer available.');
    const global = getGameinfoStatus(gamePath).reason === 'global-only' || !!getModMetadata(target.metaKey)?.priorityMod;
    const others = (await scanModsReadOnly(gamePath)).filter(mod =>
        mod.enabled && mod.mountOrder !== -1 && !replacedIds.includes(mod.id));
    const parsed = await parseVpkDirectoriesAsync([target.path, ...others.map(mod => mod.path)]);
    const files = parsed.get(target.path);
    if (!files) return null;
    const targetFiles = new Set(files.filter(file => !shouldIgnoreFile(file)));
    const names = others.filter(mod => parsed.get(mod.path)?.some(file => targetFiles.has(file))).map(mod => mod.name);
    const plan = await previewTrialSlot(gamePath, target, mods.filter(mod => replacedIds.includes(mod.id)), global);
    const mounts = managedMounts(await fs.readFile(getGameinfoPath(gamePath), 'utf8'));
    const order = plan ? mounts.indexOf(`citadel/${plan.folder}`) : -1;
    if (!plan || order === -1) throw new Error('No free mounted slot for this trial. Check the game folders in Settings.');
    const masked = new Set<string>();
    for (const mod of others) {
        const earlier = (mod.mountOrder ?? Infinity) < order || (mod.mountOrder === order && mod.priority < plan.slot);
        if (earlier) for (const file of parsed.get(mod.path) ?? []) if (targetFiles.has(file)) masked.add(file);
    }
    const examples = [...targetFiles].filter(file => !masked.has(file)).slice(0, 3);
    return { global, folder: plan.folder, examples, files: targetFiles.size, masked: masked.size, names: names.slice(0, 5), total: names.length, incomplete: others.some(mod => !parsed.get(mod.path)) };
}

async function restoreTrial(gamePath: string): Promise<void> {
    await runExclusiveModMutation(async () => {
        if (!(await readRecoveryJournal(gamePath))?.modTrial) return;
        if (await probeDeadlockRunning() !== false) throw new Error('Close Deadlock before restoring the trial.');
        await recoverInterruptedUnlocked(gamePath);
    }, { exemptFromModTrial: true });
}

function monitorTrial(gamePath: string, requestedAt: number | null, notify: TrialResult, choice?: TrialChoice): void {
    void (async () => {
        let sawGame = false;
        let consecutiveClosed = 0;
        let unknownSince: number | null = null;
        for (;;) {
            const running = await probeDeadlockRunning();
            sawGame ||= running === true;
            consecutiveClosed = running === false ? consecutiveClosed + 1 : 0;
            unknownSince = running === null ? unknownSince ?? Date.now() : null;
            if (consecutiveClosed >= 2 && (sawGame || requestedAt === null || Date.now() >= requestedAt + LAUNCH_TIMEOUT)) break;
            if (unknownSince !== null && Date.now() >= unknownSince + LAUNCH_TIMEOUT) {
                throw new Error('Could not verify whether Deadlock has exited.');
            }
            await delay(POLL_DELAY, undefined, { ref: false });
        }
        await restoreTrial(gamePath);
        return sawGame ? choice : undefined;
    })().then(offer => {
        endTrial();
        lastTrial = offer;
        if (offer) notify(true, { token: offer.token, name: offer.name });
        else notify(true);
    }, error => {
        endTrial();
        console.error('[mod trial] Restore requires Recovery:', error);
        notify(false);
    });
}

export async function resumeModTrial(gamePath: string, notify: TrialResult): Promise<void> {
    if (pending) return;
    const journal = await readRecoveryJournal(gamePath);
    if (!journal?.modTrial || pending) return;
    pending = true;
    setModTrialWindow(true);
    monitorTrial(gamePath, journal.modTrial.requestedAt, notify);
}

export async function launchModTrial(
    gamePath: string,
    modId: string,
    replaceIds: string[],
    launch: (markRequested: () => Promise<void>) => Promise<void>,
    notify: TrialResult,
    keep?: TrialChoice,
): Promise<void> {
    assertNoModTrialPending();
    pending = true;
    lastTrial = undefined;
    let choice: TrialChoice | undefined;
    let ownsJournal = false;
    try {
        const journal = await runExclusiveModMutation(async () => {
            const checkLaunch = async () => {
                if (getActiveDeadlockPath() !== gamePath || isLaunchInFlight() || hasPendingGameLaunch()
                    || await readStash() || await probeDeadlockRunning() !== false) {
                    throw new Error('Close Deadlock and finish any other launch before trying a mod.');
                }
            };
            await checkLaunch();
            const mods = await scanMods(gamePath);
            const target = mods.find(mod => mod.id === modId && !mod.enabled);
            if (!target || target.merged || isChatWheelAddon(target)) throw new Error('This mod cannot be tried for one launch.');
            const group = installedVariantGroupKey(target);
            const outgoing = group ? mods.filter(mod => mod.enabled && mod.mountOrder !== -1 && installedVariantGroupKey(mod) === group) : [];
            if (outgoing.some(isChatWheelAddon)) throw new Error('An active chat wheel cannot be swapped in a trial.');
            if (replaceIds.length !== outgoing.length || outgoing.some(mod => !replaceIds.includes(mod.id))) {
                throw new Error('The selected variants changed. Review the trial again.');
            }
            const state = JSON.stringify([
                (await fingerprintFile(getGameinfoPath(gamePath))).sha256,
                mods.map(mod => [mod.id, mod.path, mod.size, mod.priority]),
                await Promise.all([target, ...outgoing].map(async mod => {
                    const root = dirname(mod.path);
                    const chunks = findChunkSiblingNames(basename(mod.path), await fs.readdir(root)).sort();
                    return Promise.all([mod.path, ...chunks.map(file => join(root, file))].map(async path => (await fingerprintFile(path)).sha256));
                })),
            ]);
            if (keep && keep.state !== state) throw new Error('Your setup changed since the trial. Review it in Installed.');
            choice = { token: randomUUID(), name: target.name, gamePath, modId, replaceIds, state };
            await assertVpkSafety(target.path, { name: target.name });
            await checkLaunch();
            const journal = await createRecoveryJournal(gamePath, loadSettings().activeProfileId ?? null, { requestedAt: null });
            ownsJournal = true;
            setModTrialWindow(true);
            await journalRecoveryMetadata(journal, [target.metaKey, ...outgoing.map(mod => mod.metaKey)]);
            await withRecoveryMutationJournal(journal, async () => {
                for (const mod of outgoing) await disableModUnlocked(gamePath, mod.id);
                const global = getGameinfoStatus(gamePath).reason === 'global-only' || !!getModMetadata(target.metaKey)?.priorityMod;
                const staged = await enableModUnlocked(gamePath, target.id, global);
                if (keep && global) setModMetadata(staged.metaKey, { priorityMod: true });
                const live = (await scanModsReadOnly(gamePath))
                    .filter(mod => mod.enabled && mod.mountOrder !== -1)
                    .sort((a, b) => (a.mountOrder ?? 0) - (b.mountOrder ?? 0));
                const index = live.findIndex(mod => mod.path === staged.path);
                if (index < 0) throw new Error('The trial folder is outside the game search paths.');
                if (live[index].mountOrder !== undefined) {
                    const parsed = await parseVpkDirectoriesAsync(live.slice(0, index + 1).map(mod => mod.path));
                    const masked = new Set(live.slice(0, index).flatMap(mod => parsed.get(mod.path) ?? []));
                    const files = parsed.get(staged.path);
                    if (!files) throw new Error('The trial package could not be read.');
                    if (!files.some(file => !shouldIgnoreFile(file) && !masked.has(file))) {
                        throw new Error('Earlier packages override every file in this trial. Check Overlap first.');
                    }
                }
            });
            if (keep) await clearRecoveryJournal();
            return journal;
        });
        if (keep) {
            endTrial();
            return;
        }
        await launch(async () => {
            if (await probeDeadlockRunning() !== false) throw new Error('Deadlock started before the trial could launch.');
            await markModTrialLaunchRequested(journal);
        });
        monitorTrial(gamePath, journal.modTrial!.requestedAt, notify, choice);
    } catch (error) {
        if (ownsJournal) {
            try { await restoreTrial(gamePath); }
            catch (failure) {
                console.error('[mod trial] Failed to roll back launch:', failure);
                notify(false);
            }
        }
        endTrial();
        throw error;
    }
}
