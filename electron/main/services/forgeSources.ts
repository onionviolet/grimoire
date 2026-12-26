import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/v4';
import type { ForgeSource } from '../../../src/types/skinDoctor';

export const forgeFile = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9 _.-]{0,115}\.glb$/i);
const link = z.string().trim().min(1).max(2048);
export const sourceRequests = [
    z.strictObject({ action: z.literal('sources'), file: forgeFile.optional() }),
    z.strictObject({ action: z.literal('addSource'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('removeSource'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('openSource'), url: link }),
] as const;

// Provider labels are derived from the actual destination, never supplied by the renderer.
export function sourcePage(raw: string): ForgeSource {
    if (!/^https:\/\/[^/]/i.test(raw) || /[\s\\]|\p{Cc}/u.test(raw)) throw new Error('source');
    const page = new URL(raw);
    if (page.username || page.password || page.port || page.href.length > 2048) throw new Error('source');
    const host = page.hostname;
    if (host === 'skowt.cc') {
        // Keep shared camera, pose and outfit state. Only a bare asset's trailing slash is redundant.
        const path = raw.split(/[?#]/, 1)[0];
        if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw new Error('source');
        if (/^\/a\/[a-zA-Z0-9_-]+\/$/.test(page.pathname) && !page.search && !page.hash) {
            page.pathname = page.pathname.slice(0, -1);
        }
        return { provider: 'skowt', url: page.href };
    }
    const provider = host === 'hub.vroid.com' ? 'vroidHub'
        : host === 'vroid.com' || host === 'www.vroid.com' ? 'vroidStudio'
        : host === 'sketchfab.com' || host === 'www.sketchfab.com' ? 'sketchfab'
        : host === 'quaternius.com' || host === 'www.quaternius.com' ? 'quaternius' : 'other';
    return { provider, url: page.href };
}

const links = z.array(link).max(256);
const library = z.strictObject({
    version: z.literal(1),
    shelf: links,
    models: z.record(forgeFile, z.strictObject({ family: forgeFile, urls: links })),
});
type Library = z.infer<typeof library>;
const maxBytes = 4 * 1024 * 1024;
const metadata = (root: string) => join(root, 'sources.json');

async function load(root: string): Promise<Library> {
    const path = metadata(root);
    const info = await fs.lstat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
    });
    if (!info) return { version: 1, shelf: [], models: {} };
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) throw new Error('source');
    return library.parse(JSON.parse(await fs.readFile(path, 'utf8')));
}

// Keep separate renderer windows from dropping each other's edits. Never rewrite a
// damaged or newer library, and never put this private metadata in character packs.
let pending = Promise.resolve();
function update<T>(root: string, edit: (data: Library) => T) {
    const operation = pending.then(async () => {
        const data = await load(root);
        const result = edit(data);
        const bytes = Buffer.from(JSON.stringify(library.parse(data)));
        if (bytes.length > maxBytes) throw new Error('source');
        const temp = metadata(root) + '.' + randomUUID();
        try {
            await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
            await fs.rename(temp, metadata(root));
        } finally {
            await fs.rm(temp, { force: true });
        }
        return result;
    });
    pending = operation.then(() => {}, () => {});
    return operation;
}

type SourceAction = Exclude<z.infer<typeof sourceRequests[number]>, { action: 'openSource' }>;
export async function modelSources(root: string, args: SourceAction) {
    const file = args.file;
    if (file) {
        const info = await fs.lstat(join(root, file));
        if (!info.isFile() || info.nlink !== 1) throw new Error('file');
    }
    if (args.action === 'sources') {
        const data = await load(root);
        return (file ? data.models[file]?.urls ?? [] : data.shelf).map(sourcePage);
    }
    const { url } = sourcePage(args.url);
    return update(root, data => {
        const urls = file ? (data.models[file] ??= { family: file, urls: [] }).urls : data.shelf;
        const index = urls.indexOf(url);
        if (args.action === 'addSource' && index === -1) urls.push(url);
        if (args.action === 'removeSource' && index !== -1) urls.splice(index, 1);
        return urls.map(sourcePage);
    });
}

export async function modelFamilies(root: string, files: string[]) {
    const { models } = await load(root);
    return Object.fromEntries(files.map(name => [name, models[name]?.family ?? name]));
}

export function inheritSources(root: string, parent: string, output: string) {
    return update(root, data => {
        const base = data.models[parent];
        // A repeated tint can produce a file that already has its own edited sources.
        data.models[output] ??= { family: base?.family ?? parent, urls: base?.urls ?? [] };
    });
}
