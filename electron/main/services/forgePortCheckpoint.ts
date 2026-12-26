import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

const maxModel = 128 * 1024 * 1024;
const maxHeader = 1024 * 1024;
type Conversion = { bytes: Buffer; report: unknown };

export function portKey(input: Buffer, instructions: string, worker: Buffer, tool: string) {
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    return createHash('sha256').update(JSON.stringify([1, hash(input), instructions, hash(worker), tool])).digest('hex');
}

// Keep one completed conversion. A new target list only changes ranking, which
// runs against current game data after this checkpoint. Never persist install authority.
export async function resumePort<T>(root: string, key: string, current: () => boolean,
    convert: () => Promise<Conversion>, validate: (result: Conversion) => T) {
    const path = join(root, 'forge-last-port.bin');
    const checksum = (body: Buffer) => createHash('sha256').update(key).update(body).digest();
    if (!current()) throw new Error('changed');
    try {
        const stat = await fs.lstat(path);
        if (stat.isFile() && stat.nlink === 1 && stat.size <= maxModel + maxHeader + 36) {
            const saved = await fs.readFile(path);
            const body = saved.subarray(32);
            if (body.length > 4 && checksum(body).equals(saved.subarray(0, 32))) {
                const length = body.readUInt32LE();
                const bytes = body.subarray(4 + length);
                if (length <= maxHeader && bytes.length && bytes.length <= maxModel && current()) {
                    const report: unknown = JSON.parse(body.toString('utf8', 4, 4 + length));
                    return validate({ bytes, report });
                }
            }
        }
    } catch {
        // Missing, unreadable or invalid checkpoints can be rebuilt from the source.
    }
    if (!current()) throw new Error('changed');
    const result = await convert();
    if (!current()) throw new Error('changed');
    const checked = validate(result);
    const header = Buffer.from(JSON.stringify(result.report));
    if (header.length <= maxHeader && result.bytes.length <= maxModel) {
        const temp = path + '.' + randomUUID();
        const size = Buffer.alloc(4);
        size.writeUInt32LE(header.length);
        const body = Buffer.concat([size, header, result.bytes]);
        try {
            await fs.writeFile(temp, Buffer.concat([checksum(body), body]), { flag: 'wx', mode: 0o600 });
            if (current()) await fs.rename(temp, path);
        } catch {
            // A full disk must not invalidate an otherwise usable in-memory result.
        } finally {
            await fs.unlink(temp).catch(() => undefined);
        }
    }
    if (!current()) throw new Error('changed');
    return checked;
}
