import { ipcMain } from 'electron';
import { importPreset } from '../services/presetImport';
import { existsSync } from 'fs';
import { getActiveDeadlockPath, loadSettings } from '../services/settings';
import { getGameinfoPath } from '../services/deadlock';
import { listEditorCandidates, openInEditor } from '../services/externalEditor';
import {
    applyPerformanceConfig,
    setPersonalPresetReader,
    validatePersonalSettings,
    getPerformanceConfigStatus,
    listPerformancePresets,
    reapplyWipedPerformanceConfig,
    removePerformanceConfig,
    resetPerformanceConfigOverrides,
    restorePerformanceConfigBackup,
    setPerformanceAdvancedConvars,
    setPerformanceHudConvars,
    clearPerformanceConvars,
    setPerformanceConvarOverride,
    setPerformanceConvarOverrideEnabled,
    setPerformanceKeepObjectDetail,
} from '../services/performanceConfig';
import { CLASSIFICATION } from '../services/performanceConfigData';
import { describePerformanceKeys } from '../services/performanceConfig';
import { getGameConvarAvailability } from '../services/gameConvarAvailability';
import { ADVANCED_GAMEINFO_CONVARS, HUD_CONVARS } from '../services/performanceUserControls';
// Importing the service also registers its preset resolver with
// performanceConfig, so markers written by a track-latest apply resolve.
import { checkPerformanceLatest, getPerformanceLatestInfo } from '../services/performanceLatest';
import type {
    ConfigKeyDefinition,
    EditorCandidate,
    PerformanceConfigStatus,
    PerformanceLatestInfo,
    PerformancePresetSummary,
} from '../../../src/types/electron';

setPersonalPresetReader(() => loadSettings().personalPerformancePresets ?? []);

// The preset and opt-in selection the renderer passes in are only a request:
// the service validates the preset id and drops opt-in keys the chosen preset
// does not define, so a stale renderer can never write an unknown convar.
//
// Both halves fall back to the saved settings, and they fall back together: a
// caller that names a preset without naming optional settings gets that
// preset's saved choices. If no choices have ever been saved, undefined flows
// through to the service and means "creator defaults"; an explicitly saved []
// still means the user disabled every optional gameplay setting.
// `version` falls back the same way. An unknown version is not rejected here:
// the service resolves it to the newest release, which is what should happen
// when a saved pick names a release that has since aged out of the bundle.
// `videoVariant` too: one the release does not ship means its default.
function selection(
    presetId?: string,
    optIns?: string[],
    version?: string | null,
    videoVariant?: string | null
) {
    const settings = loadSettings();
    const id = presetId ?? settings.performanceConfigPresetId;
    return {
        presetId: id,
        optIns: optIns ?? (id ? settings.performanceConfigOptIns?.[id] : undefined),
        version: version ?? (id ? settings.performanceConfigVersions?.[id] : undefined) ?? null,
        videoVariant:
            videoVariant ?? (id ? settings.performanceVideoVariants?.[id] : undefined) ?? null,
    };
}

// get-game-convar-availability
ipcMain.handle('get-game-convar-availability', () =>
    getGameConvarAvailability(getActiveDeadlockPath(), [...new Set([...HUD_CONVARS, ...ADVANCED_GAMEINFO_CONVARS, ...CLASSIFICATION.optInKeys].map(control => control.key))])
);

// get-performance-config-status
ipcMain.handle('get-performance-config-status', (): PerformanceConfigStatus => {
    return getPerformanceConfigStatus(getActiveDeadlockPath());
});

// Metadata only. Keeping this behind IPC makes the Config workspace read the
// same index the main-process resolver uses, without creating another writer.
ipcMain.handle('import-personal-preset', (_event, source: string) => importPreset(source));
ipcMain.handle('validate-personal-settings', (_event, text: string) =>
    validatePersonalSettings(text, getActiveDeadlockPath()));
ipcMain.handle('get-config-key-index', (_event, id?: string, version?: string): readonly ConfigKeyDefinition[] =>
    describePerformanceKeys(id, version));

// list-performance-presets
ipcMain.handle('list-performance-presets', (): PerformancePresetSummary[] => {
    return listPerformancePresets();
});

// apply-performance-config
ipcMain.handle(
    'apply-performance-config',
    (
        _event,
        presetId?: string,
        optIns?: string[],
        version?: string | null,
        restoreVideo?: boolean,
        videoVariant?: string | null
    ): PerformanceConfigStatus => {
        return applyPerformanceConfig(getActiveDeadlockPath(), {
            ...selection(presetId, optIns, version, videoVariant),
            restoreVideo,
        });
    }
);

ipcMain.handle('set-performance-hud-convars', (_event, values: Record<string, boolean>): PerformanceConfigStatus =>
    setPerformanceHudConvars(getActiveDeadlockPath(), values)
);
ipcMain.handle('set-performance-advanced-convars', (_event, values: Record<string, number>): PerformanceConfigStatus =>
    setPerformanceAdvancedConvars(getActiveDeadlockPath(), values)
);
ipcMain.handle('clear-performance-convars', (_event, keys: string[]): PerformanceConfigStatus =>
    clearPerformanceConvars(getActiveDeadlockPath(), Array.isArray(keys) ? keys : [])
);

// remove-performance-config
ipcMain.handle('remove-performance-config', (): PerformanceConfigStatus => {
    return removePerformanceConfig(getActiveDeadlockPath());
});

// reset-performance-config-overrides (reapply the pure preset, dropping the
// user's saved hand-edit overrides)
ipcMain.handle(
    'reset-performance-config-overrides',
    (
        _event,
        presetId?: string,
        optIns?: string[],
        version?: string | null,
        videoVariant?: string | null
    ): PerformanceConfigStatus => {
        return resetPerformanceConfigOverrides(
            getActiveDeadlockPath(),
            selection(presetId, optIns, version, videoVariant)
        );
    }
);

// set-performance-convar-override (pin one convar to a value for the applied
// preset, or clear the pin with null; applies immediately)
ipcMain.handle(
    'set-performance-convar-override',
    (_event, key: string, value: string | null): PerformanceConfigStatus => {
        return setPerformanceConvarOverride(getActiveDeadlockPath(), String(key), value === null ? null : String(value));
    }
);

// set-performance-convar-override-enabled (switch a global pin on or off while
// keeping its value)
ipcMain.handle(
    'set-performance-convar-override-enabled',
    (_event, key: string, enabled: boolean): PerformanceConfigStatus => {
        return setPerformanceConvarOverrideEnabled(getActiveDeadlockPath(), String(key), enabled === true);
    }
);

// set-performance-keep-object-detail (leave distant object detail to the game)
ipcMain.handle('set-performance-keep-object-detail', (_event, keep: boolean, target?: 'objects' | 'textures'): PerformanceConfigStatus =>
    setPerformanceKeepObjectDetail(getActiveDeadlockPath(), keep === true, target)
);

// get-performance-latest-info (what the track-latest cache already knows; no
// network)
ipcMain.handle(
    'get-performance-latest-info',
    (_event, presetId: string): PerformanceLatestInfo => {
        return getPerformanceLatestInfo(String(presetId));
    }
);

// check-performance-latest (resolve + fetch the newest upstream release of a
// preset and cache it; throttled inside the service, network only here and
// only on user actions)
ipcMain.handle(
    'check-performance-latest',
    (_event, presetId: string, force?: boolean): Promise<PerformanceLatestInfo> => {
        return checkPerformanceLatest(String(presetId), force === true);
    }
);

// reapply-wiped-performance-config (the gameinfo banner's one-click repair
// after a game update)
ipcMain.handle('reapply-wiped-performance-config', (): PerformanceConfigStatus => {
    return reapplyWipedPerformanceConfig(getActiveDeadlockPath());
});

// restore-performance-config-backup (recover an emptied/corrupt gameinfo.gi
// from the Grimoire backup, so Apply can run again)
ipcMain.handle('restore-performance-config-backup', (): PerformanceConfigStatus => {
    return restorePerformanceConfigBackup(getActiveDeadlockPath());
});

// open-performance-config-file (power users hand-tune the applied preset in
// the editor they picked; the editor path is read from settings here, never
// passed in from the renderer)
ipcMain.handle('open-performance-config-file', async (): Promise<void> => {
    const deadlockPath = getActiveDeadlockPath();
    if (!deadlockPath) {
        throw new Error('No Deadlock path configured');
    }
    const gameinfoPath = getGameinfoPath(deadlockPath);
    if (!existsSync(gameinfoPath)) {
        throw new Error('gameinfo.gi not found');
    }
    await openInEditor(gameinfoPath, loadSettings().externalEditorPath);
});

// list-editor-candidates
ipcMain.handle('list-editor-candidates', (): EditorCandidate[] => {
    return listEditorCandidates();
});
