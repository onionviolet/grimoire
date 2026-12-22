import { ipcMain } from 'electron';
import type { GameRunningStatus } from '../../../src/types/electron';
import { getActiveDeadlockPath, loadSettings } from '../services/settings';
import {
    launchModded,
    launchVanilla,
    isDeadlockRunning,
    readStash,
    restoreFromStash,
    recoverFromStashOnStartup,
    stopDeadlockGame,
    type RestoreResult,
    type StopDeadlockResult,
} from '../services/launch';
import { readLaunchOptions, isSteamRunning, decideLaunchOptionsSync } from '../services/launchOptions';
import { healLockerVpks } from '../services/lockerVpk';
import { reconcileCursorPack } from '../services/cursorPacks';
import { ensureReplayFolderLink } from '../services/replayFolder';
import { getMainWindow } from '../index';
import { clearTaskbarGameStatus, taskbarGameStatusRevision, updateTaskbarGameStatus } from '../services/taskbarGameIndicator';
import { scanMods, scanModsReadOnly } from '../services/mods';
import { CHAT_WHEEL_UNBIND_REQUIRED, mayHaveCustomChatWheelBindings } from '../services/chatWheel';
import { recordCrashLaunchConfiguration, recordVanillaCrashLaunch } from '../services/crashAdvisories';
import { acknowledgeLaunchPreflight, assertLaunchPreflightClear, assertNoConfirmedBreak, getLaunchPreflight, getPanoramaUpdateNotice } from '../services/launchPreflight';
import { auditInstalledSafety } from '../services/modSafetyAudit';
import { pruneModQuarantine, pruneModSafetyPathCache } from '../services/modSafety';
import { keepModTrial, assertNoModTrial, launchModTrial, resumeModTrial, reviewModTrial } from '../services/modTrial';
import {
    captureEmptyGameMods,
    captureLoadedGameMods,
    clearLoadedGameMods,
    hasRunningGameModSnapshot,
    getLoadedGameModIds,
    markLaunchGrace,
    syncKnownRunningGameModSnapshot,
} from '../services/gameSessionMods';

function emitRestore(result: RestoreResult): void {
    const win = getMainWindow();
    win?.webContents.send('vanilla-restore-complete', result);
}

async function launchConfiguredModded(deadlockPath: string, markTrialRequested?: () => Promise<void>): Promise<void> {
    try {
        await launchModded({
            deadlockPath,
            onRestoreComplete: emitRestore,
            beforeLaunch: async () => {
                // A trial skips the review of probable risks, but not a confirmed missing file in the staged set.
                if (markTrialRequested) await assertNoConfirmedBreak(deadlockPath);
                // launchModded has restored any vanilla stash by now, which can bring back
                // mods the first gate never saw. Trials skip this: they exist to launch suspects.
                if (!markTrialRequested) await assertLaunchPreflightClear(deadlockPath);
                await markTrialRequested?.();
                await reconcileCursorPack(deadlockPath).catch((err) =>
                    console.error('[launch] Cursor pack reconcile failed:', err));
                const mods = await scanMods(deadlockPath);
                captureLoadedGameMods(mods);
                recordCrashLaunchConfiguration(deadlockPath, mods);
                markLaunchGrace();
            },
        });
    } catch (err) {
        clearLoadedGameMods();
        throw err;
    }
}

function emitModTrialFinished(restored: boolean, offer?: { token: string; name: string }): void {
    getMainWindow()?.webContents.send('mod-trial-finished', restored, offer);
}

ipcMain.handle('launch-modded', async (): Promise<void> => {
    const path = getActiveDeadlockPath();
    if (!path) throw new Error('No Deadlock path configured');
    await assertNoModTrial(path);
    // Mod trials and isolation skip this gate: their job is to launch suspects.
    await assertLaunchPreflightClear(path);
    await launchConfiguredModded(path);
});

ipcMain.handle('launch-preflight', async () => {
    const path = getActiveDeadlockPath();
    if (!path) throw new Error('No Deadlock path configured');
    return getLaunchPreflight(path);
});

ipcMain.handle('panorama-update-notice', async () => {
    const path = getActiveDeadlockPath();
    return path ? getPanoramaUpdateNotice(path) : null;
});

ipcMain.handle('acknowledge-launch-preflight', async (_event, selection: unknown) => {
    const path = getActiveDeadlockPath();
    if (!path) throw new Error('No Deadlock path configured');
    const value = selection as { crashSuspectIds?: unknown; patchRiskKeys?: unknown } | null;
    const strings = (list: unknown): string[] => Array.isArray(list)
        ? list.filter((item): item is string => typeof item === 'string' && item.length <= 128).slice(0, 500) : [];
    return acknowledgeLaunchPreflight(path, { crashSuspectIds: strings(value?.crashSuspectIds), patchRiskKeys: strings(value?.patchRiskKeys) });
});

function trialPath(id: string, replaceIds: string[]): string {
    const path = getActiveDeadlockPath();
    if (!path) throw new Error('No Deadlock path configured');
    if (typeof id !== 'string' || !Array.isArray(replaceIds) || replaceIds.length > 999 ||
        replaceIds.some(id => typeof id !== 'string')) throw new Error('Invalid trial mod selection');
    return path;
}

ipcMain.handle('keep-mod-trial', (_, token: string) => keepModTrial(token));
ipcMain.handle('review-mod-trial', (_event, id: string, replaceIds: string[]) =>
    reviewModTrial(trialPath(id, replaceIds), id, replaceIds));
ipcMain.handle('launch-mod-trial', async (_event, id: string, replaceIds: string[]): Promise<void> => {
    const path = trialPath(id, replaceIds);
    await launchModTrial(path, id, replaceIds, mark => launchConfiguredModded(path, mark), emitModTrialFinished);
});

ipcMain.handle('launch-vanilla', async (): Promise<void> => {
    const deadlockPath = getActiveDeadlockPath();
    if (!deadlockPath) {
        throw new Error('No Deadlock path configured');
    }
    await assertNoModTrial(deadlockPath);
    try {
        await launchVanilla({
            deadlockPath,
            beforeStash: async () => {
                for (const mod of await scanModsReadOnly(deadlockPath)) {
                    if (await mayHaveCustomChatWheelBindings(mod)) throw new Error(CHAT_WHEEL_UNBIND_REQUIRED);
                }
            },
            onRestoreComplete: emitRestore,
            beforeLaunch: () => {
                captureEmptyGameMods();
                markLaunchGrace();
                recordVanillaCrashLaunch(deadlockPath);
            },
        });
    } catch (err) {
        clearLoadedGameMods();
        throw err;
    }
});

ipcMain.handle('get-game-running-status', async (): Promise<GameRunningStatus> => {
    const taskbarRevision = taskbarGameStatusRevision();
    const running = await isDeadlockRunning();
    updateTaskbarGameStatus(getMainWindow(), running, taskbarRevision);
    const deadlockPath = running ? getActiveDeadlockPath() : null;
    const mods = deadlockPath && !hasRunningGameModSnapshot() ? await scanMods(deadlockPath) : [];
    if (!running || deadlockPath) {
        syncKnownRunningGameModSnapshot(running, mods);
    }
    return { running, lockedModIds: getLoadedGameModIds() };
});

ipcMain.handle('stop-game', async (): Promise<StopDeadlockResult & {
    restoreResult?: RestoreResult;
}> => {
    const stopResult = await stopDeadlockGame();
    if (stopResult.stopped) {
        clearTaskbarGameStatus();
        clearLoadedGameMods();
    }
    const deadlockPath = getActiveDeadlockPath();
    const stash = await readStash();

    if (!deadlockPath || !stash || !stopResult.stopped) {
        return stopResult;
    }

    const restoreResult = await restoreFromStash(deadlockPath, stash);
    return { ...stopResult, restoreResult };
});

ipcMain.handle('get-vanilla-stash-status', async (): Promise<{
    active: boolean;
    startedAt?: string;
    modCount?: number;
}> => {
    const stash = await readStash();
    if (!stash) return { active: false };
    return {
        active: true,
        startedAt: stash.startedAt,
        modCount: stash.mods.length,
    };
});

function launchOptionsSyncState(onDisk: string | null): 'in-sync' | 'will-apply' | 'steam-changed' {
    const settings = loadSettings();
    const decision = decideLaunchOptionsSync(
        settings.steamLaunchOptions ?? '',
        settings.steamLaunchOptionsManaged,
        onDisk,
        settings.steamLaunchOptionsBaseline ?? null,
    );
    return decision.kind === 'write' ? 'will-apply' : decision.kind;
}

ipcMain.handle('get-steam-launch-options-status', async (): Promise<{
    available: boolean;
    configPath: string | null;
    currentValue: string | null;
    steamRunning: boolean;
    sync: 'in-sync' | 'will-apply' | 'steam-changed';
}> => {
    const [lookup, running] = await Promise.all([
        readLaunchOptions(),
        isSteamRunning(),
    ]);
    if (!lookup) {
        return { available: false, configPath: null, currentValue: null, steamRunning: running, sync: 'in-sync' };
    }
    return {
        available: true,
        configPath: lookup.configPath,
        currentValue: lookup.currentValue,
        steamRunning: running,
        sync: launchOptionsSyncState(lookup.currentValue),
    };
});

ipcMain.handle('restore-vanilla-stash', async (): Promise<RestoreResult> => {
    const deadlockPath = getActiveDeadlockPath();
    if (!deadlockPath) {
        throw new Error('No Deadlock path configured');
    }
    const stash = await readStash();
    if (!stash) {
        return { restored: 0, skipped: 0, failed: [] };
    }
    return restoreFromStash(deadlockPath, stash);
});

/**
 * Called from main on app startup to auto-recover a half-finished vanilla
 * session. Exposed here so index.ts has somewhere to hang the call.
 */
export async function runStartupRecovery(): Promise<void> {
    await pruneModQuarantine().catch(err => console.warn('[mod-safety] Could not prune quarantine:', err));
    void pruneModSafetyPathCache();
    const deadlockPath = getActiveDeadlockPath();
    if (!deadlockPath) return;
    await resumeModTrial(deadlockPath, emitModTrialFinished).catch(error => console.error('[mod trial] Startup check failed:', error));
    if (loadSettings().experimentalModSafety) {
        try {
            await auditInstalledSafety(deadlockPath);
        } catch (err) {
            // The prelaunch gate still fails closed if startup enumeration fails.
            console.error('[mod-safety] Startup inspection failed:', err);
        }
    }
    try {
        const result = await recoverFromStashOnStartup(deadlockPath);
        if (result) {
            console.log('[launch] Startup recovery:', result);
            // Notify the renderer once it's ready.
            const win = getMainWindow();
            if (win) {
                // Delay slightly so renderer has mounted listeners.
                setTimeout(() => emitRestore(result), 2000);
            }
        }
    } catch (err) {
        console.error('[launch] Startup recovery failed:', err);
    }

    // After any vanilla stash is restored, make sure the Locker-managed VPKs are
    // enabled and pinned to the front. healLockerVpks no-ops while a stash is
    // still active (recovery failed, game holding file locks), so this can't
    // un-stash a live vanilla session.
    try {
        await healLockerVpks(deadlockPath);
    } catch (err) {
        console.error('[launch] Locker VPK heal failed:', err);
    }

    try {
        await reconcileCursorPack(deadlockPath);
    } catch (err) {
        console.error('[launch] Cursor pack reconcile failed:', err);
    }

    // Replay downloads land in whichever mod folder gameinfo lists first, so the
    // links that keep them decompressible have to exist before the user plays,
    // not only after they happen to press Fix Configuration.
    try {
        ensureReplayFolderLink(deadlockPath);
    } catch (err) {
        console.error('[launch] Replay folder link failed:', err);
    }
}
