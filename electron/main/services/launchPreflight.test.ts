import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const userData = { dir: '' };
vi.mock('../utils/paths', () => ({ getUserDataPath: () => userData.dir }));
vi.mock('./crashAdvisories', () => ({
    refreshCrashAdvisories: vi.fn(() => Promise.resolve()),
    getCrashAdvisories: vi.fn(() => []),
    dismissCrashAdvisory: vi.fn(() => Promise.resolve([])),
}));
vi.mock('./foundryCatalog', () => ({
    foundryBuildDiff: vi.fn(),
    foundryBuildFingerprintKey: vi.fn(() => Promise.resolve('build-a')),
}));
vi.mock('./mods', () => ({ scanModsReadOnly: vi.fn() }));
vi.mock('./metadata', () => ({ getModMetadata: () => undefined }));
vi.mock('./deadlock', () => ({ isReservedPriorityVpkPath: (path: string) => path.includes('citadel/grimoire'), getCitadelPath: (path: string) => `${path}/game/citadel` }));
vi.mock('./vdataCheck', () => ({
    checkOutdatedVdata: vi.fn(() => Promise.resolve()),
    outdatedVdataSnapshot: vi.fn(() => undefined),
    staleModelsSnapshot: vi.fn(() => undefined),
    vdataCheckState: vi.fn(() => 'done'),
}));
vi.mock('./vpk', () => ({ parseVpkDirectoryCached: vi.fn(() => []), parseVpkEntryIndex: vi.fn(() => []) }));
vi.mock('./panoramaDependencies', () => ({ panelTypeNamedIn: vi.fn(() => true), panoramaPanelUses: vi.fn(async () => []), panoramaReferences: vi.fn(async () => []), vpkmergeProblem: vi.fn(async () => null), doubleStyleLoads: vi.fn(() => []) }));

import { dismissCrashAdvisory, getCrashAdvisories } from './crashAdvisories';
import { foundryBuildDiff, foundryBuildFingerprintKey } from './foundryCatalog';
import { scanModsReadOnly } from './mods';
import { outdatedVdataSnapshot } from './vdataCheck';
import { panelTypeNamedIn, panoramaPanelUses } from './panoramaDependencies';
import { parseVpkDirectoryCached, parseVpkEntryIndex } from './vpk';
import {
    LAUNCH_PREFLIGHT_REQUIRED,
    acknowledgeLaunchPreflight,
    assertLaunchPreflightClear,
    getLaunchPreflight,
    getPanoramaUpdateNotice,
    resetLaunchPreflightForTests,
} from './launchPreflight';

const mod = (id: string, enabled = true, path = `/game/citadel/addons/${id}_dir.vpk`) =>
    ({ id, name: id, fileName: `${id}_dir.vpk`, path, metaKey: `${id}_dir.vpk`, enabled, priority: 1, size: 100, installedAt: '' });

const advisory = (modId: string, attribution: 'recorded' | 'last-known' = 'recorded') => ({ id: `crash-${modId}`, kind: 'crash' as 'crash' | 'script-error', modId, modName: modId,
    entry: 'panorama/layout/hud.vxml_c', error: 'Failed', crashedAt: 1, gameBuild: '42', attribution, enabled: true });

beforeEach(() => {
    userData.dir = mkdtempSync(join(tmpdir(), 'launch-preflight-'));
    resetLaunchPreflightForTests();
    vi.mocked(getCrashAdvisories).mockReturnValue([]);
    vi.mocked(foundryBuildFingerprintKey).mockResolvedValue('build-a');
    vi.mocked(foundryBuildDiff).mockResolvedValue({ fingerprint: 'build-a', baseline: false, changes: [] });
    vi.mocked(outdatedVdataSnapshot).mockReturnValue(undefined);
    vi.mocked(parseVpkDirectoryCached).mockReturnValue([]);
});

afterEach(() => {
    rmSync(userData.dir, { recursive: true, force: true });
    vi.clearAllMocks();
});

describe('launch preflight', () => {
    it('reports a crash suspect only while its mod is enabled', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('crashy'), mod('off', false)]);
        vi.mocked(getCrashAdvisories).mockReturnValue([advisory('crashy'), advisory('off')]);
        const result = await getLaunchPreflight('/game');
        expect(result.crashSuspects.map(item => item.modId)).toEqual(['crashy']);
        await expect(assertLaunchPreflightClear('/game')).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
    });

    it('never holds a launch over a script error, because the game kept running', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('crashy')]);
        vi.mocked(getCrashAdvisories).mockReturnValue([{ ...advisory('crashy'), kind: 'script-error' }]);
        expect((await getLaunchPreflight('/game')).crashSuspects).toEqual([]);
        await expect(assertLaunchPreflightClear('/game')).resolves.toBeUndefined();
    });

    it('never dismisses a confirmed suspect, even when the renderer sends its id', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('crashy')]);
        vi.mocked(getCrashAdvisories).mockReturnValue([advisory('crashy')]);
        expect((await getLaunchPreflight('/game')).crashSuspects).toEqual([expect.objectContaining({ attribution: 'recorded', confirmed: true })]);
        await acknowledgeLaunchPreflight('/game', { crashSuspectIds: ['crash-crashy'], patchRiskKeys: [] });
        expect(dismissCrashAdvisory).not.toHaveBeenCalled();
        await expect(assertLaunchPreflightClear('/game')).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
    });

    it('flags Panorama code the update changed, not images, same-content entries or Locker artifacts', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('hud'), mod('art'), mod('locker', true, '/game/citadel/grimoire/locker_dir.vpk')]);
        vi.mocked(foundryBuildDiff).mockResolvedValue({ fingerprint: 'build-a', baseline: false, changes: [
            { path: 'panorama/layout/hud/hud.vxml_c', kind: 'changed' },
            { path: 'panorama/scripts/hud/hud.vjs_c', kind: 'changed' },
            { path: 'panorama/images/hud/icon_png.vtex_c', kind: 'changed' },
            { path: 'panorama/styles/menu.vcss_c', kind: 'resized-only' },
        ] });
        vi.mocked(parseVpkDirectoryCached).mockImplementation(path => path.includes('hud')
            ? ['panorama/layout/hud/hud.vxml_c', 'panorama/styles/menu.vcss_c']
            : ['panorama/images/hud/icon_png.vtex_c', 'panorama/layout/hud/hud.vxml_c']);
        const result = await getLaunchPreflight('/game');
        // The Locker artifact overrides the same layout but is never reported.
        expect(result.patchRisks.map(risk => risk.modId)).toEqual(['hud', 'art']);
        expect(result.patchRisks[0].panoramaPaths).toEqual(['panorama/layout/hud/hud.vxml_c', 'panorama/scripts/hud/hud.vjs_c']);
    });

    it('stays quiet on the first build Grimoire sees', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('hud')]);
        vi.mocked(foundryBuildDiff).mockResolvedValue({ fingerprint: 'build-a', baseline: true, changes: [] });
        vi.mocked(parseVpkDirectoryCached).mockReturnValue(['panorama/layout/hud/hud.vxml_c']);
        expect((await getLaunchPreflight('/game')).patchRisks).toEqual([]);
    });

    it('reports a mod whose vdata lacks current game fields', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('stats')]);
        vi.mocked(outdatedVdataSnapshot).mockReturnValue([{ entry: 'scripts/heroes.vdata_c', missing: 3, sample: ['a'] }]);
        const [risk] = (await getLaunchPreflight('/game')).patchRisks;
        expect(risk.vdataPaths).toEqual(['scripts/heroes.vdata_c']);
    });

    it('launch anyway clears only reported findings and lasts until the next build', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('stats'), mod('crashy')]);
        vi.mocked(outdatedVdataSnapshot).mockReturnValue([{ entry: 'scripts/heroes.vdata_c', missing: 3, sample: ['a'] }]);
        // Only a last-known suspect can be dismissed here; a recorded one whose copy loads is confirmed (next test).
        vi.mocked(getCrashAdvisories).mockReturnValue([advisory('crashy', 'last-known')]);
        const first = await getLaunchPreflight('/game');

        await acknowledgeLaunchPreflight('/game', { crashSuspectIds: ['crash-crashy', 'crash-unknown'], patchRiskKeys: [first.patchRisks[0].key, 'forged'] });
        expect(dismissCrashAdvisory).toHaveBeenCalledTimes(1);
        expect(dismissCrashAdvisory).toHaveBeenCalledWith('crash-crashy');

        vi.mocked(getCrashAdvisories).mockReturnValue([]);
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight('/game')).patchRisks.map(risk => risk.modId)).toEqual(['crashy']);
        await expect(assertLaunchPreflightClear('/game')).rejects.toThrow();

        // A new game build asks again.
        vi.mocked(foundryBuildFingerprintKey).mockResolvedValue('build-b');
        expect((await getLaunchPreflight('/game')).patchRisks.map(risk => risk.modId)).toEqual(['stats', 'crashy']);
    });

    it('treats a failed build lookup as unverified, not clear', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('fine')]);
        vi.mocked(foundryBuildFingerprintKey).mockRejectedValue(new Error('pak01 missing'));
        expect((await getLaunchPreflight('/game')).unverified).toEqual([{ reason: 'build-unreadable' }]);
        await expect(assertLaunchPreflightClear('/game')).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        // No enabled mods means nothing to check, so nothing is unverified.
        vi.mocked(scanModsReadOnly).mockResolvedValue([]);
        expect((await getLaunchPreflight('/game')).unverified).toEqual([]);
    });

    it('lets the launch through when nothing is flagged', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('fine')]);
        await expect(assertLaunchPreflightClear('/game')).resolves.toBeUndefined();
    });
});

describe('panel type lookups', () => {
    const LAYOUT = 'panorama/layout/hud.vxml_c';
    const types = ['Panel', 'Label', 'CitadelGone', 'Image', 'Button'];
    let game: string;

    beforeEach(() => {
        game = join(userData.dir, 'game-root');
        for (const file of ['game/citadel/bin/win64/client.dll', 'game/bin/win64/panorama.dll', 'game/bin/win64/panoramauiclient.dll']) {
            mkdirSync(dirname(join(game, file)), { recursive: true });
            writeFileSync(join(game, file), 'binary');
        }
        vi.mocked(scanModsReadOnly).mockResolvedValue([mod('hud')]);
        vi.mocked(parseVpkDirectoryCached).mockReturnValue([LAYOUT]);
        vi.mocked(parseVpkEntryIndex).mockReturnValue([{ path: LAYOUT, crc: 1, size: 1 }] as ReturnType<typeof parseVpkEntryIndex>);
        vi.mocked(panoramaPanelUses).mockResolvedValue(types.map((type, line) => ({ from: LAYOUT, type, root: false, line })));
        vi.mocked(panelTypeNamedIn).mockReset().mockImplementation(type => type !== 'CitadelGone');
    });

    afterEach(() => {
        vi.mocked(parseVpkEntryIndex).mockReturnValue([]);
        vi.mocked(panoramaPanelUses).mockResolvedValue([]);
    });

    it('searches the game binaries once per type and build, not once per review', async () => {
        const first = await getLaunchPreflight(game);
        expect(first.brokenDependencies.map(item => item.missing)).toEqual(['CitadelGone']);
        expect(panelTypeNamedIn).toHaveBeenCalledTimes(types.length);
        expect(await getLaunchPreflight(game)).toEqual(first);
        expect(panelTypeNamedIn).toHaveBeenCalledTimes(types.length);

        vi.mocked(foundryBuildFingerprintKey).mockResolvedValue('build-b');
        vi.mocked(panelTypeNamedIn).mockReturnValue(true);
        expect((await getLaunchPreflight(game)).brokenDependencies).toEqual([]);
        expect(panelTypeNamedIn).toHaveBeenCalledTimes(types.length * 2);
    });

    it('lets the event loop run between lookups', async () => {
        let turns = 0;
        let ticking = true;
        const tick = () => { turns++; if (ticking) setImmediate(tick); };
        setImmediate(tick);
        const seen: number[] = [];
        vi.mocked(panelTypeNamedIn).mockImplementation(() => { seen.push(turns); return true; });
        await getLaunchPreflight(game);
        ticking = false;
        expect(seen).toHaveLength(types.length);
        expect(new Set(seen).size).toBe(types.length);
    });
});

describe('panorama update notice', () => {
    const layout = 'panorama/layout/hud/hud.vxml_c';
    const updatedAt = new Date('2026-12-22T16:00:00Z');
    let game: string;

    beforeEach(() => {
        const library = join(userData.dir, 'steamapps');
        game = join(library, 'common', 'Deadlock');
        mkdirSync(join(game, 'game', 'citadel'), { recursive: true });
        const pak = join(game, 'game', 'citadel', 'pak01_dir.vpk');
        writeFileSync(pak, '');
        utimesSync(pak, updatedAt, updatedAt);
        writeFileSync(join(library, 'appmanifest_1422450.acf'), '"StateFlags" "4"');
        vi.mocked(foundryBuildDiff).mockResolvedValue({ fingerprint: 'build-a', baseline: false, changes: [{ path: layout, kind: 'changed' }] });
        vi.mocked(parseVpkDirectoryCached).mockImplementation(path => path.includes('art') ? ['models/a.vmdl_c'] : [layout]);
    });

    const dated = (id: string, installedAt: string, enabled = true) => ({ ...mod(id, enabled), installedAt });

    it('names enabled mods the update hit, not unrelated, disabled or newer ones', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('hud', '2026-12-01T00:00:00Z'), dated('art', '2026-12-01T00:00:00Z'),
            dated('off', '2026-12-01T00:00:00Z', false)]);
        expect(await getPanoramaUpdateNotice(game)).toEqual({ build: 'build-a', mods: [{ modId: 'hud', modName: 'hud' }] });
        // The author's fix, installed after the update.
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('hud', '2026-12-23T00:00:00Z')]);
        expect((await getPanoramaUpdateNotice(game))?.mods).toEqual([]);
    });

    it('stays quiet until a second build was seen, and for game data findings', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('art', '2026-12-01T00:00:00Z')]);
        vi.mocked(outdatedVdataSnapshot).mockReturnValue([{ entry: 'scripts/heroes.vdata_c', missing: 3, sample: ['a'] }]);
        expect((await getPanoramaUpdateNotice(game))?.mods).toEqual([]);
        resetLaunchPreflightForTests();
        vi.mocked(foundryBuildDiff).mockResolvedValue({ fingerprint: 'build-a', baseline: true, changes: [] });
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('hud', '2026-12-01T00:00:00Z')]);
        expect((await getPanoramaUpdateNotice(game))?.mods).toEqual([]);
    });

    it('asks to be called again while Steam is updating', async () => {
        writeFileSync(join(game, '..', '..', 'appmanifest_1422450.acf'), '"StateFlags" "1026"');
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('hud', '2026-12-01T00:00:00Z')]);
        expect(await getPanoramaUpdateNotice(game)).toBeNull();
    });

    it('reviews an unchanged setup once and drops a mod after Launch anyway', async () => {
        vi.mocked(scanModsReadOnly).mockResolvedValue([dated('hud', '2026-12-01T00:00:00Z')]);
        await Promise.all([getPanoramaUpdateNotice(game), getPanoramaUpdateNotice(game)]);
        await getPanoramaUpdateNotice(game);
        // One scan per call, plus one for the single shared review.
        expect(vi.mocked(scanModsReadOnly)).toHaveBeenCalledTimes(4);
        const { patchRisks } = await getLaunchPreflight(game);
        await acknowledgeLaunchPreflight(game, { crashSuspectIds: [], patchRiskKeys: patchRisks.map(risk => risk.key) });
        expect((await getPanoramaUpdateNotice(game))?.mods).toEqual([]);
    });
});
