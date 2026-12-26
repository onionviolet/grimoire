import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/v4';
import { isSkowtPoseLink, maxSkowtLink } from '../../../src/lib/skowtPose';
import type { ForgeSource } from '../../../src/types/skinDoctor';

export const forgeFile = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9 _.-]{0,115}\.glb$/i);
const fitsLink = (url: string) => url.length <= 2048 || isSkowtPoseLink(url);
const link = z.string().trim().min(1).max(maxSkowtLink).refine(fitsLink);
export const sourceRequests = [
    z.strictObject({ action: z.literal('inspectSkowt'), assetId: z.string().regex(/^[A-Za-z0-9]{9}$/) }),
    z.strictObject({ action: z.literal('sources'), file: forgeFile.optional() }),
    z.strictObject({ action: z.literal('addSource'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('removeSource'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('attachReference'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('removeReference'), file: forgeFile.optional(), url: link }),
    z.strictObject({ action: z.literal('openSource'), url: link }),
] as const;

// Provider labels are derived from the actual destination, never supplied by the renderer.
export function sourcePage(raw: string): ForgeSource {
    if (!/^https:\/\/[^/]/i.test(raw) || /[\s\\]|\p{Cc}/u.test(raw)) throw new Error('source');
    if (!fitsLink(raw)) throw new Error('source');
    const page = new URL(raw);
    if (page.username || page.password || page.port || !fitsLink(page.href)) throw new Error('source');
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
const previewBytes = 512 * 1024;
const maxEdge = 1440;
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function dimensions(bytes: Buffer, edge: number) {
    if (bytes.length < 33 || !bytes.subarray(0, 16).equals(pngHeader)) throw new Error('image');
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (!width || !height || Math.max(width, height) > edge || width * height > 16 * 1024 * 1024) {
        throw new Error('image');
    }
    return { width, height };
}

export function referencePng(encoded: string) {
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > previewBytes || bytes.toString('base64') !== encoded) throw new Error('fitViews');
    dimensions(bytes, maxEdge);
    return bytes;
}

// Only the native picker may supply a path. Normalize previews at import time
// and keep contact sheets small enough for the existing private, atomic source library.
export async function pickReference() {
    const { showOpenDialog } = await import('./dialogs');
    const choice = await showOpenDialog({ properties: ['openFile'], filters: [{ name: 'PNG', extensions: ['png'] }] });
    const path = choice.filePaths[0];
    if (choice.canceled || !path) return;
    if (!/\.png$/i.test(path)) throw new Error('image');
    const info = await fs.lstat(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024) throw new Error('image');
    const handle = await fs.open(path, 'r');
    const bytes = Buffer.alloc(info.size);
    try {
        const current = await handle.stat();
        if (!current.isFile() || current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size
            || (await handle.read(bytes)).bytesRead !== bytes.length) throw new Error('image');
    } finally {
        await handle.close();
    }
    const { width, height } = dimensions(bytes, 8192);
    const { nativeImage } = await import('electron');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty() || image.getSize().width !== width || image.getSize().height !== height) throw new Error('image');
    for (const edge of [maxEdge, 960, 640, 352]) {
        const scale = Math.min(1, edge / Math.max(width, height));
        const preview = scale === 1 ? image : image.resize({
            width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
        });
        const png = preview.toPNG();
        if (png.length <= previewBytes) {
            dimensions(png, maxEdge);
            return png.toString('base64');
        }
    }
    throw new Error('image');
}

const library = z.strictObject({
    version: z.literal(1),
    shelf: links,
    references: z.record(link, z.string().max(4 * Math.ceil(previewBytes / 3))).optional(),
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

function entries(data: Library, urls: string[]) {
    return [...new Set(urls)].map(raw => {
        const entry = sourcePage(raw);
        const png = entry.provider === 'skowt' && data.references?.[entry.url];
        if (png) {
            // Never accept an arbitrary image URL or path from an edited library.
            const bytes = Buffer.from(png, 'base64');
            try {
                dimensions(bytes, maxEdge);
                if (bytes.length <= previewBytes) entry.reference = 'data:image/png;base64,' + bytes.toString('base64');
            } catch { /* Keep the link usable so a bad preview can be replaced. */ }
        }
        return entry;
    });
}

type SourceAction = Exclude<z.infer<typeof sourceRequests[number]>, { action: 'openSource' | 'inspectSkowt' }>;
export async function modelSources(root: string, args: SourceAction) {
    const file = args.file;
    if (file) {
        const info = await fs.lstat(join(root, file));
        if (!info.isFile() || info.nlink !== 1) throw new Error('file');
    }
    if (args.action === 'sources') {
        const data = await load(root);
        return entries(data, file ? data.models[file]?.urls ?? [] : data.shelf);
    }
    const { url, provider } = sourcePage(args.url);
    const reference = args.action === 'attachReference' || args.action === 'removeReference';
    if (reference && provider !== 'skowt') throw new Error('source');
    let png: string | undefined;
    if (args.action === 'attachReference') {
        const data = await load(root);
        if (!(file ? data.models[file]?.urls : data.shelf)?.includes(url)) throw new Error('source');
        png = await pickReference();
        if (!png) return;
    }
    return update(root, data => {
        const urls = file ? (data.models[file] ??= { family: file, urls: [] }).urls : data.shelf;
        const index = urls.indexOf(url);
        if (args.action === 'addSource' && index === -1) urls.push(url);
        if (args.action === 'removeSource' && index !== -1) urls.splice(index, 1);
        // The picker may have been open while another window removed the source.
        if (reference && index === -1) throw new Error('source');
        if (png) (data.references ??= {})[url] = png;
        if (data.references && (args.action === 'removeReference' || (args.action === 'removeSource'
            && !data.shelf.includes(url) && !Object.values(data.models).some(model => model.urls.includes(url))))) {
            delete data.references[url];
        }
        return entries(data, urls);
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

export function recordModelOrigin(root: string, files: string[], page: string) {
    const { url } = sourcePage(page);
    return update(root, data => {
        for (const file of files) {
            const model = data.models[file] ??= { family: file, urls: [] };
            if (!model.urls.includes(url)) model.urls.push(url);
        }
    });
}
