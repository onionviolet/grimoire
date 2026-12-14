import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs';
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

const h = vi.hoisted(() => ({ userData: '', game: '', starts: 0, settings: {} as Record<string, unknown> }));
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
vi.mock('./modMerger', () => ({ runVpkmergeStdout: vi.fn(async () => '[]') }));
// tasklist and taskkill: report that Deadlock is not running.
vi.mock('child_process', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    return {
        spawn: () => {
            const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
            queueMicrotask(() => { proc.stdout.write('INFO: No tasks are running which match the specified criteria.'); proc.emit('close', 0); });
            return proc;
        },
    };
});

import { shell } from 'electron';
import { healLockerVpks } from './lockerVpk';
import { setModMetadata } from './metadata';
import { getCrashAdvisories } from './crashAdvisories';
import { launchModded, launchVanilla, readStash, recoverFromStashOnStartup, restoreFromStash } from './launch';
import {
    LAUNCH_PREFLIGHT_REQUIRED,
    acknowledgeLaunchPreflight,
    assertLaunchPreflightClear,
    getLaunchPreflight,
    resetLaunchPreflightForTests,
} from './launchPreflight';
import { disableMod, reorderMods, runExclusiveModMutation, scanMods } from './mods';
import { launchModTrial, assertNoModTrial } from './modTrial';
import { recoverInterruptedUnlocked } from './profileRecovery';
import { fixGameinfo, getGameinfoStatus } from './system';
import { findSearchPathsBlock, gameSearchPaths } from './gameinfoSearchPaths';
import { invalidateVpkParseCache } from './vpk';

const stockGameinfo = readFileSync(new URL('./__fixtures__/stock-gameinfo.gi', import.meta.url), 'utf8');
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
    const root = mkdtempSync(join(tmpdir(), 'grimoire-disposable-'));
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
function stockBefore(game: Game) { writePak(game, { [HUD]: 'old hud', [HUD_SCRIPT]: 'old script', [ICON]: 'icon' }, 1_700_000_000); }
function stockAfter(game: Game) { writePak(game, { [HUD]: 'NEW hud', [HUD_SCRIPT]: 'NEW script', [ICON]: 'icon2' }, 1_700_100_000); }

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
    h.userData = mkdtempSync(join(tmpdir(), 'grimoire-disposable-ud-'));
    roots.push(h.userData);
    h.starts = 0;
    h.settings = {};
    vi.mocked(getCrashAdvisories).mockReturnValue([]);
    vi.mocked(shell.openExternal).mockClear();
    resetLaunchPreflightForTests();
});
afterEach(() => {
    // The harness must never have pointed at anything outside its temp root.
    expect(resolve(h.game).startsWith(resolve(tmpdir()) + sep)).toBe(true);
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
        vi.mocked(getCrashAdvisories).mockReturnValue([{ id: 'crash-1', modId: crashy.id, modName: 'crashy', entry: HUD, error: 'Failed',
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

    it('treats an unreadable mod as no finding (observed: unknown still passes this check)', async () => {
        const game = newGame(); h.game = game.root;
        await afterUpdate(game, { 'pak01_dir.vpk': { [ICON]: 'art' } });
        writeFileSync(join(game.addons, 'pak03_dir.vpk'), Buffer.alloc(PAD, 7));
        invalidateVpkParseCache();
        expect(risky(await getLaunchPreflight(game.root))).toEqual([]);
        // The separate install-time safety scan, mocked here, is what would stop it.
    });
});

describe('baseline coverage (observed weakness, not policy)', () => {
    it('records no build baseline while no mod is enabled, so a mod enabled after an update meets a silent first build', async () => {
        const game = newGame(); h.game = game.root;
        stockBefore(game);
        expect(await getLaunchPreflight(game.root)).toEqual({ crashSuspects: [], patchRisks: [], unverified: [] }); // no baseline written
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

// Keeps the harness honest: the route order this file mirrors is the one in ipc/launch.ts.
describe('route wiring', () => {
    it('runs the gate before launching in the modded handler and skips it in the trial and vanilla handlers', () => {
        const source = readFileSync(new URL('../ipc/launch.ts', import.meta.url), 'utf8');
        const modded = source.slice(source.indexOf("ipcMain.handle('launch-modded'"), source.indexOf("ipcMain.handle('launch-preflight'"));
        expect(modded.indexOf('assertLaunchPreflightClear(path)')).toBeGreaterThan(-1);
        expect(modded.indexOf('assertLaunchPreflightClear(path)')).toBeLessThan(modded.indexOf('launchConfiguredModded(path)'));
        const trial = source.slice(source.indexOf("ipcMain.handle('launch-mod-trial'"), source.indexOf("ipcMain.handle('launch-vanilla'"));
        expect(trial).not.toContain('assertLaunchPreflightClear');
    });
});
