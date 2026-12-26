import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';
import { fetchModFileList } from './gamebanana';
import { fetchGameBananaDownload } from './gamebananaDownloadProxy';
import { gamebananaRateLimiter } from './rateLimiter';
import { inspectGlb } from './skinTemplate';
import { forgeFile, recordModelOrigin } from './forgeSources';

const maxBytes = 128 * 1024 * 1024;
const inflate = promisify(inflateRaw);
const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const safeName = (name: string) => typeof name === 'string' && name.length <= 255
    && !/[/\\:]|\p{Cc}/u.test(name) && /^.+\.(?:glb|zip)$/i.test(name);

export async function listModelFiles(modId: number) {
    if (!validId(modId)) throw new Error('source');
    const listing = await fetchModFileList(modId);
    if (listing.id !== modId || listing.removal) throw new Error('source');
    return listing.files.filter(f => validId(f.id) && !f.isArchived && safeName(f.fileName))
        .map(({ id, fileName }) => ({ id, fileName }));
}

// Do not forward a renderer- or listing-supplied download URL. Follow only the
// same credential-free HTTPS fileservers as the GameBanana download selector.
async function download(fileId: number) {
    let url = new URL('https://gamebanana.com/dl/' + fileId);
    const signal = AbortSignal.timeout(120_000);
    for (let hop = 0; hop <= 3; hop++) {
        await gamebananaRateLimiter.acquire();
        const response = await fetchGameBananaDownload(url.href, {
            signal, credentials: 'omit', redirect: 'manual', headers: { 'Accept-Encoding': 'identity' },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            await response.body?.cancel();
            const next = response.headers.get('location');
            if (!next) throw new Error('download');
            url = new URL(next, url);
            if (url.protocol !== 'https:' || url.port || url.username || url.password
                || !/^(files|filecache\d+)\.gamebanana\.com$/.test(url.hostname)) throw new Error('download');
            continue;
        }
        const length = Number(response.headers.get('content-length') ?? 0);
        if (response.status !== 200 || !response.body || !Number.isSafeInteger(length) || length < 0 || length > maxBytes) {
            await response.body?.cancel();
            throw new Error('download');
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.length;
                if (total > maxBytes || chunks.length >= 65536) throw new Error('download');
                chunks.push(value);
            }
        } finally {
            await reader.cancel();
        }
        if (!total || (length && length !== total)) throw new Error('download');
        return Buffer.concat(chunks, total);
    }
    throw new Error('download');
}

async function unpack(data: Buffer, listedName: string) {
    if (/\.glb$/i.test(listedName)) return [{ name: listedName, data }];
    const zip = new AdmZip(data, { readEntries: false });
    if (zip.getEntryCount() > 2048) throw new Error('archive');
    const entries = zip.getEntries().filter(entry => !entry.isDirectory && /\.glb$/i.test(entry.entryName));
    if (!entries.length || entries.length > 8) throw new Error('archive');
    const models: { name: string; data: Buffer }[] = [];
    let remaining = maxBytes;
    for (const entry of entries) {
        const parts = entry.entryName.split(/[\\/]/);
        const name = parts.at(-1)!;
        const { encrypted, size, method, attr, crc, compressedSize } = entry.header;
        const mode = (attr >>> 16) & 0xf000;
        if (entry.entryName.length > 1024 || parts.some(p => !p || p === '..' || p === '.' || p.includes(':'))
            || !safeName(name) || (mode && mode !== 0x8000) || encrypted || ![0, 8].includes(method)
            || !Number.isSafeInteger(size) || size < 20 || size > remaining) throw new Error('archive');
        // ZIP sizes are untrusted. Enforce the output cap in zlib itself.
        const compressed = entry.getCompressedData();
        if (compressed.length !== compressedSize) throw new Error('archive');
        const bytes = method === 0 ? compressed : await inflate(compressed, { maxOutputLength: size });
        if (bytes.length !== size || crc32(bytes) !== crc) throw new Error('archive');
        remaining -= bytes.length;
        models.push({ name, data: bytes });
    }
    return models;
}

function modelName(name: string, data: Buffer) {
    // inspectGlb rejects external URI references anywhere in the JSON chunk.
    const doc = inspectGlb(data);
    const end = 20 + data.readUInt32LE(12);
    if (end > data.length || end % 4 || (end !== data.length && (end + 8 > data.length
        || data.readUInt32LE(end + 4) !== 0x004e4942 || end + 8 + data.readUInt32LE(end) !== data.length))
        || !doc.asset || typeof doc.asset !== 'object' || !('version' in doc.asset) || doc.asset.version !== '2.0'
        || !Array.isArray(doc.meshes) || !doc.meshes.length || !doc.nodes.some(node => node.mesh !== undefined)) {
        throw new Error('glb');
    }
    const stem = name.slice(0, -4).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
    return forgeFile.parse('Model-' + stem + '-' + createHash('sha256').update(data).digest('hex').slice(0, 12) + '.glb');
}

let busy = false;
export async function importModelFile(root: string, modId: number, fileId: number) {
    if (!validId(fileId) || busy) throw new Error('source');
    busy = true;
    const created: string[] = [];
    try {
        // Recheck membership on import even if the picker just listed the file.
        const listed = (await listModelFiles(modId)).filter(f => f.id === fileId);
        if (listed.length !== 1) throw new Error('source');
        const models = await unpack(await download(fileId), listed[0].fileName);
        const files = new Map(models.map(({ name, data }) => [modelName(name, data), data] as const));
        for (const [name, data] of files) {
            const path = join(root, name);
            const handle = await fs.open(path, 'wx', 0o600).catch(async (error: NodeJS.ErrnoException) => {
                if (error.code !== 'EEXIST') throw error;
                const info = await fs.lstat(path);
                if (!info.isFile() || info.nlink !== 1 || info.size !== data.length
                    || !(await fs.readFile(path)).equals(data)) throw error;
            });
            if (!handle) continue;
            created.push(path);
            try { await handle.writeFile(data); } finally { await handle.close(); }
        }
        const names = [...files.keys()];
        await recordModelOrigin(root, names, 'https://gamebanana.com/mods/' + modId);
        return names;
    } catch (error) {
        await Promise.all(created.map(path => fs.rm(path, { force: true })));
        throw error;
    } finally {
        busy = false;
    }
}
