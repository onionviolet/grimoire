import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { desktopForge } from './forgeMcp';

const h = vi.hoisted(() => ({ root: '', openExternal: vi.fn() }));
vi.mock('electron', () => ({
    app: { getPath: () => h.root, getAppPath: () => process.cwd() },
    shell: { openExternal: h.openExternal },
}));

const run = (input: unknown) => desktopForge(h.root, 7, input);
const skowt = 'https://skowt.cc/a/hHC6oqoke';
const hub = 'https://hub.vroid.com/en/characters/1/models/2';
const file = 'Body.glb';
const model = () => join(h.root, 'Model Forge', file);
function glb() {
    const json = Buffer.from(JSON.stringify({
        nodes: [{ name: 'head' }], skins: [{ joints: [0] }], materials: [{ name: 'coat' }],
    }));
    const header = Buffer.alloc(20);
    header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(20 + json.length, 8);
    header.writeUInt32LE(json.length, 12); header.write('JSON', 16);
    return Buffer.concat([header, json]);
}
beforeEach(async () => {
    h.root = await fs.mkdtemp(join(tmpdir(), 'forge-links-'));
    h.openExternal.mockReset();
    await fs.mkdir(join(h.root, 'Model Forge'));
    await fs.writeFile(model(), glb());
});
afterEach(async () => { await fs.rm(h.root, { recursive: true, force: true }); });

it('keeps a separate offline shelf and opens a page only on explicit request', async () => {
    const pages = [skowt, hub, 'https://vroid.com/en/studio', 'https://sketchfab.com/',
        'https://quaternius.com/', 'https://studio.example/character#coat'];
    await Promise.all([...pages, skowt + '/'].map(url => run({ action: 'addSource', url })));
    const { sources } = await run({ action: 'sources' });
    expect(sources?.map(s => s.provider)).toEqual(expect.arrayContaining([
        'skowt', 'vroidHub', 'vroidStudio', 'sketchfab', 'quaternius', 'other',
    ]));
    expect(sources?.map(s => s.url).sort()).toEqual([...pages].sort());
    expect((await run({ action: 'sources', file })).sources).toEqual([]);
    expect(h.openExternal).not.toHaveBeenCalled();
    await run({ action: 'openSource', url: skowt });
    expect(h.openExternal).toHaveBeenCalledExactlyOnceWith(skowt);
});

it('keeps edited sources across a repeated tint, and groups nested looks by the original model', async () => {
    await run({ action: 'addSource', url: skowt, file });
    const tint = { action: 'tint', file, material: 0, label: 'Cool coat', color: '#5786fe' };
    const first = (await run(tint)).file!;
    expect(first).toMatch(/^Cool coat-/);
    expect((await run({ action: 'sources', file: first })).sources).toEqual([{ provider: 'skowt', url: skowt }]);
    await run({ action: 'removeSource', url: skowt, file: first });
    await run({ action: 'addSource', url: hub, file: first });
    expect((await run(tint)).file).toBe(first);
    const second = (await run({ ...tint, file: first, label: undefined })).file!;
    expect((await run({ action: 'files' })).families).toEqual({ [file]: file, [first]: file, [second]: file });
    expect((await run({ action: 'sources', file: second })).sources).toEqual([{ provider: 'vroidHub', url: hub }]);
    expect((await run({ action: 'sources', file })).sources).toEqual([{ provider: 'skowt', url: skowt }]);
    expect(await fs.readFile(model())).toEqual(glb());
});

it('preserves shared pose state and only labels the actual provider host', async () => {
    const url = skowt + '?pose=42#camera';
    const other = 'https://skowt.cc.example.com/a/x';
    await run({ action: 'addSource', file, url });
    await run({ action: 'addSource', file, url: other });
    expect((await run({ action: 'sources', file })).sources).toEqual([
        { provider: 'skowt', url }, { provider: 'other', url: other },
    ]);
    await run({ action: 'openSource', url });
    expect(h.openExternal).toHaveBeenCalledExactlyOnceWith(url);
});

it('rejects unsafe pages, traversal and missing models', async () => {
    for (const url of ['javascript:alert(1)', 'file:///secret', 'https://user:pass@example.com',
        'https://skowt.cc/a/../a/fake', 'https://skowt.cc/a/%2e%2e/fake']) {
        await expect(run({ action: 'openSource', url })).rejects.toThrow();
        await expect(run({ action: 'addSource', url })).rejects.toThrow();
    }
    for (const name of ['../Body.glb', 'missing.glb']) {
        await expect(run({ action: 'addSource', url: hub, file: name })).rejects.toThrow();
    }
    await expect(run({ action: 'tint', file, material: 0, label: '../A', color: '#000000' })).rejects.toThrow();
    expect(h.openExternal).not.toHaveBeenCalled();
    expect((await run({ action: 'sources' })).sources).toEqual([]);
});

it('preserves unreadable metadata without blocking GLB access or later retries', async () => {
    const path = join(h.root, 'Model Forge', 'sources.json');
    await fs.writeFile(path, 'broken');
    await expect(run({ action: 'addSource', url: hub })).rejects.toThrow();
    expect(await fs.readFile(path, 'utf8')).toBe('broken');
    expect((await run({ action: 'files' })).files).toEqual([file]);
    expect((await run({ action: 'preview', file })).bytes).toEqual(glb());
    await fs.unlink(path);
    expect((await run({ action: 'addSource', url: hub })).sources).toHaveLength(1);
});
