import { describe, expect, it } from 'vitest';
import { decodeCrashDump, fatalResourceError, gameContinued, scriptError, sessionForCrash, steamGameSessions } from './crashEvidence';

export function dumpFixture(comments: string, time: number, pid = 123): Buffer {
    const comment = Buffer.from(comments);
    const directory = 32;
    const misc = 56;
    const dump = Buffer.alloc(68 + comment.length);
    dump.write('MDMP');
    dump.writeUInt32LE(2, 8);
    dump.writeUInt32LE(directory, 12);
    dump.writeUInt32LE(Math.floor(time / 1000), 20);
    dump.writeUInt32LE(15, directory);
    dump.writeUInt32LE(12, directory + 4);
    dump.writeUInt32LE(misc, directory + 8);
    dump.writeUInt32LE(10, directory + 12);
    dump.writeUInt32LE(comment.length, directory + 16);
    dump.writeUInt32LE(68, directory + 20);
    dump.writeUInt32LE(12, misc);
    dump.writeUInt32LE(1, misc + 4);
    dump.writeUInt32LE(pid, misc + 8);
    comment.copy(dump, 68);
    return dump;
}

const hudFatal = "FATAL ERROR: Unable to load layout file 'file://{resources}/layout/hud.xml'.";

describe('fatal crash diagnostics', () => {
    it('reads a named HUD failure and its parsing detail from minidump comments', async () => {
        const bytes = dumpFixture(`${hudFatal}\n315(4.2): Parsing error on panorama\\layout\\hud.xml(395,5): Unrecognized panel type: CitadelChatWheel`, 1700000000000);
        const evidence = await decodeCrashDump(async (offset, length) => bytes.subarray(offset, offset + length), bytes.length);
        expect(evidence).toMatchObject({ pid: 123, createdAt: 1700000000000, entry: 'panorama/layout/hud.vxml_c' });
        expect(evidence?.error).toContain('CitadelChatWheel');
    });

    it('uses the layout path rather than the missing child name', () => {
        expect(fatalResourceError("FATAL ERROR: Unable to find child 'HealthBar_Fill' in layout file 'panorama\\layout\\citadel_hud_top_bar_player.xml'"))
            .toMatchObject({ entry: 'panorama/layout/citadel_hud_top_bar_player.vxml_c' });
    });

    it('attributes wrapped child failures to the explicitly named layout, never nearby paths', () => {
        const fatal = "FATAL ERROR: Unable to find child 'BotDrillDropdown'";
        expect(fatalResourceError(fatal + '\nin layout file: panorama/layout/menu.vxml_c'))
            .toMatchObject({ entry: 'panorama/layout/menu.vxml_c' });
        expect(fatalResourceError(fatal + " in layout file:\n'file://{resources}/layout/menu.xml'"))
            .toMatchObject({ entry: 'panorama/layout/menu.vxml_c' });
        expect(fatalResourceError(fatal + "\nWarning: 'panorama/layout/elsewhere.xml'")).toBeNull();
        expect(fatalResourceError(fatal + ' in layout file panorama/layout/../bad.xml')).toBeNull();
        expect(fatalResourceError(fatal + ' in layout file scripts/data.vdata')).toBeNull();
        expect(fatalResourceError(fatal + ' in layout a.xml in layout panorama/layout/b.xml')).toBeNull();
    });

    it('reads a required layout the engine marks corrupt (Dec 14 startup crash, real dump lines)', () => {
        const comments = [
            "Assert( Content being marked corrupt.  bMissingFilesOnly = false, pFile specified as 'file://{resources}/layout/hud.xml', reason: 'Failed to load a layout that is required.' ) basefilesystem.cpp(6414)",
            '319(4.307322):  ***** Parsing error on panorama\\layout\\hud.xml:  Failed to add include for file: s2r://panorama/styles/hud.vcss_c',
            '317(4.307211):  ***** Parsing error on panorama\\styles\\features\\ql_feat_crosshair_stats.css(1):  panorama\\styles\\features\\ql_feat_crosshair_stats.css is trying to import s2r://panorama/styles/ability_property_icons.vcss_c, but that file has already been included either from the layout file directly, or from a different @import.',
        ].join('\n');
        const found = fatalResourceError(comments);
        expect(found).toMatchObject({ entry: 'panorama/layout/hud.vxml_c' });
        expect(found?.error).toContain('Failed to add include');
        // A corrupt-content note for a file the game does not require is not a fatal error.
        expect(fatalResourceError("Content being marked corrupt.  bMissingFilesOnly = true, pFile specified as 'file://{resources}/layout/hud.xml', reason: 'Missing file.'")).toBeNull();
    });

    it('supports a fatal vdata resource error', () => {
        expect(fatalResourceError("FATAL ERROR: Unable to load 'scripts/abilities.vdata': Unknown enum value"))
            .toMatchObject({ entry: 'scripts/abilities.vdata_c' });
    });

    it.each([
        'Access violation in client.dll',
        "Warning: failed loading 'panorama/layout/hud.xml'",
        'Parsing error on panorama/layout/hud.xml: unsupported panel',
        "FATAL ERROR: could not load 'panorama/layout/../../secret.xml'",
        "FATAL ERROR: GPU device lost; last loaded 'materials/foo.vtex_c'",
    ])('does not blame a mod from incidental or unrelated diagnostics: %s', message => {
        expect(fatalResourceError(message)).toBeNull();
    });

    it('rejects truncated and out-of-bounds stream directories', async () => {
        const bytes = dumpFixture(hudFatal, 1700000000000);
        bytes.writeUInt32LE(0xffffffff, 12);
        await expect(decodeCrashDump(async (offset, length) => bytes.subarray(offset, offset + length), bytes.length)).rejects.toThrow('Invalid minidump range');
        await expect(decodeCrashDump(async () => Buffer.alloc(4), 40)).rejects.toThrow('Incomplete minidump');
    });

    it('does not read oversized comment streams or dump memory', async () => {
        const bytes = dumpFixture(hudFatal, 1700000000000);
        bytes.writeUInt32LE(100000000, 48);
        let largestRead = 0;
        expect(await decodeCrashDump(async (offset, length) => {
            largestRead = Math.max(largestRead, length);
            return bytes.subarray(offset, offset + length);
        }, bytes.length)).toBeNull();
        expect(largestRead).toBeLessThanOrEqual(32);
    });
});

describe('Steam crash correlation', () => {
    it('tracks the game rather than the launcher or crash reporter and handles PID reuse', () => {
        const log = [
            '[2026-10-07 06:10:00] AppID 1422450 adding PID 123 as a tracked process "C:\\Steam\\deadlock.exe" -steam',
            '[2026-10-07 06:10:30] AppID 1422450 no longer tracking PID 123, exit code 0',
            '[2026-10-07 06:12:32] AppID 1422450 adding PID 123 as a tracked process "C:\\Steam\\deadlock.exe" -steam',
            '[2026-10-07 06:12:40] AppID 1422450 adding PID 999 as a tracked process "C:\\Steam\\steamerrorreporter64.exe" -pid=123',
            '[2026-10-07 06:12:57] AppID 1422450 no longer tracking PID 999, exit code 0',
            '[2026-10-07 06:12:57] AppID 1422450 no longer tracking PID 123, exit code 1',
        ].join('\n');
        const sessions = steamGameSessions(log);
        expect(sessions).toHaveLength(2);
        const crash = { createdAt: new Date('2026-10-07T06:12:40').getTime(), pid: 123, entry: '', error: '' };
        expect(sessionForCrash(crash, sessions)?.startedAt).toBe(new Date('2026-10-07T06:12:32').getTime());
        expect(sessionForCrash({ ...crash, pid: 999 }, sessions)).toBeUndefined();
    });

    it('reads the session when Steam logs the whole command line inside the quotes (Dec 12 crash, real log format)', () => {
        // Copied from the real gameprocess_log.txt around the December 12 HUD crash. Launch options sit inside the quotes,
        // so a pattern that needs `deadlock.exe"` found no session and every such crash was stored as last-known.
        const log = [
            '[2026-12-12 16:46:59] AppID 1422450 adding PID 95388 as a tracked process "D:\\Steam\\steamapps\\common\\Deadlock\\game\\bin\\win64\\deadlock.exe -steam -console +closecaption true +con_logfile qollock_console.log"',
            '[2026-12-12 16:47:05] AppID 1422450 adding PID 94280 as a tracked process "D:\\Steam\\steamerrorreporter64.exe -pid=95388"',
            '[2026-12-12 16:47:38] AppID 1422450 no longer tracking PID 95388, exit code 1',
        ].join('\r\n');
        const sessions = steamGameSessions(log);
        expect(sessions).toEqual([{ pid: 95388, startedAt: new Date('2026-12-12T16:46:59').getTime(), endedAt: new Date('2026-12-12T16:47:38').getTime(), exitCode: 1 }]);
        const crash = { createdAt: new Date('2026-12-12T16:47:26').getTime(), pid: 95388, entry: 'panorama/layout/hud.vxml_c', error: '' };
        expect(sessionForCrash(crash, sessions)?.pid).toBe(95388);
        // A different executable whose name only ends in deadlock.exe is still not the game.
        expect(steamGameSessions('[2026-12-12 16:46:59] AppID 1422450 adding PID 7 as a tracked process "D:\\x\\notdeadlock.exe -steam"')).toEqual([]);
    });

    it('reads a script error from its opening line and never turns it into a crash suspect', () => {
        // Opening lines of the real December 16 dump. The game ran for another 2.5 hours.
        const comments = ['', 'JS(ql_local_tools.js:240:36)', 'TypeError: Internal error. Icu error.', 'JS Exception! *** Skipping rest of script *** ', '',
            'file:///vpk:D:/Steam/steamapps/common/Deadlock/game/citadel/grimoire/pak05.vpk:panorama/scripts/ql_local_tools.js', 'line:240, col:36'].join('\n');
        expect(scriptError(comments)).toBe('TypeError: Internal error. Icu error.\ncitadel/grimoire/pak05.vpk: panorama/scripts/ql_local_tools.js:240');
        const fatal = "FATAL ERROR: Unable to load layout file 'file://{resources}/layout/hud.xml'.";
        expect(fatalResourceError(`${comments}\n${fatal}`)).toBeNull();
        expect(scriptError(`error\n${fatal}\n${comments}`)).toBeNull();
        expect(scriptError('')).toBeNull();
    });

    it('says the game continued only when Steam recorded it', () => {
        const session = { pid: 1, startedAt: 0 };
        expect(gameContinued(1000, undefined)).toBe(false);
        expect(gameContinued(1000, session)).toBe(false);
        expect(gameContinued(1000, { ...session, endedAt: 13_000, exitCode: 1 })).toBe(false);
        expect(gameContinued(1000, { ...session, endedAt: 13_000, exitCode: 0 })).toBe(true);
        expect(gameContinued(1000, { ...session, endedAt: 6_146_000, exitCode: 1 })).toBe(true);
    });
});
