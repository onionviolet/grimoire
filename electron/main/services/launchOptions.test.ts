import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'fs';
import type { SpawnOptions } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { isSteamRunning, decideLaunchOptionsSync } from './launchOptions';

const fixture = vi.hoisted(() => ({ command: '' }));

// pgrep cannot run on Windows. Replace only its executable with a Node fixture,
// keeping the real child process, arguments, options and exit-code handling.
vi.mock('child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('child_process')>();
    return {
        ...actual,
        spawn: (command: string, args: string[], options: SpawnOptions) => {
            if (command !== 'pgrep') throw new Error(`Unexpected command: ${command}`);
            return actual.spawn(process.execPath, [fixture.command, ...args], options);
        },
    };
});

let root: string;
let argvLog: string;
let realPlatform: PropertyDescriptor | undefined;

function setPlatform(value: NodeJS.Platform) {
    Object.defineProperty(process, 'platform', { value, configurable: true });
}

/** Args of every pgrep invocation since the last reset, one per line. */
function pgrepCalls(): string[] {
    if (!existsSync(argvLog)) return [];
    return readFileSync(argvLog, 'utf8').split('\n').filter(Boolean);
}

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'grimoire-launchopts-'));
    argvLog = join(root, 'pgrep-argv.txt');

    fixture.command = join(root, 'pgrep.cjs');
    writeFileSync(
        fixture.command,
        [
            "const { appendFileSync } = require('node:fs');",
            "const args = process.argv.slice(2).join(' ');",
            "appendFileSync(process.env.GRIMOIRE_TEST_LOG, args + '\\n');",
            'process.exit(args.includes(process.env.GRIMOIRE_TEST_MATCH) ? 0 : 1);',
        ].join('\n') + '\n',
    );
    vi.stubEnv('GRIMOIRE_TEST_LOG', argvLog);
    realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
});

afterAll(() => {
    vi.unstubAllEnvs();
    if (realPlatform) Object.defineProperty(process, 'platform', realPlatform);
    rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
    rmSync(argvLog, { force: true });
    // A pattern no invocation can contain, so "nothing is running" is the default.
    vi.stubEnv('GRIMOIRE_TEST_MATCH', '__no_match__');
});

describe('isSteamRunning on darwin', () => {
    beforeEach(() => setPlatform('darwin'));

    it('detects the bottle Steam, which is a Windows steam.exe under Wine', async () => {
        // The regression this guards: `pgrep -x steam` matches the *native*
        // client only. With only that probe, a running bottle Steam reads as
        // "not running" and syncLaunchOptionsToSteam rewrites a localconfig.vdf
        // Steam is holding open, losing the user's launch options on shutdown.
        process.env.GRIMOIRE_TEST_MATCH = 'steam\\.exe';
        expect(await isSteamRunning()).toBe(true);
    });

    it('still detects a native Steam client', async () => {
        process.env.GRIMOIRE_TEST_MATCH = '-x steam';
        expect(await isSteamRunning()).toBe(true);
    });

    it('reports not running only when neither Steam is up', async () => {
        expect(await isSteamRunning()).toBe(false);
    });

    it('probes both the native and the bottled Steam', async () => {
        await isSteamRunning();
        const calls = pgrepCalls();
        expect(calls).toHaveLength(2);
        expect(calls).toContain('-x steam');
        expect(calls).toContain('-f steam\\.exe');
    });
});

describe('isSteamRunning on linux', () => {
    beforeEach(() => setPlatform('linux'));

    it('matches the client binary by exact name', async () => {
        process.env.GRIMOIRE_TEST_MATCH = '-x steam';
        expect(await isSteamRunning()).toBe(true);
    });

    // -f would match any process with "steam" anywhere in its argv, including
    // Grimoire itself when a Steam path is on the command line.
    it('does not fall back to a full-cmdline match', async () => {
        await isSteamRunning();
        expect(pgrepCalls()).toEqual(['-x steam']);
    });
});

describe('decideLaunchOptionsSync', () => {
    const write = (value: string) => ({ kind: 'write', value });
    const steamChanged = { kind: 'steam-changed' };
    const inSync = { kind: 'in-sync' };

    it('never clears Steam options when the user has not saved the card', () => {
        expect(decideLaunchOptionsSync('', false, '-high -nojoy', '-high -nojoy')).toEqual(inSync);
        expect(decideLaunchOptionsSync('', false, '-high -nojoy', null)).toEqual(inSync);
    });

    it('clears Steam options on a saved empty value only while Steam still holds the baseline', () => {
        expect(decideLaunchOptionsSync('', true, '-high', '-high')).toEqual(write(''));
        expect(decideLaunchOptionsSync('', true, '-high', null)).toEqual(steamChanged);
        expect(decideLaunchOptionsSync('', true, '-high', '-old')).toEqual(steamChanged);
    });

    it('does not create an empty entry when nothing is set', () => {
        expect(decideLaunchOptionsSync('', true, null, null)).toEqual(inSync);
        expect(decideLaunchOptionsSync('', false, null, null)).toEqual(inSync);
    });

    it('fills an empty Steam entry whatever the baseline', () => {
        expect(decideLaunchOptionsSync('-high', false, null, null)).toEqual(write('-high'));
        expect(decideLaunchOptionsSync('-high', true, '', null)).toEqual(write('-high'));
    });

    it('replaces Steam when it still holds the value Grimoire last saw', () => {
        expect(decideLaunchOptionsSync('-high', true, '-nojoy', '-nojoy')).toEqual(write('-high'));
    });

    it('leaves Steam alone when the player changed it since', () => {
        expect(decideLaunchOptionsSync('-high', true, '-nojoy -condebug', '-nojoy')).toEqual(steamChanged);
    });

    it('treats a missing baseline as changed in Steam', () => {
        const saved = '+con_logfile qollock_console.log';
        const steam = '+closecaption true +con_logfile qollock_console.log -condebug';
        expect(decideLaunchOptionsSync(saved, false, steam, null)).toEqual(steamChanged);
    });

    it('skips the write when Steam already has the saved value', () => {
        expect(decideLaunchOptionsSync('-high', true, '-high', null)).toEqual(inSync);
        expect(decideLaunchOptionsSync('-high', true, '-high', '-old')).toEqual(inSync);
    });
});
