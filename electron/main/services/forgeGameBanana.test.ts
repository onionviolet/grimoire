import AdmZip from 'adm-zip';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { desktopForge } from './forgeMcp';

const h = vi.hoisted(() => ({ root: '', list: vi.fn(), download: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => h.root, getAppPath: () => process.cwd() } }));
vi.mock('./gamebanana', () => ({ fetchModFileList: h.list }));
vi.mock('./gamebananaDownloadProxy', () => ({ fetchGameBananaDownload: h.download }));

const run = (input: unknown) => desktopForge(h.root, 7, input);
const request = { action: 'importGameBanana', modId: 42, fileId: 33 };
const listing = { id: 42, files: [
    { id: 33, fileName: 'body.glb' }, { id: 34, fileName: 'outfits.ZIP' },
    { id: 35, fileName: 'old.glb', isArchived: true }, { id: 36, fileName: 'mod.vpk' },
] };
const folder = () => join(h.root, 'Model Forge');
function glb(uri?: string) {
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }],
        ...(uri ? { images: [{ uri }] } : {}),
    }));
    const bytes = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, 32);
    bytes.write('glTF');
    bytes.writeUInt32LE(2, 4);
    bytes.writeUInt32LE(bytes.length, 8);
    bytes.writeUInt32LE(bytes.length - 20, 12);
    bytes.write('JSON', 16);
    json.copy(bytes, 20);
    return bytes;
}
const respond = (data: Buffer) => h.download.mockResolvedValueOnce(new Response(Uint8Array.from(data)));
beforeEach(async () => {
    h.root = await fs.mkdtemp(join(tmpdir(), 'forge-gb-'));
    h.list.mockReset().mockResolvedValue(listing);
    h.download.mockReset();
});
afterEach(async () => { await fs.rm(h.root, { recursive: true, force: true }); });

it('lists eligible files only, then checks membership again and refuses removed listings or renderer URLs', async () => {
    expect((await run({ action: 'gameBananaFiles', modId: 42 })).gameBananaFiles).toEqual(listing.files.slice(0, 2));
    for (const fileId of [-1, 0, 33.5, 35, 36, 99]) await expect(run({ ...request, fileId })).rejects.toThrow();
    await expect(run({ ...request, url: 'https://example.org/a.glb' })).rejects.toThrow();
    h.list.mockResolvedValueOnce({ ...listing, removal: { kind: 'private' } });
    await expect(run(request)).rejects.toThrow();
    h.list.mockResolvedValueOnce({ ...listing, id: 43 });
    await expect(run(request)).rejects.toThrow();
    expect(h.download).not.toHaveBeenCalled();
});

it('imports a listed GLB once and never overwrites changed files', async () => {
    h.download.mockResolvedValueOnce(Response.redirect('https://filecache2.gamebanana.com/models/body.glb'));
    respond(glb());
    const result = await run(request);
    expect(h.download.mock.calls.map(c => c[0])).toEqual([
        'https://gamebanana.com/dl/33', 'https://filecache2.gamebanana.com/models/body.glb',
    ]);
    expect(result.imported).toEqual([result.file]);
    expect(result.files).toEqual([result.file]);
    const path = join(folder(), result.file!);
    expect(await fs.readFile(path)).toEqual(glb());
    respond(glb());
    expect((await run(request)).file).toBe(result.file);
    expect((await run({ action: 'sources', file: result.file })).sources?.map(s => s.url))
        .toEqual(['https://gamebanana.com/mods/42']);
    await fs.writeFile(path, 'user edit');
    respond(glb());
    await expect(run(request)).rejects.toThrow();
    expect(await fs.readFile(path, 'utf8')).toBe('user edit');
});

it('extracts only models from a ZIP without staging other files or installing anything', async () => {
    const zip = new AdmZip();
    zip.addFile('one/body.glb', glb());
    zip.addFile('two/coat.GLB', glb());
    zip.addFile('pak01_dir.vpk', Buffer.from('ignored'));
    respond(zip.toBuffer());
    const result = await run({ ...request, fileId: 34 });
    expect(result.imported).toHaveLength(2);
    expect((await fs.readdir(folder())).sort()).toEqual([...result.imported!, 'sources.json'].sort());
    expect(await fs.readdir(h.root)).toEqual(['Model Forge']);
});

it('rejects external URLs, bad ZIP data, excessive counts and oversized downloads', async () => {
    h.download.mockResolvedValueOnce(Response.redirect('https://files.gamebanana.com.example.org/a'));
    await expect(run(request)).rejects.toThrow();
    expect(h.download).toHaveBeenCalledTimes(1);
    h.download.mockResolvedValueOnce(new Response('tiny', { headers: { 'content-length': '134217729' } }));
    await expect(run(request)).rejects.toThrow();
    respond(glb('https://example.org/image.png'));
    await expect(run(request)).rejects.toThrow();
    const zip = new AdmZip();
    zip.addFile('a.glb', glb());
    const short = zip.toBuffer();
    const central = short.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(central).toBeGreaterThan(0);
    short.writeUInt32LE(24, central + 24);
    respond(short);
    await expect(run({ ...request, fileId: 34 })).rejects.toThrow();
    zip.addFile('b.glb', glb('../texture.png'));
    respond(zip.toBuffer());
    await expect(run({ ...request, fileId: 34 })).rejects.toThrow();
    for (let i = 0; i < 7; i++) zip.addFile(i + '.glb', glb());
    respond(zip.toBuffer());
    await expect(run({ ...request, fileId: 34 })).rejects.toThrow();
    expect(await fs.readdir(folder())).toEqual([]);
});

it('rolls back only newly created files when the source library cannot be updated', async () => {
    await fs.mkdir(folder());
    await fs.writeFile(join(folder(), 'sources.json'), 'damaged');
    await fs.writeFile(join(folder(), 'user.glb'), 'keep me');
    respond(glb());
    await expect(run(request)).rejects.toThrow();
    expect((await fs.readdir(folder())).sort()).toEqual(['sources.json', 'user.glb']);
});
