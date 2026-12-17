import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { GameConvarAvailability } from '../../../src/types/electron';

/**
 * Which of Grimoire's gameinfo.gi settings the installed game still has.
 *
 * A setting the game no longer registers is read and ignored, so a switch for
 * it does nothing. Patches remove settings without notice (the health bar flags
 * went this way), and the only record of what a build registers is the names
 * compiled into its own libraries. This looks the names up there and nowhere
 * else: no network, no running game.
 *
 * `client` means the game draws with it. `server` means only the game's server
 * code has it, so it can matter only where this PC runs the server, such as a
 * bot match. `missing` means neither has it.
 */

const CLIENT = ['game', 'citadel', 'bin', 'win64', 'client.dll'];
const SERVER = ['game', 'citadel', 'bin', 'win64', 'server.dll'];
const ENGINE = ['game', 'bin', 'win64', 'engine2.dll'];

let cache: { signature: string; keys: string; result: Record<string, GameConvarAvailability> } | null = null;

/** A whole name, so a shorter setting is not found inside a longer one. */
export function hasConvarName(bytes: Buffer, name: string): boolean {
    const needle = Buffer.from(name + '\0', 'latin1');
    for (let at = bytes.indexOf(needle); at >= 0; at = bytes.indexOf(needle, at + 1)) {
        const before = at === 0 ? 0 : bytes[at - 1];
        // Letters, digits and underscores would make this the end of another name.
        if (!(before >= 0x30 && before <= 0x39) && !(before >= 0x41 && before <= 0x5a) && !(before >= 0x61 && before <= 0x7a) && before !== 0x5f) return true;
    }
    return false;
}

async function signatureOf(paths: string[]): Promise<string | null> {
    const parts: string[] = [];
    for (const path of paths) {
        try {
            const stat = await fs.stat(path);
            parts.push(`${path}:${stat.size}:${stat.mtimeMs}`);
        } catch {
            parts.push(`${path}:none`);
        }
    }
    return parts.some((part) => !part.endsWith(':none')) ? parts.join('|') : null;
}

async function namesIn(path: string, keys: readonly string[]): Promise<Set<string> | null> {
    let bytes: Buffer;
    try {
        bytes = await fs.readFile(path);
    } catch {
        return null;
    }
    return new Set(keys.filter((key) => hasConvarName(bytes, key)));
}

/**
 * Null when the game libraries cannot be read, for example before the game is
 * installed. The caller then shows every setting as before instead of guessing.
 */
export async function getGameConvarAvailability(
    deadlockPath: string | null,
    keys: readonly string[]
): Promise<Record<string, GameConvarAvailability> | null> {
    if (!deadlockPath) return null;
    const client = join(deadlockPath, ...CLIENT);
    const server = join(deadlockPath, ...SERVER);
    const engine = join(deadlockPath, ...ENGINE);
    const signature = await signatureOf([client, server, engine]);
    if (!signature) return null;
    const keyList = [...keys].sort().join(',');
    if (cache && cache.signature === signature && cache.keys === keyList) return cache.result;

    // Read one library at a time: the client alone is about 60 MB.
    const found = { client: await namesIn(client, keys), engine: await namesIn(engine, keys), server: await namesIn(server, keys) };
    // Without the client library nothing can be said about what the game draws.
    if (!found.client) return null;
    const result: Record<string, GameConvarAvailability> = {};
    for (const key of keys) {
        result[key] = found.client.has(key) || found.engine?.has(key) ? 'client' : found.server?.has(key) ? 'server' : 'missing';
    }
    cache = { signature, keys: keyList, result };
    return result;
}

/** For tests. */
export function resetGameConvarAvailabilityCache(): void {
    cache = null;
}
