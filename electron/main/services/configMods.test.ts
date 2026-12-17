import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import AdmZip from 'adm-zip';

const harness = vi.hoisted(() => ({ userData: '' }));
vi.mock('../utils/paths', () => ({
    getUserDataPath: () => harness.userData,
    getDevDeadlockPath: () => join(harness.userData, 'dev-deadlock'),
}));
vi.mock('./mods', () => ({ runExclusiveModMutation: <T>(fn: () => Promise<T>) => fn() }));

import { deleteConfigMod, installConfigDownload, listConfigMods, readConfigMod, setConfigModActive } from './configMods';
import { COMMANDS_START, readAutoexec, writeAutoexec } from './autoexec';

let root: string;
let game: string;
let cfg: string;
const read = (name: string) => readFileSync(join(cfg, name), 'utf8');
const write = (name: string, text: string) => writeFileSync(join(cfg, name), text);

async function install(files: Record<string, string>, fileId = 1, name = 'Fast Config') {
    const zip = new AdmZip();
    for (const [entry, content] of Object.entries(files)) zip.addFile(entry, Buffer.from(content));
    const path = join(root, `${fileId}.zip`);
    zip.writeZip(path);
    return installConfigDownload(path, mkdtempSync(join(root, 'work-')), { name, gameBananaId: 5, gameBananaFileId: fileId });
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'config-mods-'));
    harness.userData = join(root, 'userData');
    game = join(root, 'Deadlock');
    cfg = join(game, 'game', 'citadel', 'cfg');
    mkdirSync(cfg, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('config mods', () => {
    it('keeps a download turned off and out of the game folder', async () => {
        const [mod] = await install({ 'autoexec.cfg': 'fps_max 240', 'video.txt': 'x', 'readme.txt': 'hi' });
        expect(mod).toMatchObject({ active: false, files: ['autoexec.cfg'], skipped: ['video.txt'] });
        expect(existsSync(join(cfg, 'autoexec.cfg'))).toBe(false);
        expect((await readConfigMod(game, mod.id))[0].content).toBe('fps_max 240');
    });

    it('is not a config mod when nothing installable is inside', async () => {
        expect(await install({ 'video.txt': 'x', 'readme.txt': 'hi' })).toEqual([]);
        expect(await listConfigMods()).toEqual([]);
    });

    it('merges autoexec ahead of the user\'s lines and removes only its own', async () => {
        write('autoexec.cfg', 'fps_max 144\nbind "k" "say hi"\n');
        writeAutoexec(game, { ...readAutoexec(game), commands: ['cl_showfps 1'] });
        const before = read('autoexec.cfg');
        const [mod] = await install({ 'autoexec.cfg': `fps_max 400\r\n${COMMANDS_START}\r\nr_drawdecals 0` });
        await setConfigModActive(game, mod.id, true);
        const merged = read('autoexec.cfg');
        expect(merged.indexOf('fps_max 400')).toBeLessThan(merged.indexOf('fps_max 144'));
        // The mod cannot open a managed section of its own.
        expect(merged.split(COMMANDS_START)).toHaveLength(2);
        expect(readAutoexec(game).commands).toEqual(['cl_showfps 1']);

        // A later managed rewrite keeps the mod, and turning it off restores the file.
        writeAutoexec(game, { ...readAutoexec(game), commands: ['cl_showfps 1'] });
        expect(read('autoexec.cfg')).toBe(merged);
        await setConfigModActive(game, mod.id, false);
        expect(read('autoexec.cfg')).toBe(before);
    });

    it('treats a section whose closing line was deleted as the user\'s text', async () => {
        const [mod] = await install({ 'autoexec.cfg': 'fps_max 400' });
        await setConfigModActive(game, mod.id, true);
        write('autoexec.cfg', read('autoexec.cfg').replace('// === END CONFIG MOD ===', '') + 'my_own_line 1\n');
        await setConfigModActive(game, mod.id, false);
        expect(read('autoexec.cfg')).toContain('my_own_line 1');
    });

    it('puts back a replaced file and deletes one it added', async () => {
        write('citadel_audio.cfg', 'stock');
        const [mod] = await install({ 'citadel_audio.cfg': 'modded', 'extra.cfg': 'new' });
        expect((await readConfigMod(game, mod.id)).map(file => file.replaces)).toEqual([true, false]);
        await setConfigModActive(game, mod.id, true);
        expect([read('citadel_audio.cfg'), read('extra.cfg')]).toEqual(['modded', 'new']);
        await deleteConfigMod(game, mod.id);
        expect(read('citadel_audio.cfg')).toBe('stock');
        expect(existsSync(join(cfg, 'extra.cfg'))).toBe(false);
        expect(await listConfigMods()).toEqual([]);
    });

    it('leaves a file the user edited after turning the mod on', async () => {
        write('citadel_audio.cfg', 'stock');
        const [mod] = await install({ 'citadel_audio.cfg': 'modded' });
        await setConfigModActive(game, mod.id, true);
        write('citadel_audio.cfg', 'mine');
        expect((await setConfigModActive(game, mod.id, false)).kept).toEqual(['citadel_audio.cfg']);
        expect(read('citadel_audio.cfg')).toBe('mine');
    });

    it('refuses two active mods over one file, so the stock copy is never lost', async () => {
        write('citadel_audio.cfg', 'stock');
        const [first] = await install({ 'citadel_audio.cfg': 'a' }, 1, 'First');
        const [second] = await install({ 'citadel_audio.cfg': 'b' }, 2, 'Second');
        await setConfigModActive(game, first.id, true);
        await expect(setConfigModActive(game, second.id, true)).rejects.toThrow('First already replaces citadel_audio.cfg');
        expect(read('citadel_audio.cfg')).toBe('a');
    });

    it('splits folders that repeat a file name into separate mods', async () => {
        const mods = await install({ 'Low/autoexec.cfg': 'a 1', 'High/autoexec.cfg': 'a 2' });
        expect(mods.map(mod => mod.name).sort()).toEqual(['Fast Config (High)', 'Fast Config (Low)']);
    });

    it('does not overwrite the stored copy of a mod that is on', async () => {
        const [mod] = await install({ 'extra.cfg': 'v1' });
        await setConfigModActive(game, mod.id, true);
        const [again] = await install({ 'extra.cfg': 'v2' });
        expect(again.id).not.toBe(mod.id);
        await setConfigModActive(game, mod.id, false);
        expect(existsSync(join(cfg, 'extra.cfg'))).toBe(false);
    });
});
