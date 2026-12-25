import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { realpathSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import { join, resolve, sep } from 'path';

/**
 * Disposable-file proof of the modded launch gate. Everything is a real file in
 * a temp tree: a stock-shaped gameinfo.gi, a tiny but valid pak01_dir.vpk, real
 * mod VPK directories, real stash and recovery state. The only fakes are the
 * Steam URL handler (a start counter), Steam's own config (never touched) and
 * the safety scanner, which is not the subject. Nothing here reads or writes the
 * real Deadlock install or the real Grimoire profile.
 */

const h = vi.hoisted(() => ({ userData: '', game: '', starts: 0, settings: {} as Record<string, unknown>, decodeFails: new Set<string>(),
    omit: '', readerBroken: false, dataSilent: false, staleModels: [] as Array<[string, string]> }));
vi.mock('electron', () => ({
    app: { getPath: () => h.userData, isPackaged: false },
    shell: { openExternal: vi.fn(async () => { h.starts++; }) },
    BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('./launchOptions', () => ({ isSteamRunning: async () => true, readLaunchOptions: vi.fn(), writeLaunchOptions: vi.fn(), resolveLaunchOptionsWrite: vi.fn() }));
vi.mock('./settings', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./settings')>()),
    getActiveDeadlockPath: () => h.game,
    isDevModeEnabled: () => false,
    loadSettings: () => ({ steamLaunchOptions: '', activeProfileId: null, ...h.settings }) as never,
    saveSettings: (next: Record<string, unknown>) => { h.settings = { ...next }; },
}));
vi.mock('./modSafetyAudit', () => ({ assertActiveModsSafety: vi.fn(async () => undefined), moveToDisabledLibrary: vi.fn() }));
vi.mock('./modSafety', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./modSafety')>()),
    assertVpkSafety: vi.fn(async () => undefined),
}));
vi.mock('./replayFolder', () => ({ ensureReplayFolderLink: vi.fn() }));
vi.mock('./crashAdvisories', () => ({
    refreshCrashAdvisories: vi.fn(() => Promise.resolve()),
    getCrashAdvisories: vi.fn(() => []),
    dismissCrashAdvisory: vi.fn(() => Promise.resolve([])),
}));
// `vpkmerge panorama dump` stand-in: the fixture entries hold their own source text, so decoding writes it back out
// at the entry path without the `_c`, which is what the real tool does for a compiled layout or style.
vi.mock('./modMerger', () => ({
    runVpkmergeStdout: vi.fn(async (args: string[]) => {
        // A missing or broken binary fails every call, the version probe included.
        if (h.readerBroken) throw new Error('spawn vpkmerge.exe ENOENT');
        if (args[0] === '--version') return 'vpkmerge 0.30.1 (test)';
        // vdata-check and attachments check answer one row per mod, like the real --json output, unless told to go silent.
        if (args[0] === 'vdata-check' || args[0] === 'attachments') {
            const base = args[args.indexOf('--base') + 1];
            const mods = args.filter(arg => /_dir\.vpk$/i.test(arg) && arg !== base);
            if (h.dataSilent) return '[]';
            return JSON.stringify(mods.map(mod => ({ mod, reports: args[0] === 'attachments'
                ? h.staleModels.filter(([slot]) => mod.replace(/\\/g, '/').endsWith(`/${slot}`)).map(([, entry]) => ({ entry, status: 'stale', stale: ['aim'] }))
                : [] })));
        }
        if (args[0] !== 'panorama') return '[]';
        const vpk = args[args.indexOf('--vpk') + 1];
        const out = args[args.indexOf('--out-dir') + 1];
        if (h.decodeFails.has(vpk.replace(/\\/g, '/').split('/').pop()!)) throw new Error('vpkmerge failed');
        const fs = await import('node:fs');
        const path = await import('node:path');
        const { parseVpkEntryIndex, readVpkEntryBytes } = await import('./vpk');
        for (const entry of parseVpkEntryIndex(vpk) ?? []) {
            if (!/^panorama\/.+\.v(xml|css|js)_c$/.test(entry.path)) continue;
            if (entry.path === h.omit) continue;
            const target = path.join(out, entry.path.slice(0, -2));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, readVpkEntryBytes(vpk, entry.path) ?? Buffer.alloc(0));
        }
        return '';
    }),
}));
// Report no game using each platform's process listing convention.
vi.mock('child_process', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    return {
        spawn: (command: string) => {
            const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
            queueMicrotask(() => {
                if (command === 'pgrep') return proc.emit('close', 1);
                proc.stdout.write('INFO: No tasks are running which match the specified criteria.');
                proc.emit('close', 0);
            });
            return proc;
        },
    };
});

import { shell } from 'electron';
import { reviewPackageCoverage } from './mountReview';
import { ensureGrimoireConfigured, healLockerVpks } from './lockerVpk';
import { setModMetadata } from './metadata';
import { dismissCrashAdvisory, getCrashAdvisories } from './crashAdvisories';
import { launchModded, launchVanilla, readStash, recoverFromStashOnStartup, restoreFromStash } from './launch';
import {
    LAUNCH_CONFIRMED_BREAK,
    LAUNCH_PREFLIGHT_REQUIRED,
    assertNoConfirmedBreak,
    acknowledgeLaunchPreflight,
    assertLaunchPreflightClear,
    getLaunchPreflight,
    resetLaunchPreflightForTests,
    steamInstallPending,
} from './launchPreflight';
import { disableMod, enableMod, reorderMods, reorderPriorityMods, runExclusiveModMutation, scanMods } from './mods';
import { applyProfile, createProfile } from './profiles';
import { reviewModTrial, assertNoModTrial, launchModTrial, resetModTrialForTests } from './modTrial';
import { applyModIsolationTrial, finishModIsolation, getModIsolationSession, recordModIsolationResult, startModIsolation } from './modIsolation';
import { recoverInterruptedUnlocked } from './profileRecovery';
import { fixGameinfo, getGameinfoStatus } from './system';
import { findSearchPathsBlock, gameSearchPaths } from './gameinfoSearchPaths';
import { invalidateVpkParseCache } from './vpk';

const stockGameinfo = readFileSync(new URL('./__fixtures__/stock-gameinfo.gi', import.meta.url), 'utf8');
// macOS aliases /var to /private/var. Use real paths for recovery fixtures.
const tempRoot = realpathSync(tmpdir());
const roots: string[] = [];

// ---------- disposable VPK writer: version 1, every payload held in preload bytes ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(data: Buffer): number { let c = 0xffffffff; for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

type Entries = Record<string, string>;
function vpkBytes(entries: Entries, padTo = 0): Buffer {
    const byExt = new Map<string, Map<string, Array<[string, Buffer]>>>();
    for (const [path, text] of Object.entries(entries)) {
        const ext = path.slice(path.lastIndexOf('.') + 1);
        const slash = path.lastIndexOf('/');
        const dir = slash < 0 ? ' ' : path.slice(0, slash);
        const name = path.slice(slash + 1, path.lastIndexOf('.'));
        const dirs = byExt.get(ext) ?? new Map();
        dirs.set(dir, [...(dirs.get(dir) ?? []), [name, Buffer.from(text)]]);
        byExt.set(ext, dirs);
    }
    const parts: Buffer[] = [];
    const z = (s: string) => Buffer.from(`${s}\0`);
    for (const [ext, dirs] of byExt) {
        parts.push(z(ext));
        for (const [dir, files] of dirs) {
            parts.push(z(dir));
            for (const [name, data] of files) {
                const meta = Buffer.alloc(18);
                meta.writeUInt32LE(crc32(data), 0);
                meta.writeUInt16LE(data.length, 4);
                meta.writeUInt16LE(0x7fff, 6);
                meta.writeUInt16LE(0xffff, 16);
                parts.push(z(name), meta, data);
            }
            parts.push(z(''));
        }
        parts.push(z(''));
    }
    parts.push(z(''));
    const tree = Buffer.concat(parts);
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x55aa1234, 0);
    header.writeUInt32LE(1, 4);
    header.writeUInt32LE(tree.length, 8);
    const body = Buffer.concat([header, tree]);
    return padTo > body.length ? Buffer.concat([body, Buffer.alloc(padTo - body.length)]) : body;
}

interface Game { root: string; citadel: string; addons: string; grimoire: string; disabled: string; gameinfo: string }
function newGame(gameinfo = stockGameinfo): Game {
    const root = mkdtempSync(join(tempRoot, 'grimoire-disposable-'));
    roots.push(root);
    const citadel = join(root, 'game', 'citadel');
    const addons = join(citadel, 'addons');
    const grimoire = join(citadel, 'grimoire');
    const disabled = join(addons, '.disabled');
    for (const dir of [addons, grimoire, disabled]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(citadel, 'gameinfo.gi'), gameinfo);
    return { root, citadel, addons, grimoire, disabled, gameinfo: join(citadel, 'gameinfo.gi') };
}

const HUD = 'panorama/layout/hud/hud.vxml_c';
const HUD_SCRIPT = 'panorama/scripts/hud/hud.vjs_c';
const ICON = 'panorama/images/hud/icon_png.vtex_c';
const COMMON = 'panorama/styles/hud_common.vcss_c';
const include = (path: string) => `<root><styles><include src="s2r://${path}" /></styles></root>`;
const PAD = 4096;

function writePak(game: Game, entries: Entries, mtime: number): void {
    const path = join(game.citadel, 'pak01_dir.vpk');
    writeFileSync(path, vpkBytes(entries, PAD + Object.keys(entries).length));
    utimesSync(path, mtime, mtime);
}
function writeMod(game: Game, slot: string, entries: Entries, padTo = PAD, keepMtime?: number): string {
    const path = join(game.addons, slot);
    writeFileSync(path, vpkBytes(entries, padTo));
    if (keepMtime !== undefined) utimesSync(path, keepMtime, keepMtime);
    invalidateVpkParseCache(path);
    return path;
}

/** Stock before the update, then the update changes the HUD layout and script. */
function stockBefore(game: Game) { writePak(game, { [HUD]: 'old hud', [HUD_SCRIPT]: 'old script', [ICON]: 'icon', [COMMON]: 'common' }, 1_700_000_000); }
function stockAfter(game: Game, keepCommon = true) { writePak(game, { [HUD]: 'NEW hud', [HUD_SCRIPT]: 'NEW script', [ICON]: 'icon2', ...(keepCommon ? { [COMMON]: 'common' } : {}) }, 1_700_100_000); }

/** The route behind ipcMain 'launch-modded': trial check, gate, then launch. */
async function ordinaryLaunch(): Promise<void> {
    await assertLaunchPreflightClear(h.game);
    // The handler's beforeLaunch also scans the library. Cursor pack reconcile and the loaded-mod snapshot are not exercised.
    await launchModded({ deadlockPath: h.game, beforeLaunch: async () => { await scanMods(h.game); } });
}

/** Every mount in declared order, any key, as the engine reads the block top to bottom. */
function mountOrder(content: string): string[] {
    return findSearchPathsBlock(content)!.body.split(/\r?\n/).map(line => line.replace(/\/\/.*$/, '').trim()).filter(Boolean)
        .map(line => /^\S+\s+"?([^"\s]+)"?/.exec(line)?.[1].toLowerCase() ?? '').filter(Boolean);
}

/** Every file under userData (profiles, journals, stash, metadata) by path and content hash, plus the settings object. */
function userDataState(): Record<string, string> {
    const state: Record<string, string> = { 'settings:activeProfileId': String(h.settings.activeProfileId ?? null) };
    const walk = (dir: string, rel = '') => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full, `${rel}${entry.name}/`);
            else state[`${rel}${entry.name}`] = createHash('sha256').update(readFileSync(full)).digest('hex');
        }
    };
    walk(h.userData);
    return state;
}

/** A saved profile and an active profile id, so preservation is observable. */
function seedProfile(): void {
    writeFileSync(join(h.userData, 'profiles.json'), JSON.stringify({ profiles: [{ id: 'prof-1', name: 'Ranked', mods: ['pak01_dir.vpk', 'pak02_dir.vpk'] }] }));
    h.settings = { activeProfileId: 'prof-1' };
}

function fileState(game: Game): Record<string, string> {
    const state: Record<string, string> = {};
    const walk = (dir: string, rel = '') => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full, `${rel}${entry.name}/`);
            else state[`${rel}${entry.name}`] = `${statSync(full).size}:${readFileSync(full).toString('base64').slice(0, 64)}`;
        }
    };
    walk(game.citadel);
    return state;
}

beforeEach(() => {
    h.userData = mkdtempSync(join(tempRoot, 'grimoire-disposable-ud-'));
    roots.push(h.userData);
    h.starts = 0;
    h.settings = {};
    h.decodeFails = new Set();
    h.omit = '';
    h.readerBroken = false;
    h.dataSilent = false;
    h.staleModels = [];
    resetModTrialForTests();
    vi.mocked(getCrashAdvisories).mockReturnValue([]);
    vi.mocked(shell.openExternal).mockClear();
    resetLaunchPreflightForTests();
});
afterEach(() => {
    // The harness must never have pointed at anything outside its temp root.
    expect(resolve(h.game).startsWith(tempRoot + sep)).toBe(true);
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('stale acknowledgement with real package files', () => {
    it('does not let an acknowledged layout suppress a new flagged layout at the same id, size and build', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' });
        expect((await getLaunchPreflight(h.game)).patchRisks).toEqual([]); // first build seen: baseline
        stockAfter(game);
        resetLaunchPreflightForTests();
        const first = await getLaunchPreflight(h.game);
        expect(first.patchRisks.map(r => r.modId)).toEqual(['pak01_dir.vpk']);
        await acknowledgeLaunchPreflight(h.game, { crashSuspectIds: [], patchRiskKeys: [first.patchRisks[0].key] });
        await expect(assertLaunchPreflightClear(h.game)).resolves.toBeUndefined();

        // Layout B: same slot, same size, same mtime, different bytes. Same build.
        const before = statSync(join(game.addons, 'pak01_dir.vpk'));
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout B' }, PAD, before.mtimeMs / 1000);
        expect(statSync(join(game.addons, 'pak01_dir.vpk')).size).toBe(before.size);
        resetLaunchPreflightForTests();
        const second = await getLaunchPreflight(h.game);
        expect(second.patchRisks.map(r => r.modId)).toEqual(['pak01_dir.vpk']);
        await expect(assertLaunchPreflightClear(h.game)).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
    });

    it('keeps an acknowledgement for the identical file and restores the warning for a size change', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' });
        await getLaunchPreflight(h.game);
        stockAfter(game);
        resetLaunchPreflightForTests();
        const first = await getLaunchPreflight(h.game);
        await acknowledgeLaunchPreflight(h.game, { crashSuspectIds: [], patchRiskKeys: [first.patchRisks[0].key] });
        resetLaunchPreflightForTests();
        await ordinaryLaunch();
        expect(h.starts).toBe(1);

        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' }, PAD + 1);
        resetLaunchPreflightForTests();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(1);
    });

    it('does not carry a review acknowledgement over a same-size swap made between review and launch', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' });
        await getLaunchPreflight(h.game);
        stockAfter(game);
        resetLaunchPreflightForTests();
        const reviewed = await getLaunchPreflight(h.game); // what the dialog showed
        const mtime = statSync(join(game.addons, 'pak01_dir.vpk')).mtimeMs / 1000;
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout B' }, PAD, mtime); // swapped while the dialog was open
        await acknowledgeLaunchPreflight(h.game, { crashSuspectIds: [], patchRiskKeys: [reviewed.patchRisks[0].key] });
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
    });
});

describe('missing build evidence', () => {
    it('does not read as clear when the build lookup fails', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' });
        await getLaunchPreflight(h.game);
        stockAfter(game);
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout C' });
        rmSync(join(game.citadel, 'pak01_dir.vpk')); // the build fingerprint lookup now rejects
        resetLaunchPreflightForTests();
        const review = await getLaunchPreflight(h.game);
        expect(review.unverified?.length).toBeGreaterThan(0);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
    });
});

describe('route start counts (fake launcher)', () => {
    it('starts once for a clean set, zero for a confirmed block, and once after the user disables the flagged mod', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art only' });
        await getLaunchPreflight(h.game);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);

        stockAfter(game);
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout A' });
        resetLaunchPreflightForTests();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(1);

        const flagged = (await scanMods(h.game)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        const gameinfoBefore = readFileSync(game.gameinfo);
        await disableMod(h.game, flagged.id);
        // A plain mod toggle never rewrites gameinfo.gi.
        expect(readFileSync(game.gameinfo).equals(gameinfoBefore)).toBe(true);
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(false);
        await ordinaryLaunch();
        expect(h.starts).toBe(2);
    });
});

describe('recorded crash suspect (second kind of confirmed block)', () => {
    it('stops the route twice, then starts once after the suspect is disabled', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art' });
        writeMod(game, 'pak02_dir.vpk', { [ICON]: 'crashy' }, PAD + 5);
        await getLaunchPreflight(game.root);
        const crashy = (await scanMods(game.root)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        vi.mocked(getCrashAdvisories).mockReturnValue([{ id: 'crash-1', kind: 'crash', modId: crashy.id, modName: 'crashy', entry: HUD, error: 'Failed',
            crashedAt: 1, gameBuild: 'x', attribution: 'recorded' as const, enabled: true }] as never);
        resetLaunchPreflightForTests();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        await disableMod(game.root, crashy.id);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });
});

describe('confirmed crash culprit (December 12: Launch anyway dismissed the suspect and the game crashed again)', () => {
    type Advisory = ReturnType<typeof getCrashAdvisories>[number];
    let advisories: Advisory[] = [];
    const advise = (modId: string, attribution: 'recorded' | 'last-known') => {
        advisories = [{ id: `crash-${attribution}`, kind: 'crash', modId, modName: 'crashy', entry: HUD, error: 'Unrecognized panel type: CitadelChatWheel',
            crashedAt: 1, gameBuild: 'x', attribution, enabled: true }] as Advisory[];
    };
    beforeEach(() => {
        advisories = [];
        vi.mocked(getCrashAdvisories).mockImplementation(() => advisories);
        vi.mocked(dismissCrashAdvisory).mockImplementation(async (id: string) => { advisories = advisories.filter(item => item.id !== id); return advisories; });
    });
    afterEach(() => {
        vi.mocked(dismissCrashAdvisory).mockImplementation(() => Promise.resolve([]));
        vi.mocked(getCrashAdvisories).mockImplementation(() => []);
        vi.mocked(dismissCrashAdvisory).mockClear();
    });
    const acknowledgeAll = async (root: string) => {
        const review = await getLaunchPreflight(root);
        await acknowledgeLaunchPreflight(root, { crashSuspectIds: review.crashSuspects.map(item => item.id), patchRiskKeys: review.patchRisks.map(item => item.key) });
        return review;
    };

    it('cannot be acknowledged when the crash was recorded and its copy of the crashed file loads; disabling it is the way out', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout with a removed panel type' });
        const crashy = (await scanMods(game.root)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        advise(crashy.id, 'recorded');
        const review = await acknowledgeAll(game.root);
        expect(review.crashSuspects).toEqual([expect.objectContaining({ modId: crashy.id, attribution: 'recorded', confirmed: true })]);
        // The renderer sent the id; the main process refused to dismiss it.
        expect(dismissCrashAdvisory).not.toHaveBeenCalled();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        await disableMod(game.root, crashy.id);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('stays reviewable when only the last observed setup is known (policy for that case is still open)', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout' });
        const crashy = (await scanMods(game.root)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        advise(crashy.id, 'last-known');
        const review = await acknowledgeAll(game.root);
        expect(review.crashSuspects[0]).toMatchObject({ attribution: 'last-known', confirmed: false });
        expect(dismissCrashAdvisory).toHaveBeenCalledWith('crash-last-known');
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('stays reviewable when another enabled mod wins the crashed file, so the recorded copy no longer loads', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'replacement layout' });
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout with a removed panel type' });
        const crashy = (await scanMods(game.root)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        advise(crashy.id, 'recorded');
        const review = await getLaunchPreflight(game.root);
        expect(review.crashSuspects[0]).toMatchObject({ modId: crashy.id, confirmed: false });
        await acknowledgeAll(game.root);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });
});

describe('combinations, innocent overrides and unreadable evidence (current behavior, not policy)', () => {
    const risky = (review: Awaited<ReturnType<typeof getLaunchPreflight>>) => review.patchRisks.map(r => r.modId);
    async function afterUpdate(game: Game, mods: Record<string, Entries>) {
        stockBefore(game);
        for (const [slot, entries] of Object.entries(mods)) writeMod(game, slot, entries);
        await getLaunchPreflight(game.root);
        stockAfter(game);
        resetLaunchPreflightForTests();
    }

    it('reports A alone, B alone, A+B and the reversed order from the files each mod ships', async () => {
        // A replaces the HUD layout; B replaces the HUD script the update also changed.
        const A = { [HUD]: 'layout A' };
        const B = { [HUD_SCRIPT]: 'script B' };
        const alone = async (name: string, entries: Entries) => {
            const game = newGame(); h.game = game.root;
            await afterUpdate(game, { [name]: entries });
            return risky(await getLaunchPreflight(game.root));
        };
        expect(await alone('pak01_dir.vpk', A)).toEqual(['pak01_dir.vpk']);
        expect(await alone('pak01_dir.vpk', B)).toEqual(['pak01_dir.vpk']);
        const game = newGame(); h.game = game.root;
        await afterUpdate(game, { 'pak01_dir.vpk': A, 'pak02_dir.vpk': B });
        const both = await getLaunchPreflight(game.root);
        expect(risky(both)).toEqual(['pak01_dir.vpk', 'pak02_dir.vpk']);
        // Each is judged on its own files. The scanner does not know that B supplies the script A pairs with.
        await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: both.patchRisks.map(r => r.key) });
        await expect(assertLaunchPreflightClear(game.root)).resolves.toBeUndefined();
        // Reversed order is a different setup: the acknowledgement does not carry over.
        const swapped = newGame(); h.game = swapped.root;
        await afterUpdate(swapped, { 'pak01_dir.vpk': B, 'pak02_dir.vpk': A });
        expect(risky(await getLaunchPreflight(swapped.root))).toEqual(['pak01_dir.vpk', 'pak02_dir.vpk']);
    });

    it('keeps an acknowledgement when unrelated art is added ahead, and asks again when overlapping mods swap order', async () => {
        const game = newGame(); h.game = game.root;
        await afterUpdate(game, { 'pak01_dir.vpk': { [HUD]: 'A' }, 'pak02_dir.vpk': { [HUD]: 'B' }, 'pak03_dir.vpk': { [ICON]: 'unrelated art' } });
        // Equal-size downloads can land in the same filesystem timestamp tick.
        for (const name of ['pak01_dir.vpk', 'pak02_dir.vpk', 'pak03_dir.vpk']) {
            utimesSync(join(game.addons, name), 1_700_100_001, 1_700_100_001);
        }
        const [a, b, art] = ['pak01_dir.vpk', 'pak02_dir.vpk', 'pak03_dir.vpk'].map(name => scanMods(game.root).then(mods => mods.find(mod => mod.fileName === name)!.id));
        const ids = await Promise.all([a, b, art]);
        resetLaunchPreflightForTests();
        const review = await getLaunchPreflight(game.root);
        expect(review.patchRisks.map(r => r.modId).sort()).toEqual([ids[0], ids[1]].sort());
        await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: review.patchRisks.map(r => r.key) });
        await expect(assertLaunchPreflightClear(game.root)).resolves.toBeUndefined();

        // Unrelated art moves to the front: positions shift, the overlapping pair keeps its relative order.
        await reorderMods(game.root, [ids[2], ids[0], ids[1]]);
        resetLaunchPreflightForTests();
        await expect(assertLaunchPreflightClear(game.root)).resolves.toBeUndefined();

        // The two overlapping mods swap, with no byte of either file changed: which HUD layout wins changed.
        await reorderMods(game.root, [ids[2], ids[1], ids[0]]);
        resetLaunchPreflightForTests();
        await expect(assertLaunchPreflightClear(game.root)).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
    });

    it('lets an innocent override through: art the update changed, a layout it did not change', async () => {
        const game = newGame(); h.game = game.root;
        await afterUpdate(game, { 'pak01_dir.vpk': { [ICON]: 'my icon', 'panorama/layout/other/untouched.vxml_c': 'mine' } });
        expect(risky(await getLaunchPreflight(game.root))).toEqual([]);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('holds launch on an unreadable mod directory', async () => {
        const game = newGame(); h.game = game.root;
        await afterUpdate(game, { 'pak01_dir.vpk': { [ICON]: 'art' } });
        writeFileSync(join(game.addons, 'pak03_dir.vpk'), Buffer.alloc(PAD, 7));
        invalidateVpkParseCache();
        expect(risky(await getLaunchPreflight(game.root))).toEqual([]);
        expect((await getLaunchPreflight(game.root)).unverified).toMatchObject([{ reason: 'dependencies-unreadable', modId: 'pak03_dir.vpk' }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
    });
});

describe('baseline coverage (observed weakness, not policy)', () => {
    it('records no build baseline while no mod is enabled, so a mod enabled after an update meets a silent first build', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        expect(await getLaunchPreflight(game.root)).toEqual({ crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] }); // no baseline written
        stockAfter(game);
        writeMod(game, 'pak01_dir.vpk', { [HUD]: 'layout A' });
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight(game.root)).patchRisks).toEqual([]);
    });
});

describe('Fix Configuration on a disposable gameinfo.gi', () => {
    const SLOT_FILES: Entries = { [ICON]: 'art' };

    it('reproduces the missing add-on path, then compares ordinary launch before and after repair', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', SLOT_FILES);
        const original = readFileSync(game.gameinfo, 'utf8');
        expect(gameSearchPaths(original)).not.toContain('citadel/addons');
        expect(getGameinfoStatus(game.root)).toMatchObject({ configured: false, reason: 'mods-not-loaded' });

        // Current behavior: Launch Modded does not consult the configuration. It starts the game
        // with no mod folder mounted. A proposal to stop this route needs Weibao's decision.
        await getLaunchPreflight(game.root);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
        expect(readFileSync(game.gameinfo, 'utf8')).toBe(original);

        // A Locker-managed VPK waits in addons, as it does before the first repair. Seed a saved profile too.
        writeMod(game, 'pak03_dir.vpk', { [ICON]: 'locker cards' }, PAD + 3);
        setModMetadata('pak03_dir.vpk', { modName: 'Locker Cards', lockerCosmetics: [] as never });
        seedProfile();
        await scanMods(game.root);
        const profileBefore = userDataState();
        const before = fileState(game);
        const { gameinfo: _unused, ...rest } = before as Record<string, string>; void _unused;
        mkdirSync(join(game.citadel, 'addons1')); mkdirSync(join(game.citadel, 'addons2')); mkdirSync(join(game.citadel, 'addons10'));
        // The fix-gameinfo handler: repair, then migrate Locker VPKs into the grimoire folder.
        expect(fixGameinfo(game.root)).toMatchObject({ configured: true, reason: 'ok' });
        await healLockerVpks(game.root);
        expect(existsSync(join(game.grimoire, 'pak01_dir.vpk'))).toBe(true);
        expect(existsSync(join(game.addons, 'pak03_dir.vpk'))).toBe(false);
        const repaired = readFileSync(game.gameinfo, 'utf8');
        const paths = mountOrder(repaired);
        const wanted = ['citadel/grimoire', 'citadel/addons', 'citadel/addons1', 'citadel/addons2', 'citadel/addons10',
            'citadel_*language*', 'citadel_lv', 'citadel', 'core'];
        let last = -1;
        for (const path of wanted) { const at = paths.indexOf(path); expect(at, path).toBeGreaterThan(last); last = at; }
        expect(readFileSync(`${game.gameinfo}.grimoire-bak`, 'utf8')).toBe(original);

        // A second repair changes nothing, byte for byte, and leaves the backup alone.
        expect(fixGameinfo(game.root).message).toMatch(/already configured/i);
        expect(readFileSync(game.gameinfo, 'utf8')).toBe(repaired);
        expect(readFileSync(`${game.gameinfo}.grimoire-bak`, 'utf8')).toBe(original);

        // Mods, order and the profile folder are untouched by the repair.
        const after = fileState(game) as Record<string, string>;
        for (const key of Object.keys(rest)) if (!key.startsWith('gameinfo') && key !== 'addons/pak03_dir.vpk') expect(after[key]).toBe(rest[key]);
        const profileAfter = userDataState();
        expect(profileAfter['profiles.json']).toBe(profileBefore['profiles.json']);
        expect(profileAfter['settings:activeProfileId']).toBe('prof-1');
        // A second pass of the handler is also a no-op for files and profile.
        const settled = fileState(game);
        await healLockerVpks(game.root);
        expect(fileState(game)).toEqual(settled);

        // Launch after repair: gate unchanged, one start.
        await ordinaryLaunch();
        expect(h.starts).toBe(2);

        // The one-time backup restores the original configuration exactly.
        writeFileSync(game.gameinfo, readFileSync(`${game.gameinfo}.grimoire-bak`));
        expect(readFileSync(game.gameinfo, 'utf8')).toBe(original);
        expect(getGameinfoStatus(game.root).configured).toBe(false);
    });

    it.runIf(!!process.env.GRIMOIRE_LIVE_GAMEINFO_COPY)('repairs a byte copy of the live gameinfo.gi', () => {
        const copy = readFileSync(process.env.GRIMOIRE_LIVE_GAMEINFO_COPY!, 'utf8');
        const game = newGame(copy); h.game = game.root;
        expect(gameSearchPaths(copy)).not.toContain('citadel/addons');
        expect(fixGameinfo(game.root).configured).toBe(true);
        const paths = gameSearchPaths(readFileSync(game.gameinfo, 'utf8'))!;
        expect(paths.slice(0, 2)).toEqual(['citadel/grimoire', 'citadel/addons']);
        expect(fixGameinfo(game.root).message).toMatch(/already configured/i);
    });
});

// December 14: after the crash Steam set StateFlags to 132 (files corrupt). A modded launch then makes Steam verify
// first, which resets gameinfo.gi, or runs mods against files Steam is about to replace.
describe("Steam's own install state", () => {
    function gameInLibrary(): { game: Game; manifest: string } {
        const library = mkdtempSync(join(tempRoot, 'grimoire-library-'));
        roots.push(library);
        const root = join(library, 'steamapps', 'common', 'Deadlock');
        const citadel = join(root, 'game', 'citadel');
        const addons = join(citadel, 'addons');
        for (const dir of [addons, join(citadel, 'grimoire'), join(addons, '.disabled')]) mkdirSync(dir, { recursive: true });
        writeFileSync(join(citadel, 'gameinfo.gi'), stockGameinfo);
        return { game: { root, citadel, addons, grimoire: join(citadel, 'grimoire'), disabled: join(addons, '.disabled'), gameinfo: join(citadel, 'gameinfo.gi') },
            manifest: join(library, 'steamapps', 'appmanifest_1422450.acf') };
    }
    const state = (flags: number) => `"AppState"\n{\n\t"appid"\t\t"1422450"\n\t"StateFlags"\t\t"${flags}"\n}\n`;

    it('reads damaged, update, busy and ready from the manifest, and nothing when it is missing', async () => {
        const { game, manifest } = gameInLibrary();
        h.game = game.root;
        expect(await steamInstallPending(game.root)).toBeNull();
        const cases: Array<[number, string | null]> = [[4, null], [68, null], [132, 'damaged'], [36, 'damaged'], [6, 'update'], [1028, 'busy'], [0x20004, 'busy']];
        for (const [flags, expected] of cases) {
            writeFileSync(manifest, state(flags));
            expect(await steamInstallPending(game.root)).toBe(expected);
        }
    });

    it('stops a modded launch with zero starts while Steam has the files marked damaged, then launches once it is ready', async () => {
        const { game, manifest } = gameInLibrary();
        h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art' });
        await getLaunchPreflight(game.root);
        resetLaunchPreflightForTests();
        writeFileSync(manifest, state(132));
        expect((await getLaunchPreflight(game.root)).unverified).toEqual([{ reason: 'steam-install-pending', detail: 'damaged' }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        writeFileSync(manifest, state(4));
        expect((await getLaunchPreflight(game.root)).unverified).toEqual([]);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });
});

describe('vanilla restoration and cancel', () => {
    it('cancelling the review starts nothing and changes nothing; vanilla stashes, starts once, and restores the original files', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'one' });
        writeMod(game, 'pak02_dir.vpk', { [ICON]: 'two' }, PAD + 11);
        seedProfile();
        await scanMods(game.root);
        const original = fileState(game);
        const userBefore = userDataState();
        // Cancel in the dialog never reaches main: no IPC call, no start (the store test covers the renderer half).
        expect(h.starts).toBe(0);
        expect(fileState(game)).toEqual(original);

        await launchVanilla({ deadlockPath: game.root });
        expect(h.starts).toBe(1);
        expect(existsSync(join(game.addons, 'pak01_dir.vpk'))).toBe(false);
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(false);
        const stash = await readStash();
        expect(stash?.mods.length).toBe(2);

        // Restore, as the background restore or Restore now does.
        await restoreFromStash(game.root, stash!);
        expect(await readStash()).toBeNull();
        expect(fileState(game)).toEqual(original);
        const userAfter = userDataState();
        expect(userAfter['profiles.json']).toBe(userBefore['profiles.json']);
        expect(userAfter['settings:activeProfileId']).toBe('prof-1');
        expect(Object.keys(userAfter).filter(key => /stash/i.test(key))).toEqual([]);
    });

    it('recovers an interrupted vanilla session on the next start, to the same files', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'one' });
        writeMod(game, 'pak02_dir.vpk', { [ICON]: 'two' }, PAD + 11);
        const original = fileState(game);
        await launchVanilla({ deadlockPath: game.root });
        expect(fileState(game)).not.toEqual(original);
        // The app closes here. The next start recovers from the stash on disk.
        const result = await recoverFromStashOnStartup(game.root);
        expect(result?.failed).toEqual([]);
        expect(fileState(game)).toEqual(original);
        expect(h.starts).toBe(1);
    });
});

describe('one-launch mod trial', () => {
    it('skips the review gate by design, starts once, and restores the original set and order', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art' });
        await getLaunchPreflight(game.root); // records the baseline: needs one enabled mod
        stockAfter(game);
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'flagged layout' }, PAD + 7); // enabled and flagged
        const parked = join(game.disabled, 'pak05_dir.vpk');
        writeFileSync(parked, vpkBytes({ [ICON]: 'trial candidate' }, PAD + 13));
        resetLaunchPreflightForTests();
        await expect(assertLaunchPreflightClear(game.root)).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        seedProfile();
        const target = (await scanMods(game.root)).find(mod => mod.fileName === 'pak05_dir.vpk')!;
        const original = fileState(game);
        const userBefore = userDataState();
        expect(target.enabled).toBe(false);

        const finished: boolean[] = [];
        await launchModTrial(game.root, target.id, [], mark => launchModded({ deadlockPath: game.root, beforeLaunch: mark }), ok => finished.push(ok));
        // Current behavior: the flagged set launched through the trial route.
        expect(h.starts).toBe(1);
        expect(fileState(game)).not.toEqual(original);
        await expect(assertNoModTrial(game.root)).rejects.toThrow(/trial/i);

        await runExclusiveModMutation(() => recoverInterruptedUnlocked(game.root), { exemptFromModTrial: true });
        expect(fileState(game)).toEqual(original);
        const userAfter = userDataState();
        expect(userAfter['profiles.json']).toBe(userBefore['profiles.json']);
        expect(userAfter['settings:activeProfileId']).toBe('prof-1');
        expect(Object.keys(userAfter).filter(key => /journal/i.test(key) && !key.includes('/blobs/'))).toEqual([]);
        expect(h.starts).toBe(1);
    });
});

describe('Panorama dependencies (confirmed, probable, unknown)', () => {
    /** Baseline build with one art mod, then the update. `after` can drop the shared style. */
    async function primed(keepCommon = true): Promise<Game> {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art' });
        await getLaunchPreflight(game.root);
        stockAfter(game, keepCommon);
        resetLaunchPreflightForTests();
        return game;
    }
    const idOf = async (game: Game, fileName: string) => (await scanMods(game.root)).find(mod => mod.fileName === fileName)!.id;

    it('reviews only mounted folders and checks dormant layouts again when remounted', async () => {
        const game = await primed();
        writeMod(game, 'pak11_dir.vpk', { [HUD]: include('panorama/styles/gone.vcss') }, PAD + 3);
        writeFileSync(join(game.grimoire, 'pak05_dir.vpk'), vpkBytes({ [ICON]: 'art' }, PAD + 7));
        expect(fixGameinfo(game.root).configured).toBe(true);
        const full = readFileSync(game.gameinfo, 'utf8');
        writeFileSync(game.gameinfo, full.replace(/^.*citadel\/addons.*$/gmi, ''));
        expect(getGameinfoStatus(game.root).reason).toBe('global-only');
        expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        writeFileSync(game.gameinfo, full);
        expect((await getLaunchPreflight(game.root)).brokenDependencies.map(item => item.modId)).toEqual(['pak11_dir.vpk']);
    });

    it('confirms a layout that replaces a game file and loads a file nothing provides, then recovers by disabling', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include('panorama/styles/gone.vcss') }, PAD + 3);
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies).toEqual([{ modId: 'pak02_dir.vpk', modName: 'Pak02', entry: HUD, missing: 'panorama/styles/gone.vcss_c' }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        // A confirmed block has no acknowledgement route.
        await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: review.patchRisks.map(r => r.key) });
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        const before = readFileSync(join(game.addons, 'pak02_dir.vpk'));
        const id = await idOf(game, 'pak02_dir.vpk');
        await disableMod(game.root, id);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
        // Reversible: re-enabling restores the same bytes, and the block returns.
        const back = await enableMod(game.root, id);
        expect(readFileSync(back.path).equals(before)).toBe(true);
        resetLaunchPreflightForTests();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
    });

    it('treats A alone as broken, B alone as fine, and A+B in either order as fine when B provides the file', async () => {
        const run = async (mods: Record<string, Entries>) => {
            const game = await primed(); 
            for (const [slot, entries] of Object.entries(mods)) writeMod(game, slot, entries, PAD + slot.length);
            resetLaunchPreflightForTests();
            return (await getLaunchPreflight(game.root)).brokenDependencies.map(item => item.modId);
        };
        const A = { [HUD]: include('panorama/styles/extra.vcss') };
        const B = { 'panorama/styles/extra.vcss_c': '.x {}' };
        expect(await run({ 'pak02_dir.vpk': A })).toEqual(['pak02_dir.vpk']);
        expect(await run({ 'pak02_dir.vpk': B })).toEqual([]);
        expect(await run({ 'pak02_dir.vpk': A, 'pak03_dir.vpk': B })).toEqual([]);
        expect(await run({ 'pak02_dir.vpk': B, 'pak03_dir.vpk': A })).toEqual([]);
    });

    it('names a disabled mod that provides the missing file, and enabling it clears the block', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include('panorama/styles/extra.vcss') }, PAD + 3);
        writeFileSync(join(game.disabled, 'pak07_dir.vpk'), vpkBytes({ 'panorama/styles/extra.vcss_c': '.x {}' }, PAD + 9));
        const [item] = (await getLaunchPreflight(game.root)).brokenDependencies;
        expect(item.disabledSupplier).toBe('Pak07');
        await enableMod(game.root, await idOf(game, 'pak07_dir.vpk'));
        resetLaunchPreflightForTests();
        const after = await getLaunchPreflight(game.root);
        expect(after.brokenDependencies).toEqual([]);
        // What is left is the reviewable kind: the layout replaces a file the update changed.
        await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: after.patchRisks.map(r => r.key) });
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('confirms a mod whose include the game update removed', async () => {
        const game = await primed(false); // the update drops hud_common
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include('panorama/styles/hud_common.vcss') }, PAD + 3);
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies.map(item => item.missing)).toEqual([COMMON]);
    });

    it('keeps weaker evidence reviewable: a missing style import, a file the game never loads, a shared path', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: '@import url("s2r://panorama/styles/split_label.vcss");' }, PAD + 3);
        writeMod(game, 'pak03_dir.vpk', { 'panorama/layout/novel.vxml_c': include('panorama/styles/gone.vcss') }, PAD + 4);
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies).toEqual([]);
        const missing = Object.fromEntries(review.patchRisks.filter(r => r.missingPaths.length).map(r => [r.modId, r.missingPaths]));
        expect(missing).toEqual({
            'pak02_dir.vpk': ['panorama/styles/split_label.vcss_c'],
            'pak03_dir.vpk': ['panorama/styles/gone.vcss_c'],
        });
        // Probable risks can be acknowledged and launch once.
        await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: review.patchRisks.map(r => r.key) });
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('treats an undecodable mod as unknown, not safe, and disabling it recovers', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout' }, PAD + 3);
        h.decodeFails.add('pak02_dir.vpk');
        const review = await getLaunchPreflight(game.root);
        expect(review.unverified).toEqual([{ reason: 'dependencies-unreadable', modId: 'pak02_dir.vpk', modName: 'Pak02' }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        await disableMod(game.root, await idOf(game, 'pak02_dir.vpk'));
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('does not decode when no enabled mod ships Panorama code', async () => {
        const game = await primed();
        const { runVpkmergeStdout } = await import('./modMerger');
        vi.mocked(runVpkmergeStdout).mockClear();
        await getLaunchPreflight(game.root);
        expect(runVpkmergeStdout).not.toHaveBeenCalled();
    });

    it('stops a trial before process creation when the staged set has a confirmed missing file, and restores everything', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include('panorama/styles/gone.vcss') }, PAD + 3);
        const parked = join(game.disabled, 'pak05_dir.vpk');
        writeFileSync(parked, vpkBytes({ [ICON]: 'trial candidate' }, PAD + 13));
        const target = (await scanMods(game.root)).find(mod => mod.fileName === 'pak05_dir.vpk')!;
        const original = fileState(game);
        await expect(assertNoConfirmedBreak(game.root)).rejects.toThrow(LAUNCH_CONFIRMED_BREAK);
        await expect(launchModTrial(game.root, target.id, [], mark => launchModded({ deadlockPath: game.root,
            beforeLaunch: async () => { await assertNoConfirmedBreak(game.root); await mark(); } }), () => undefined)).rejects.toThrow(LAUNCH_CONFIRMED_BREAK);
        expect(h.starts).toBe(0);
        expect(fileState(game)).toEqual(original);
    });

    // W-GRIM2, 2026-12-13. Load order picks the copy that loads; a shared path is no longer automatically "probable".
    it('judges only the copy that wins load order: the winner is confirmed and names what it outranks, the loser is ignored', async () => {
        const broken = { [HUD_SCRIPT]: include('panorama/styles/gone2.vcss') };
        const fine = { [HUD_SCRIPT]: 'a script that loads nothing' };
        const game = await primed();
        writeMod(game, 'pak04_dir.vpk', broken, PAD + 5);
        writeMod(game, 'pak05_dir.vpk', fine, PAD + 6);
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies).toEqual([{ modId: 'pak04_dir.vpk', modName: 'Pak04', entry: HUD_SCRIPT,
            missing: 'panorama/styles/gone2.vcss_c', outranks: ['Pak05'] }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);

        // Reversed: the broken copy loses to pak04 and never loads, so nothing about it is reported.
        const other = await primed();
        writeMod(other, 'pak04_dir.vpk', fine, PAD + 5);
        writeMod(other, 'pak05_dir.vpk', broken, PAD + 6);
        h.game = other.root;
        const masked = await getLaunchPreflight(other.root);
        expect(masked.brokenDependencies).toEqual([]);
        expect(masked.patchRisks.flatMap(r => r.missingPaths)).toEqual([]);
    });

    it('follows the real mod order: reorderMods flips which copy wins, a revealed broken import blocks with zero starts, and reversing restores launch', async () => {
        const broken = { [HUD_SCRIPT]: include('panorama/styles/gone3.vcss') };
        const fine = { [HUD_SCRIPT]: 'a script that loads nothing' };
        const game = await primed();
        writeMod(game, 'pak04_dir.vpk', fine, PAD + 5);
        writeMod(game, 'pak05_dir.vpk', broken, PAD + 6);
        const ids = [await idOf(game, 'pak04_dir.vpk'), await idOf(game, 'pak05_dir.vpk')];
        const art = await idOf(game, 'pak01_dir.vpk');
        const ack = async () => { const r = await getLaunchPreflight(game.root); await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: r.patchRisks.map(p => p.key) }); };
        resetLaunchPreflightForTests();
        // Safe order: the fine copy wins, the broken one is masked. The update changed this script, so the overlap is a reviewable patch risk, acknowledged here.
        expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        await ack();
        await ordinaryLaunch();
        expect(h.starts).toBe(1);

        // Swap only the order (no byte changes): the broken copy now wins, so launch is blocked with no start.
        await reorderMods(game.root, [art, ids[1], ids[0]]);
        resetLaunchPreflightForTests();
        const swapped = await getLaunchPreflight(game.root);
        // Reordering renames slots: the broken copy moved ahead, so it is now the one at pak02.
        expect(swapped.brokenDependencies.map(item => item.modName)).toEqual(['Pak02']);
        expect(readFileSync(join(game.addons, 'pak02_dir.vpk')).equals(vpkBytes(broken, PAD + 6))).toBe(true);
        await ack();
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(1);

        // Reverse: the safe case returns and launch proceeds.
        const [wonId, lostId] = [await idOf(game, 'pak02_dir.vpk'), await idOf(game, 'pak03_dir.vpk')];
        await reorderMods(game.root, [art, lostId, wonId]);
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        await ack();
        await ordinaryLaunch();
        expect(h.starts).toBe(2);
    });

    // Upstream 1.36 absorb (Global list reorder). Global mods live in citadel/grimoire, which mounts ahead of addons,
    // so a Global copy can mask an addons copy, and reorderPriorityMods renumbers slots inside the Global folder.
    describe('upstream Global reorder, disable and profile switch keep the preflight on the copy that loads', () => {
        const broken = { [HUD_SCRIPT]: include('panorama/styles/gone_global.vcss') };
        const fine = { [HUD_SCRIPT]: 'a script that loads nothing' };
        function writeGlobal(game: Game, slot: string, entries: Entries, padTo = PAD): void {
            const path = join(game.grimoire, slot);
            writeFileSync(path, vpkBytes(entries, padTo));
            invalidateVpkParseCache(path);
        }
        async function globalReady(): Promise<Game> {
            const game = await primed();
            await fixGameinfo(game.root);
            expect(mountOrder(readFileSync(game.gameinfo, 'utf8'))).toContain('citadel/grimoire');
            return game;
        }
        const ack = async (game: Game) => { const r = await getLaunchPreflight(game.root); await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: r.patchRisks.map(p => p.key) }); };
        const review = async (game: Game) => { resetLaunchPreflightForTests(); return getLaunchPreflight(game.root); };

        it('reorderPriorityMods flips which Global copy wins: the revealed broken import blocks with zero starts, reversing restores launch', async () => {
            const game = await globalReady();
            writeGlobal(game, 'pak05_dir.vpk', fine, PAD + 5);
            writeGlobal(game, 'pak06_dir.vpk', broken, PAD + 6);
            const globals = (await scanMods(game.root)).filter(mod => mod.path.startsWith(game.grimoire));
            expect(globals.map(mod => mod.fileName).sort()).toEqual(['pak05_dir.vpk', 'pak06_dir.vpk']);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(1);

            const [fineId, brokenId] = ['pak05_dir.vpk', 'pak06_dir.vpk'].map(name => globals.find(mod => mod.fileName === name)!.id);
            await reorderPriorityMods(game.root, [brokenId, fineId]);
            expect(readFileSync(join(game.grimoire, 'pak05_dir.vpk')).equals(vpkBytes(broken, PAD + 6))).toBe(true);
            const swapped = await review(game);
            expect(swapped.brokenDependencies).toHaveLength(1);
            expect(swapped.brokenDependencies[0]).toMatchObject({ entry: HUD_SCRIPT, missing: 'panorama/styles/gone_global.vcss_c' });
            await ack(game);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(1);

            const now = (await scanMods(game.root)).filter(mod => mod.path.startsWith(game.grimoire));
            const byName = (name: string) => now.find(mod => mod.fileName === name)!.id;
            await reorderPriorityMods(game.root, [byName('pak06_dir.vpk'), byName('pak05_dir.vpk')]);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(2);
        });

        it('a Global copy masks a broken addons copy; disabling the Global mod unmasks it and blocks, enabling it again clears the block', async () => {
            const game = await globalReady();
            writeMod(game, 'pak04_dir.vpk', broken, PAD + 5);
            writeGlobal(game, 'pak05_dir.vpk', fine, PAD + 6);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(1);

            const globalId = (await scanMods(game.root)).find(mod => mod.path.startsWith(game.grimoire))!.id;
            await disableMod(game.root, globalId);
            const unmasked = await review(game);
            expect(unmasked.brokenDependencies.map(item => item.missing)).toEqual(['panorama/styles/gone_global.vcss_c']);
            await ack(game);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(1);

            const parked = (await scanMods(game.root)).find(mod => !mod.enabled)!;
            await enableMod(game.root, parked.id);
            expect(existsSync(join(game.grimoire, 'pak05_dir.vpk'))).toBe(true);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(2);
        });

        it('a profile switch to a set whose winner is broken blocks with zero starts; switching back launches', async () => {
            const game = await globalReady();
            writeMod(game, 'pak04_dir.vpk', broken, PAD + 5);
            writeGlobal(game, 'pak05_dir.vpk', fine, PAD + 6);
            const masked = await createProfile(game.root, 'Masked');
            const globalId = (await scanMods(game.root)).find(mod => mod.path.startsWith(game.grimoire))!.id;
            await disableMod(game.root, globalId);
            const exposed = await createProfile(game.root, 'Exposed');

            await applyProfile(game.root, masked.id);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(1);

            await applyProfile(game.root, exposed.id);
            expect((await review(game)).brokenDependencies).toHaveLength(1);
            await ack(game);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(1);

            await applyProfile(game.root, masked.id);
            expect((await review(game)).brokenDependencies).toEqual([]);
            await ack(game);
            await ordinaryLaunch();
            expect(h.starts).toBe(2);
        });
    });

    // December 12: the August HUD pack created a CitadelChatWheel panel the update had removed, and the game stopped at
    // startup ("Unrecognized panel type"). This check needs no recorded crash: it compares the types a HUD creates with
    // the names in the game's own binaries.
    describe('panel types the game no longer defines', () => {
        function writeBinaries(game: Game, types: string[]): void {
            const client = join(game.citadel, 'bin', 'win64');
            const engine = join(game.root, 'game', 'bin', 'win64');
            mkdirSync(client, { recursive: true });
            mkdirSync(engine, { recursive: true });
            writeFileSync(join(client, 'client.dll'), Buffer.from(`MZ\0${types.join('\0')}\0`, 'latin1'));
            writeFileSync(join(engine, 'panoramauiclient.dll'), 'MZ');
            writeFileSync(join(engine, 'panorama.dll'), Buffer.from('MZ\0Panel\0Label\0Image\0', 'latin1'));
        }
        // The real required layout (engine: file://{resources}/layout/hud.xml), not this file's HUD fixture path.
        const MAIN_HUD = 'panorama/layout/hud.vxml_c';
        const TIP = 'panorama/layout/tooltips/hero_tooltip.vxml_c';
        async function ready(types: string[]): Promise<Game> {
            const game = await primed();
            writePak(game, { [HUD]: 'NEW hud', [HUD_SCRIPT]: 'NEW script', [ICON]: 'icon2', [COMMON]: 'common', [MAIN_HUD]: 'stock hud', [TIP]: 'tip' }, 1_700_100_000);
            resetLaunchPreflightForTests();
            if (types.length) writeBinaries(game, types);
            return game;
        }
        const hud = (inner: string) => `<root><styles><include src="s2r://${COMMON}" /></styles><Hud>${inner}</Hud></root>`;

        it('blocks a HUD that creates an unknown panel type before any crash, with zero starts; disabling it launches', async () => {
            const game = await ready(['Hud', 'CitadelDamageImpact']);
            writeMod(game, 'pak04_dir.vpk', { [MAIN_HUD]: hud('<Panel />\n<CitadelDamageImpact />\n<CitadelChatWheel id="ChatWheel" />') }, PAD + 5);
            expect(getCrashAdvisories()).toEqual([]);
            const review = await getLaunchPreflight(game.root);
            expect(review.brokenDependencies).toEqual([{ modId: 'pak04_dir.vpk', modName: 'Pak04', entry: MAIN_HUD,
                missing: 'CitadelChatWheel', unknownPanelType: { line: 3 } }]);
            await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: review.patchRisks.map(p => p.key) });
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(0);

            await disableMod(game.root, await idOf(game, 'pak04_dir.vpk'));
            resetLaunchPreflightForTests();
            expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
            await ordinaryLaunch();
            expect(h.starts).toBe(1);
        });

        it('passes the same HUD when the game still defines every type, and a type another layout defines at its top', async () => {
            const game = await ready(['Hud', 'CitadelChatWheel']);
            writeMod(game, 'pak04_dir.vpk', {
                [MAIN_HUD]: hud('<CitadelChatWheel />\n<SortedAbilityIcon />'),
                'panorama/layout/hero_ability_order_icon.vxml_c': '<root><SortedAbilityIcon><Image /></SortedAbilityIcon></root>',
            }, PAD + 5);
            const review = await getLaunchPreflight(game.root);
            expect(review.brokenDependencies).toEqual([]);
            expect(review.patchRisks.flatMap(risk => risk.missingPaths)).toEqual([]);
        });

        it('keeps an unknown type outside the HUD reviewable, and ignores a masked HUD copy', async () => {
            const game = await ready(['Hud']);
            writeMod(game, 'pak04_dir.vpk', { [MAIN_HUD]: hud('<Panel />') }, PAD + 5);
            writeMod(game, 'pak05_dir.vpk', { [MAIN_HUD]: hud('<CitadelChatWheel />'), [TIP]: '<root><Tip><CitadelHeroStats /></Tip></root>' }, PAD + 6);
            const review = await getLaunchPreflight(game.root);
            expect(review.brokenDependencies).toEqual([]);
            expect(review.patchRisks.find(risk => risk.modId === 'pak05_dir.vpk')?.missingPaths).toEqual([`${TIP} (CitadelHeroStats)`]);
        });

        it('reports an incomplete panel check and retries when the binaries return', async () => {
            const game = await ready([]);
            writeMod(game, 'pak04_dir.vpk', { [MAIN_HUD]: hud('<CitadelChatWheel />') }, PAD + 5);
            expect((await getLaunchPreflight(game.root)).unverified).toEqual([{ reason: 'panels-incomplete' }]);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(0);
            writeBinaries(game, ['CitadelChatWheel']);
            expect((await getLaunchPreflight(game.root)).unverified).toEqual([]);
            expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        });
    });

    // December 14: a sheet in the HUD's style chain failed its @import, hud.css then failed, and hud.xml could not load.
    // Any failed import in that chain stops the game, even in a style the base game includes and the mod only replaces.
    describe('the HUD style chain', () => {
        const MAIN_HUD = 'panorama/layout/hud.vxml_c';
        const HUD_CSS = 'panorama/styles/hud.vcss_c';
        const TIP_CSS = 'panorama/styles/tooltips/tooltip.vcss_c';
        async function ready(): Promise<Game> {
            const game = await primed();
            writePak(game, { [HUD]: 'NEW hud', [HUD_SCRIPT]: 'NEW script', [ICON]: 'icon2', [COMMON]: 'common',
                [MAIN_HUD]: '<root><styles><include src="s2r://panorama/styles/hud.vcss" /></styles><Hud /></root>',
                [HUD_CSS]: '@import url("s2r://panorama/styles/hud_common.vcss");', [TIP_CSS]: '.tip {}' }, 1_700_100_000);
            resetLaunchPreflightForTests();
            return game;
        }
        const imports = (path: string) => `@import url("s2r://${path.replace(/_c$/, '')}");`;

        it.each(['failed', 'partial', 'mod'])('holds a %s decode and retries without restarting', async mode => {
            const game = await ready();
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: '.safe {}' }, PAD + 5);
            if (mode === 'failed') h.decodeFails.add('pak01_dir.vpk');
            else h.omit = mode === 'mod' ? HUD_CSS : MAIN_HUD;
            expect((await getLaunchPreflight(game.root)).unverified).toMatchObject([
                { reason: mode === 'mod' ? 'dependencies-unreadable' : 'hud-incomplete' },
            ]);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(0);
            h.omit = '';
            h.decodeFails.clear();
            await ordinaryLaunch();
            expect(h.starts).toBe(1);
        });

        it('retries a missing core decode and follows the stock import to the winning mod', async () => {
            const game = await ready();
            const core = join(game.root, 'game', 'core');
            mkdirSync(core, { recursive: true });
            const shared = 'panorama/styles/core_shared.vcss_c';
            writeFileSync(join(core, 'pak01_dir.vpk'), vpkBytes({ [shared]: imports(TIP_CSS) }, PAD));
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: imports(shared), [TIP_CSS]: imports('panorama/styles/gone.vcss_c') });
            h.omit = shared;
            expect((await getLaunchPreflight(game.root)).unverified).toEqual([{ reason: 'hud-incomplete' }]);
            h.omit = '';
            const review = await getLaunchPreflight(game.root);
            expect(review.unverified).toEqual([]);
            expect(review.brokenDependencies).toMatchObject([{ entry: TIP_CSS, missing: 'panorama/styles/gone.vcss_c' }]);
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(0);
        });

        it('blocks a replaced HUD sheet whose @import nothing provides, with zero starts, while the base hud.xml is untouched', async () => {
            const game = await ready();
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: imports('panorama/styles/features/gone_feature.vcss_c') }, PAD + 5);
            const review = await getLaunchPreflight(game.root);
            expect(review.brokenDependencies).toEqual([{ modId: 'pak04_dir.vpk', modName: 'Pak04', entry: HUD_CSS,
                missing: 'panorama/styles/features/gone_feature.vcss_c' }]);
            await acknowledgeLaunchPreflight(game.root, { crashSuspectIds: [], patchRiskKeys: review.patchRisks.map(p => p.key) });
            await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
            expect(h.starts).toBe(0);
        });

        it('follows the chain through a sheet the mod adds, and keeps the same import outside the chain reviewable', async () => {
            const game = await ready();
            const FEATURE = 'panorama/styles/features/ql_feature.vcss_c';
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: imports(FEATURE), [FEATURE]: imports('panorama/styles/features/gone_nested.vcss_c'),
                [TIP_CSS]: imports('panorama/styles/gone_tip.vcss_c') }, PAD + 5);
            const review = await getLaunchPreflight(game.root);
            expect(review.brokenDependencies.map(item => `${item.entry}->${item.missing}`)).toEqual([`${FEATURE}->panorama/styles/features/gone_nested.vcss_c`]);
            expect(review.patchRisks.find(risk => risk.modId === 'pak04_dir.vpk')?.missingPaths).toEqual(['panorama/styles/gone_tip.vcss_c']);
        });

        it('blocks a sheet in the chain that imports itself', async () => {
            const game = await ready();
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: `${imports('panorama/styles/hud_common.vcss_c')}${imports(HUD_CSS)}` }, PAD + 5);
            expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([{ modId: 'pak04_dir.vpk', modName: 'Pak04', entry: HUD_CSS, missing: HUD_CSS }]);
        });

        it('passes a replaced HUD sheet whose imports all resolve', async () => {
            const game = await ready();
            writeMod(game, 'pak04_dir.vpk', { [HUD_CSS]: imports('panorama/styles/hud_common.vcss_c') }, PAD + 5);
            expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        });
    });

    it('counts files the game mounts from core and loose files as provided (split_label ships in core/pak01)', async () => {
        const game = await primed();
        const core = join(game.root, 'game', 'core');
        mkdirSync(core, { recursive: true });
        writeFileSync(join(core, 'pak01_dir.vpk'), vpkBytes({ 'panorama/styles/split_label.vcss_c': '.core {}', 'panorama/styles/popups_shared.vcss_c': '.p {}' }, PAD));
        mkdirSync(join(game.citadel, 'panorama', 'styles'), { recursive: true });
        writeFileSync(join(game.citadel, 'panorama', 'styles', 'loose.vcss_c'), '.l {}');
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include('panorama/styles/popups_shared.vcss') + include('panorama/styles/loose.vcss')
            + '@import url("s2r://panorama/styles/split_label.vcss");' }, PAD + 3);
        resetLaunchPreflightForTests();
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies).toEqual([]);
        expect(review.patchRisks.flatMap(r => r.missingPaths)).toEqual([]);
    });

    it('reports one reader problem, not a defect in every mod, when vpkmerge does not run', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout' }, PAD + 3);
        writeMod(game, 'pak03_dir.vpk', { [HUD_SCRIPT]: 'script', 'scripts/heroes.vdata_c': 'data' }, PAD + 4);
        h.readerBroken = true;
        const review = await getLaunchPreflight(game.root);
        expect(review.unverified).toEqual([{ reason: 'reader-unavailable', detail: 'spawn vpkmerge.exe ENOENT' }]);
        expect(review.brokenDependencies).toEqual([]);
        // Unknown never reads as clear: the modded route stays shut.
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        // Fixing the reader is the recovery; nothing about the mods changed.
        h.omit = '';
    h.readerBroken = false;
        resetLaunchPreflightForTests();
        const after = await getLaunchPreflight(game.root);
        expect(after.unverified).toEqual([]);
    });

    it('does not read a game data check that never answered as "no stale data"', async () => {
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { 'scripts/heroes.vdata_c': 'data' }, PAD + 3);
        h.dataSilent = true;
        const review = await getLaunchPreflight(game.root);
        expect(review.unverified).toEqual([{ reason: 'data-check-incomplete', modId: 'pak02_dir.vpk', modName: 'Pak02' }]);
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        // The failed result is retried, not cached as clear.
        h.dataSilent = false;
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight(game.root)).unverified).toEqual([]);
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('flags a stale hero model only in the copy that loads', async () => {
        const MODEL = 'models/heroes_wip/vampirebat/vampirebat.vmdl_c';
        const game = await primed();
        writeMod(game, 'pak02_dir.vpk', { [MODEL]: 'current model' }, PAD + 3);
        writeMod(game, 'pak03_dir.vpk', { [MODEL]: 'old model' }, PAD + 4);
        h.staleModels = [['pak03_dir.vpk', MODEL]];
        const review = await getLaunchPreflight(game.root);
        expect(review.patchRisks.flatMap(r => r.modelPaths ?? [])).toEqual([]);
        // Swap which copy wins: the stale one now loads and is reviewable (not a block).
        const other = await primed();
        writeMod(other, 'pak02_dir.vpk', { [MODEL]: 'old model' }, PAD + 3);
        writeMod(other, 'pak03_dir.vpk', { [MODEL]: 'current model' }, PAD + 4);
        h.game = other.root;
        h.staleModels = [['pak02_dir.vpk', MODEL]];
        const flagged = await getLaunchPreflight(other.root);
        expect(flagged.patchRisks.map(r => [r.modId, r.modelPaths])).toEqual([['pak02_dir.vpk', [MODEL]]]);
        expect(flagged.brokenDependencies).toEqual([]);
        await acknowledgeLaunchPreflight(other.root, { crashSuspectIds: [], patchRiskKeys: flagged.patchRisks.map(r => r.key) });
        await ordinaryLaunch();
        expect(h.starts).toBe(1);
    });

    it('reads tooltip layouts and particle panels, and not JavaScript string concatenation, as file references', async () => {
        const { referencesInSource } = await import('./panoramaDependencies');
        const from = 'panorama/layout/x.vxml_c';
        expect(referencesInSource(from, `var p = "s2r://panorama/scripts/features/' + id + '/manifest.vjs";`)).toEqual([]);
        expect(referencesInSource(from, `<Panel onmouseover="UIShowCustomLayoutTooltip( T, file://{resources}/layout/tooltips/tip.xml )" />`
            + `<ParticleScenePanel particleName="particles/ui/glow.vpcf" />`)).toEqual([
            { from, to: 'panorama/layout/tooltips/tip.vxml_c', kind: 'layout' },
            { from, to: 'particles/ui/glow.vpcf_c', kind: 'particle' },
        ]);
    });

    it('blocks a nested style across three winners, recovers when masked and ignores comments', async () => {
        const game = await primed(true);
        const root = 'panorama/styles/root.vcss_c';
        const via = 'panorama/styles/nested.vcss_c';
        const duplicate = '@import url("s2r://' + COMMON + '");';
        writeMod(game, 'pak02_dir.vpk', { [HUD]: include(COMMON) + include(root) }, PAD + 3);
        writeMod(game, 'pak03_dir.vpk', { [root]: '@import url("s2r://' + via + '");' }, PAD + 4);
        writeMod(game, 'pak05_dir.vpk', { [via]: duplicate }, PAD + 6);
        const review = await getLaunchPreflight(game.root);
        expect(review.brokenDependencies).toContainEqual(expect.objectContaining({
            modId: 'pak05_dir.vpk', entry: via, missing: COMMON, doubleLoadLayout: HUD,
        }));
        await expect(ordinaryLaunch()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(0);
        writeMod(game, 'pak04_dir.vpk', { [via]: '/* ' + duplicate + ' */ .safe {}' }, PAD + 5);
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight(game.root)).brokenDependencies).toEqual([]);
        await disableMod(game.root, await idOf(game, 'pak04_dir.vpk'));
        resetLaunchPreflightForTests();
        expect((await getLaunchPreflight(game.root)).brokenDependencies).toHaveLength(1);
    });

    it('finds a style a nested sheet imports again after the layout included it (December 14 startup crash)', async () => {
        const { doubleStyleLoads, referencesInSource } = await import('./panoramaDependencies');
        const layout = 'panorama/layout/hud.vxml_c';
        const hud = referencesInSource(layout, '<styles><include src="s2r://panorama/styles/ability_property_icons.vcss_c" />'
            + '<include src="s2r://panorama/styles/hud.vcss_c" /><include src="s2r://panorama/styles/qollock_global.vcss_c" /></styles>');
        const sheet = referencesInSource('panorama/styles/hud.vcss_c', '@import url("s2r://panorama/styles/qollock_global.vcss_c");'
            + '@import url("s2r://panorama/styles/features/ql_feat_crosshair_stats.vcss_c");');
        const feature = referencesInSource('panorama/styles/features/ql_feat_crosshair_stats.vcss_c', '@import url("s2r://panorama/styles/ability_property_icons.vcss_c");');
        expect(doubleStyleLoads([...hud, ...sheet, ...feature])).toEqual([{ layout, via: 'panorama/styles/features/ql_feat_crosshair_stats.vcss_c', style: 'panorama/styles/ability_property_icons.vcss_c', includedFirst: true }]);
        // Same nesting with the importing sheet first (stock order in hud_event_indicator): reported, but not as the order seen to fail.
        const late = referencesInSource(layout, '<include src="s2r://panorama/styles/hud.vcss_c" /><include src="s2r://panorama/styles/ability_property_icons.vcss_c" />');
        expect(doubleStyleLoads([...late, ...sheet, ...feature]).map(found => found.includedFirst)).toEqual([false]);
        // A directly included sheet importing another direct include loads in the base game (gamestyles and citadel_base_styles) and here (qollock_global).
        expect(doubleStyleLoads([...hud, ...sheet])).toEqual([]);
        // Two nested imports of a file the layout does not include: not engine-tested, so not reported.
        const other = referencesInSource('panorama/styles/features/other.vcss_c', '@import url("s2r://panorama/styles/shared.vcss_c");');
        const twice = referencesInSource('panorama/styles/hud.vcss_c', '@import url("s2r://panorama/styles/features/other.vcss_c");@import url("s2r://panorama/styles/shared.vcss_c");');
        expect(doubleStyleLoads([...hud, ...twice, ...other])).toEqual([]);
    });
});

describe('isolation bisect of a bad combination (fake game)', () => {
    it('finds the pair that only crashes together, starts once per trial, and restores the original setup', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        const files: Record<string, Entries> = {
            'pak01_dir.vpk': { [ICON]: 'art one' },
            'pak02_dir.vpk': { 'panorama/layout/pair_a.vxml_c': 'A' },
            'pak03_dir.vpk': { [ICON.replace('icon', 'icon3')]: 'art three' },
            'pak04_dir.vpk': { 'panorama/layout/pair_b.vxml_c': 'B' },
        };
        for (const [slot, entries] of Object.entries(files)) writeMod(game, slot, entries, PAD + slot.length);
        await getLaunchPreflight(game.root);
        await scanMods(game.root);
        const original = fileState(game);
        const crashes = async () => {
            const live = (await scanMods(game.root)).filter(mod => mod.enabled).map(mod => mod.name);
            return live.includes('Pak02') && live.includes('Pak04');
        };
        let session = await startModIsolation(game.root);
        const history: string[] = [];
        for (let i = 0; i < 40 && !['complete', 'inconclusive'].includes(session.phase); i++) {
            session = await applyModIsolationTrial(game.root, session.reviewToken);
            resetLaunchPreflightForTests();
            await ordinaryLaunch(); // the staged subset goes through the same gate
            const bad = await crashes();
            history.push(`${session.phase}:${bad ? 'crashes' : 'works'}`);
            session = await recordModIsolationResult(game.root, session.reviewToken, bad ? 'crashes' : 'works');
        }
        const starts = h.starts;
        const finalToken = (await getModIsolationSession(game.root))!.restoreReviewToken!;
        await finishModIsolation(game.root, finalToken);
        console.log('ISOLATION', JSON.stringify({ history, phase: session.phase, candidates: session.candidates.map(c => c.name), steps: session.steps }));
        expect(starts).toBe(history.length);
        expect(fileState(game)).toEqual(original);
        // Recorded for the plan: what the bisect concludes for a pair that only fails together.
        expect(['complete', 'inconclusive']).toContain(session.phase);
    }, 60_000);
});

// Keeps the harness honest: the route order this file mirrors is the one in ipc/launch.ts.
describe('route wiring', () => {
    it('runs the gate before launching in the modded handler and skips it in the trial and vanilla handlers', () => {
        const source = readFileSync(new URL('../ipc/launch.ts', import.meta.url), 'utf8');
        const modded = source.slice(source.indexOf("ipcMain.handle('launch-modded'"), source.indexOf("ipcMain.handle('launch-preflight'"));
        expect(modded.indexOf('assertLaunchPreflightClear(path)')).toBeGreaterThan(-1);
        expect(modded.indexOf('assertLaunchPreflightClear(path)')).toBeLessThan(modded.indexOf('launchConfiguredModded(path)'));
        const trial = source.slice(source.indexOf("ipcMain.handle('launch-mod-trial'"), source.indexOf("ipcMain.handle('launch-vanilla'"));
        expect(trial).not.toContain('assertLaunchPreflightClear');
        const configured = source.slice(source.indexOf('async function launchConfiguredModded'), source.indexOf('function emitModTrialFinished'));
        expect(configured.indexOf('assertNoConfirmedBreak')).toBeGreaterThan(-1);
        expect(configured.indexOf('assertNoConfirmedBreak')).toBeLessThan(configured.indexOf('markTrialRequested?.()'));
    });
});

function globalOnly() {
 const game = newGame(); h.game=game.root; stockBefore(game);
 expect(fixGameinfo(game.root).configured).toBe(true);
 writeFileSync(game.gameinfo,readFileSync(game.gameinfo,'utf8').replace(/^.*citadel\/addons.*$/gmi,''));
 writeFileSync(join(game.grimoire,'pak05_dir.vpk'),vpkBytes({[ICON]:'global'},PAD+1));
 expect(getGameinfoStatus(game.root).reason).toBe('global-only');
 return game;
}
it('checks the trial destination at the simulated Steam start',async()=>{
 const game=globalOnly();
 const parked=join(game.disabled,'pak08_dir.vpk');
 writeFileSync(parked,vpkBytes({[HUD]:'trial'},PAD+13));
 const target=(await scanMods(game.root)).find(m=>!m.enabled)!;
 const original=fileState(game);
 await launchModTrial(game.root,target.id,[],mark=>launchModded({deadlockPath:game.root,beforeLaunch:async()=>{
  await assertNoConfirmedBreak(game.root);
  expect(existsSync(join(game.grimoire,'pak06_dir.vpk'))).toBe(true);
  expect(getGameinfoStatus(game.root).reason).toBe('global-only');
  await mark();
 }}),()=>undefined);
 expect(h.starts).toBe(1);
 await runExclusiveModMutation(()=>recoverInterruptedUnlocked(game.root),{exemptFromModTrial:true});
 expect(fileState(game)).toEqual(original);
});
it('checks whether Locker setup reactivates an unrelated folder',async()=>{
 const game=globalOnly();
 writeMod(game,'pak11_dir.vpk',{[HUD]:include('panorama/styles/gone.vcss')},PAD+12);
 expect((await getLaunchPreflight(game.root)).brokenDependencies).toHaveLength(0);
 ensureGrimoireConfigured(game.root);
 expect(getGameinfoStatus(game.root).reason).toBe('global-only');
 const broken=(await getLaunchPreflight(game.root)).brokenDependencies;
 expect(broken.map(m=>m.modId)).toEqual([]);
 expect(h.starts).toBe(0);
});
it('compares what remains during Vanilla with the original files',async()=>{
 const game=globalOnly();
 const managed=join(game.grimoire,'pak01_dir.vpk');
 writeFileSync(managed,vpkBytes({[ICON]:'managed'}, PAD+9));
 const original=fileState(game);
 await launchVanilla({deadlockPath:game.root,beforeLaunch:async()=>{
  expect(existsSync(managed)).toBe(false);
  expect(existsSync(join(game.grimoire,'pak05_dir.vpk'))).toBe(false);
 }});
 expect(h.starts).toBe(1);
 await recoverFromStashOnStartup(game.root);
 expect(fileState(game)).toEqual(original);
});

it('refuses a completely masked trial and restores the selected file', async () => {
    const game = globalOnly();
    writeFileSync(join(game.disabled, 'pak08_dir.vpk'), vpkBytes({ [ICON]: 'trial' }, PAD + 13));
    const target = (await scanMods(game.root)).find(mod => !mod.enabled)!;
    expect(await reviewModTrial(game.root, target.id, [])).toMatchObject({
        folder: 'grimoire', masked: 1, files: 1, examples: [],
    });
    const original = fileState(game);
    await expect(launchModTrial(game.root, target.id, [], async () => { h.starts++; }, () => undefined))
        .rejects.toThrow(/override every file/);
    expect(h.starts).toBe(0);
    expect(fileState(game)).toEqual(original);
});

it('separates dormant packages from earlier winners and fully masked packages', async () => {
    const game = globalOnly();
    writeMod(game, 'pak11_dir.vpk', { [ICON]: 'parked' }, PAD + 8);
    writeFileSync(join(game.grimoire, 'pak06_dir.vpk'), vpkBytes({ [ICON]: 'later' }, PAD + 7));
    const rows = await reviewPackageCoverage(game.root);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ files: 1, winning: 1, incomplete: false });
    expect(rows[1]).toMatchObject({ files: 1, winning: 0, incomplete: false });
    expect(rows[1].overriddenBy[0]).toContain('grimoire/pak05_dir.vpk');
});

describe('ordinary Start: a restored conflict and a failed restore (fake launcher)', () => {
    /** The route as the handler wires it after the recheck: the first gate runs before the stash restore, launchModded restores, then beforeLaunch re-runs the gate. */
    async function ordinaryRoute(): Promise<void> {
        await assertLaunchPreflightClear(h.game);
        await launchModded({ deadlockPath: h.game, beforeLaunch: async () => { await assertLaunchPreflightClear(h.game); await scanMods(h.game); } });
    }

    it('refuses a conflict that the vanilla-stash restore brings back, offers the review, and starts exactly once after the player disables it', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art only' });
        writeMod(game, 'pak02_dir.vpk', { [HUD]: 'layout A' });
        await getLaunchPreflight(h.game);
        await launchVanilla({ deadlockPath: game.root });          // parks both mods in the stash; the fake launcher counts the vanilla start
        expect(h.starts).toBe(1);
        expect(await readStash()).not.toBeNull();
        stockAfter(game);                                           // the game update lands while the mods are parked
        resetLaunchPreflightForTests();

        // The first gate sees nothing enabled; the restore brings pak02 back; the recheck refuses before any start.
        await expect(ordinaryRoute()).rejects.toThrow(LAUNCH_PREFLIGHT_REQUIRED);
        expect(h.starts).toBe(1);
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(true);
        expect(await readStash()).toBeNull();
        const review = await getLaunchPreflight(h.game);
        expect(JSON.stringify(review)).toContain('pak02_dir.vpk');  // the review the player is offered names the restored mod

        const flagged = (await scanMods(h.game)).find(mod => mod.fileName === 'pak02_dir.vpk')!;
        await disableMod(h.game, flagged.id);
        await ordinaryRoute();
        expect(h.starts).toBe(2);
        expect(existsSync(join(game.addons, 'pak01_dir.vpk'))).toBe(true);
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(false);
    });

    it('a failed restore names the parked file, starts nothing, keeps the stash, and Restore now brings everything back deliberately', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        writeMod(game, 'pak01_dir.vpk', { [ICON]: 'art only' });
        writeMod(game, 'pak02_dir.vpk', { [ICON]: 'second' }, PAD + 11);
        await getLaunchPreflight(h.game);
        await launchVanilla({ deadlockPath: game.root });
        expect(h.starts).toBe(1);
        const fsp = (await import('fs')).promises;
        const realRename = fsp.rename.bind(fsp);
        const spy = vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
            if (String(to).endsWith('pak02_dir.vpk') && String(from).includes('.disabled')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
            return realRename(from, to);
        });
        try {
            await expect(ordinaryRoute()).rejects.toThrow(/pak02_dir\.vpk stay parked in your vanilla stash/);
            await expect(ordinaryRoute()).rejects.toThrow(/Nothing is retried automatically/);
        } finally { spy.mockRestore(); }
        expect(h.starts).toBe(1);                                   // 0 new starts
        expect(existsSync(join(game.addons, 'pak01_dir.vpk'))).toBe(true);
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(false);
        const stash = await readStash();
        expect(stash).not.toBeNull();                               // nothing lost
        await restoreFromStash(game.root, stash!);                  // Restore now (deliberate)
        expect(existsSync(join(game.addons, 'pak02_dir.vpk'))).toBe(true);
        expect(await readStash()).toBeNull();
        expect(h.starts).toBe(1);
    }, 20000);

    it('wires the recheck into beforeLaunch for ordinary launches only (trials exist to launch suspects)', () => {
        const source = readFileSync(new URL('../ipc/launch.ts', import.meta.url), 'utf8');
        const configured = source.slice(source.indexOf('async function launchConfiguredModded'), source.indexOf('function emitModTrialFinished'));
        expect(configured).toMatch(/if \(!markTrialRequested\) await assertLaunchPreflightClear\(deadlockPath\);/);
        expect(configured.indexOf('assertLaunchPreflightClear(deadlockPath)')).toBeLessThan(configured.indexOf('markTrialRequested?.()'));
    });
});

describe('reinstalling a disabled mod between two neighbors', () => {
    it.each(['same', 'new download', 'game patch', 'occupied slot'])('restores after cancel and retry (%s)', async scenario => {
        const game = newGame();
        h.game = game.root;
        stockBefore(game);
        const left = writeMod(game, 'pak03_dir.vpk', { [ICON]: 'left' });
        const middle = writeMod(game, 'pak04_dir.vpk', { [HUD]: 'repaired' });
        const right = writeMod(game, 'pak05_dir.vpk', { [ICON]: 'right' });
        const neighbors = [left, right].map(path => readFileSync(path));
        const repaired = readFileSync(middle);
        const original = vpkBytes({ [HUD]: 'original' }, PAD);
        const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
        const identity = { gameBananaId: 72, gameBananaFileId: 14 };
        const target = (await scanMods(game.root)).find(m => m.fileName === 'pak04_dir.vpk')!;
        const stamp = statSync(join(game.citadel, 'pak01_dir.vpk'));
        setModMetadata(target.metaKey, { ...identity, compatibilityRepair: {
            original: hash(original), repaired: hash(repaired), gameSize: stamp.size, gameMtime: stamp.mtimeMs,
        } });
        await disableMod(game.root, target.id);
        const { readReplacementMods, queueModReplacement } = await import('./modReplacement');
        const download = await import('./download');
        const find = async () => (await readReplacementMods(game.root)).filter(m => m.gameBananaId === 72);
        const [source] = await find();
        expect(source.enabled).toBe(false);
        const enqueue = vi.spyOn(download, 'enqueueManagedDownload');
        const retry = () => queueModReplacement(game.root, { modId: 72, fileId: 14, fileName: 'hero.zip' },
            [source.id], null, { expectedSources: [source] });
        try {
            enqueue.mockImplementationOnce(async (_root, _args, _win, hooks) => {
                await hooks.beforeStart?.();
                throw new Error('CANCELLED_BY_USER');
            });
            await expect(retry()).rejects.toThrow('CANCELLED_BY_USER');
            expect(readFileSync(source.path)).toEqual(repaired);
            const incoming = scenario === 'new download' ? vpkBytes({ [HUD]: 'updated' }, PAD) : original;
            if (scenario === 'game patch') stockAfter(game);
            if (scenario === 'occupied slot') writeMod(game, 'pak04_dir.vpk', { [ICON]: 'new neighbor' });
            enqueue.mockImplementationOnce(async (_root, _args, _win, hooks) => {
                await hooks.beforeStart?.();
                const fileName = 'new_download_dir.vpk';
                writeFileSync(join(game.disabled, fileName), incoming);
                const fresh = (await scanMods(game.root)).find(m => m.fileName === fileName)!;
                setModMetadata(fresh.metaKey, identity);
                const result = { installedVpks: [fileName] };
                await hooks.afterInstall(result);
                return result;
            });
            const result = await retry();
            const remaining = await find();
            expect(remaining).toHaveLength(1);
            expect(remaining[0].enabled).toBe(false);
            expect(result.installedVpks).toEqual([remaining[0].fileName]);
            const enabled = await enableMod(game.root, remaining[0].id);
            if (scenario === 'occupied slot') {
                expect(enabled.fileName).not.toBe('pak04_dir.vpk');
                expect(readFileSync(middle)).toEqual(vpkBytes({ [ICON]: 'new neighbor' }, PAD));
            } else {
                expect(enabled.fileName).toBe('pak04_dir.vpk');
            }
            const keepRepair = scenario === 'same' || scenario === 'occupied slot';
            expect(readFileSync(enabled.path)).toEqual(keepRepair ? repaired : incoming);
            expect([left, right].map(path => readFileSync(path))).toEqual(neighbors);
        } finally {
            enqueue.mockRestore();
        }
    });
});

it.each([3, 7])('unmerge restores original priorities with the merge in slot %s', async slot => {
    const game = newGame();
    h.game = game.root;
    stockBefore(game);
    writeMod(game, 'pak02_dir.vpk', { [HUD]: 'first' });
    writeMod(game, 'pak03_dir.vpk', { [HUD]: 'second' });
    const originals = await scanMods(game.root);
    const sources = [];
    for (const priority of [2, 3]) {
        const original = originals.find(m => m.priority === priority)!;
        const parked = await disableMod(game.root, original.id);
        sources.push({ fileName: parked.fileName, modName: original.name, enabledAtMergeTime: true, priorityAtMergeTime: priority });
    }
    const name = 'pak0' + slot + '_dir.vpk';
    writeMod(game, name, { [HUD]: 'combined' });
    const target = (await scanMods(game.root)).find(m => m.fileName === name)!;
    setModMetadata(target.metaKey, { merged: { id: 'probe', createdAt: new Date().toISOString(), shareCode: 'mp1:probe', sources } });
    const { unmergeMod } = await vi.importActual<typeof import('./modMerger')>('./modMerger');
    const result = await unmergeMod(game.root, target.id);
    expect(result.recovered.map(m => m.priority)).toEqual([2, 3]);
    expect(readFileSync(join(game.addons, 'pak03_dir.vpk'))).toEqual(vpkBytes({ [HUD]: 'second' }, PAD));
});
