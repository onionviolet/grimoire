import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    return crc >>> 0;
});
export function vpkCrc32(bytes: Buffer): number {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
}


export function writeNativeVpk(entries: Map<string, Buffer>): Buffer {
    const groups = new Map<string, Map<string, { name: string; bytes: Buffer }[]>>();
    for (const [path, bytes] of entries) {
        const slash = path.lastIndexOf('/');
        const dot = path.lastIndexOf('.');
        const extension = dot > slash ? path.slice(dot + 1) : ' ';
        const directory = slash >= 0 ? path.slice(0, slash) : ' ';
        const name = path.slice(slash + 1, dot > slash ? dot : undefined);
        if (!groups.has(extension)) groups.set(extension, new Map());
        const directories = groups.get(extension)!;
        if (!directories.has(directory)) directories.set(directory, []);
        directories.get(directory)!.push({ name, bytes });
    }
    const tree: Buffer[] = [];
    const payload: Buffer[] = [];
    let offset = 0;
    const nul = (value: string) => Buffer.from(`${value}\0`, 'utf8');
    for (const [extension, directories] of groups) {
        tree.push(nul(extension));
        for (const [directory, files] of directories) {
            tree.push(nul(directory));
            for (const { name, bytes } of files) {
                const entry = Buffer.alloc(18);
                entry.writeUInt32LE(vpkCrc32(bytes));
                entry.writeUInt16LE(0x7fff, 6);
                entry.writeUInt32LE(offset, 8);
                entry.writeUInt32LE(bytes.length, 12);
                entry.writeUInt16LE(0xffff, 16);
                tree.push(nul(name), entry);
                payload.push(bytes);
                offset += bytes.length;
            }
            tree.push(nul(''));
        }
        tree.push(nul(''));
    }
    tree.push(nul(''));
    const directory = Buffer.concat(tree);
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x55aa1234);
    header.writeUInt32LE(1, 4);
    header.writeUInt32LE(directory.length, 8);
    return Buffer.concat([header, directory, ...payload]);
}

/**
 * Copy a single-file VPK without some of its entries. Every other entry keeps
 * its bytes, checksum and offset: only the directory is rewritten, so the
 * removed data stays behind as unused space.
 */
export async function copyVpkWithout(source: string, target: string, remove: ReadonlySet<string>): Promise<void> {
    const file = await fs.open(source, 'r');
    let head: Buffer;
    let dataStart: number;
    let dataLength: number;
    try {
        const { size } = await file.stat();
        const header = Buffer.alloc(28);
        await file.read(header, 0, 28, 0);
        const version = header.readUInt32LE(4);
        const treeLength = header.readUInt32LE(8);
        const headerLength = version === 2 ? 28 : 12;
        dataStart = headerLength + treeLength;
        if (header.readUInt32LE(0) !== 0x55aa1234 || (version !== 1 && version !== 2) || dataStart > size) throw new Error('Not a readable VPK.');
        dataLength = version === 2 ? header.readUInt32LE(12) : size - dataStart;
        if (dataStart + dataLength > size) throw new Error('The VPK is incomplete.');
        const tree = Buffer.alloc(treeLength);
        await file.read(tree, 0, treeLength, headerLength);

        let at = 0;
        const text = (): string => {
            const end = tree.indexOf(0, at);
            if (end < 0) throw new Error('The VPK directory is damaged.');
            const value = tree.toString('utf8', at, end);
            at = end + 1;
            return value;
        };
        const left = new Set([...remove].map(path => path.toLowerCase()));
        const out: Buffer[] = [];
        const nul = (value: string) => Buffer.from(`${value}\0`, 'utf8');
        for (let extension = text(); extension; extension = text()) {
            const folders: Buffer[] = [];
            for (let folder = text(); folder; folder = text()) {
                const files: Buffer[] = [];
                for (let name = text(); name; name = text()) {
                    const length = 18 + tree.readUInt16LE(at + 4);
                    if (tree.readUInt16LE(at + 6) !== 0x7fff) throw new Error('Split archives must be combined first.');
                    const record = tree.subarray(at, at + length);
                    at += length;
                    const path = `${folder === ' ' ? '' : `${folder}/`}${name}${extension === ' ' ? '' : `.${extension}`}`.toLowerCase();
                    if (!left.delete(path)) files.push(nul(name), record);
                }
                if (files.length) folders.push(nul(folder), ...files, nul(''));
            }
            if (folders.length) out.push(nul(extension), ...folders, nul(''));
        }
        if (left.size) throw new Error(`The VPK does not contain ${[...left][0]}.`);
        out.push(nul(''));
        const directory = Buffer.concat(out);
        // Version 1 has no archive checksums to go stale. Entries keep their own.
        const nextHeader = Buffer.alloc(12);
        nextHeader.writeUInt32LE(0x55aa1234);
        nextHeader.writeUInt32LE(1, 4);
        nextHeader.writeUInt32LE(directory.length, 8);
        head = Buffer.concat([nextHeader, directory]);
    } finally {
        await file.close();
    }
    const output = createWriteStream(target, { flags: 'wx' });
    output.write(head);
    await pipeline(dataLength ? createReadStream(source, { start: dataStart, end: dataStart + dataLength - 1 }) : Readable.from([]), output);
}
