import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { desktopForge } from './forgeMcp';

const h = vi.hoisted(() => ({ root: '', openExternal: vi.fn(), pick: vi.fn(), decode: vi.fn() }));
vi.mock('./dialogs', () => ({ showOpenDialog: h.pick }));
vi.mock('electron', () => ({
    app: { getPath: () => h.root, getAppPath: () => process.cwd() },
    shell: { openExternal: h.openExternal },
    nativeImage: { createFromBuffer: h.decode },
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
    h.pick.mockReset();
    h.decode.mockReset();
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

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const preview = 'data:image/png;base64,' + pixel.toString('base64');
async function selectImage(bytes = pixel) {
    const path = join(h.root, 'pose.png');
    await fs.writeFile(path, bytes);
    h.pick.mockResolvedValue({ canceled: false, filePaths: [path] });
    h.decode.mockReturnValue({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => pixel });
    return path;
}

it('shares a single private preview by exact pose URL across the shelf, a model and its variants', async () => {
    const url = skowt + '?pose=42#camera';
    const path = await selectImage(Buffer.concat([pixel, Buffer.from('private metadata')]));
    await run({ action: 'addSource', url });
    expect((await run({ action: 'attachReference', url })).sources?.[0].reference).toBe(preview);
    await fs.unlink(path);
    await run({ action: 'addSource', file, url });
    await run({ action: 'addSource', file, url: skowt });
    const variant = (await run({ action: 'tint', file, material: 0, color: '#aabbcc' })).file!;
    await run({ action: 'removeSource', url });
    await run({ action: 'removeSource', file, url });
    expect((await run({ action: 'sources', file: variant })).sources).toEqual([
        { provider: 'skowt', url, reference: preview }, { provider: 'skowt', url: skowt },
    ]);
    const metadata = join(h.root, 'Model Forge', 'sources.json');
    expect(await fs.readFile(metadata, 'utf8')).not.toContain('pose.png');
    await run({ action: 'removeSource', file: variant, url });
    expect(await fs.readFile(metadata, 'utf8')).not.toContain(pixel.toString('base64'));
    expect(h.openExternal).not.toHaveBeenCalled();
    expect(h.decode).toHaveBeenCalledTimes(1);
});

it('preserves the old preview on cancel and invalid replacement, and can clear it while keeping the link', async () => {
    const request = { action: 'attachReference', file, url: skowt };
    const path = await selectImage();
    await run({ ...request, action: 'addSource' });
    await run(request);
    h.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await run(request)).toEqual({ canceled: true });
    await fs.writeFile(path, 'not a png');
    await expect(run(request)).rejects.toThrow();
    const bomb = Buffer.from(pixel);
    bomb.writeUInt32BE(8192, 16);
    bomb.writeUInt32BE(8192, 20);
    await fs.writeFile(path, bomb);
    await expect(run(request)).rejects.toThrow();
    await fs.truncate(path, 16 * 1024 * 1024 + 1);
    await expect(run(request)).rejects.toThrow();
    expect(h.decode).toHaveBeenCalledTimes(1);
    await fs.writeFile(path, pixel);
    h.decode.mockReturnValueOnce({ isEmpty: () => true });
    await expect(run(request)).rejects.toThrow();
    expect((await run({ action: 'sources', file })).sources?.[0].reference).toBe(preview);
    expect((await run({ ...request, action: 'removeReference' })).sources).toEqual([{ provider: 'skowt', url: skowt }]);
    expect(await fs.readFile(path)).toEqual(pixel);
});

it('rejects renderer paths, unrelated hosts and links removed while choosing a PNG', async () => {
    const path = await selectImage();
    const request = { action: 'attachReference', url: skowt };
    await expect(run(request)).rejects.toThrow();
    await run({ action: 'addSource', url: hub });
    await expect(run({ ...request, url: hub })).rejects.toThrow();
    await run({ action: 'addSource', url: skowt });
    await expect(run({ ...request, path })).rejects.toThrow();
    expect(h.pick).not.toHaveBeenCalled();
    h.pick.mockImplementationOnce(async () => {
        await run({ action: 'removeSource', url: skowt });
        return { canceled: false, filePaths: [path] };
    });
    await expect(run(request)).rejects.toThrow();
    expect((await run({ action: 'addSource', url: skowt })).sources?.[1].reference).toBeUndefined();
    expect(h.openExternal).not.toHaveBeenCalled();
});

it('preserves long pose fragments intact only for canonical Skowt asset links', async () => {
    const prefix = skowt + '#pose=';
    const payload = 'A'.repeat(64 * 1024 - prefix.length);
    const url = prefix + payload;
    await run({ action: 'addSource', file, url });
    expect((await run({ action: 'sources', file })).sources).toEqual([{ provider: 'skowt', url }]);
    for (const invalid of [url + 'A', url.slice(0, -1) + '=', hub + '#pose=' + payload,
        skowt + '/#pose=' + payload, skowt + '?pose=' + payload,
        'https://skowt.cc.example.org/a/hHC6oqoke#pose=' + payload]) {
        await expect(run({ action: 'addSource', file, url: invalid })).rejects.toThrow();
        await expect(run({ action: 'openSource', url: invalid })).rejects.toThrow();
    }
    expect(h.openExternal).not.toHaveBeenCalled();
    expect((await run({ action: 'removeSource', file, url })).sources).toEqual([]);
});
