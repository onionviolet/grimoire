import { afterEach, expect, it, vi } from 'vitest';
import { importPreset, presetSource } from './presetImport';
vi.mock('./steamRoots', () => ({ getSteamRoots: () => [] }));
afterEach(() => vi.unstubAllGlobals());

it('resolves public repo and file inputs only on the raw GitHub host', () => {
    expect(presetSource('halo/test').url).toBe('https://raw.githubusercontent.com/halo/test/HEAD/gameinfo.gi');
    expect(presetSource('https://github.com/halo/test.git/').name).toBe('test');
    expect(presetSource('https://github.com/halo/test/blob/main/config/gameinfo.gi').url)
        .toBe('https://raw.githubusercontent.com/halo/test/main/config/gameinfo.gi');
    for (const input of ['https://elsewhere.invalid/a/b', 'a/b/blob/main/../gameinfo.gi', 'a/b?token=123', 'a/b/blob/main/start.exe']) {
        expect(() => presetSource(input)).toThrow('source');
    }
});

it('previews only supported direct convars, ignores commented entries and rejects redirects', async () => {
    const mock = vi.fn(async () => new Response('GameInfo\n{\nFileSystem\n{\nfoo 1\n}\nConVars\n{\n//test 2\nfps_max "180"\nconstructor 4\nnested\n{\nx 5\n}\n}\n}'));
    vi.stubGlobal('fetch', mock);
    expect(await importPreset('demo/test')).toMatchObject({ count: 1, skipped: ['constructor'], text: 'fps_max 180' });
    expect(mock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
});
it('reports missing and empty files without substituting a preset', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(new Response('GameInfo {}')));
    await expect(importPreset('demo/test')).rejects.toThrow('missing');
    await expect(importPreset('demo/test')).rejects.toThrow('empty');
});
it.skipIf(!process.env.GRIMOIRE_LIVE_PRESET)('reads a public preset on request', async () => {
    const preview = await importPreset(process.env.GRIMOIRE_LIVE_PRESET!);
    console.log('Imported', preview.count, 'skipped', preview.skipped.length);
    expect(preview.count).toBeGreaterThan(0);
});
