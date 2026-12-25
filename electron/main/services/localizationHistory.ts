import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { stockLocalizationTokens } from './localizationMerge';
import type { LocalizationModsReview } from '../../../src/types/localizationMerge';

type FileReview = LocalizationModsReview['files'][number];
const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
const maxBytes = 10 * 1024 * 1024;
const maxFiles = 32;

// Keep two observed versions of each packaged file. Loose overrides can be
// user edits, so they must never teach the history what shipped with the game.
export async function annotateStockHistory(root: string, game: string, file: FileReview, bytes: Buffer) {
    const directory = join(root, 'localization-history');
    const path = join(directory, digest(game, file.path, file.language.toLowerCase()) + '.json');
    const fingerprint = (key: string, value: string) => digest(key.toLowerCase(), value);
    const current = [...stockLocalizationTokens(bytes)].map(([key, token]) => fingerprint(key, token.value)).sort();
    let versions: string[][] = [];
    try {
        if ((await fs.stat(path)).size <= maxBytes) {
            const saved: unknown = JSON.parse(await fs.readFile(path, 'utf8'));
            if (Array.isArray(saved) && saved.length <= 2 && saved.every(list =>
                Array.isArray(list) && list.length <= 100_000 && list.every(v => typeof v === 'string' && v.length === 43))) {
                versions = saved;
            }
        }
    } catch { /* A missing or damaged cache starts with today's game text. */ }
    const previous = new Set(versions.flat());
    for (const change of file.changes) {
        for (const candidate of change.candidates) {
            if (previous.has(fingerprint(change.key, candidate.value))) candidate.previousStock = true;
        }
    }
    if (versions[0]?.length === current.length && current.every((value, i) => value === versions[0][i])) return;
    await fs.mkdir(directory, { recursive: true });
    const files = (await fs.readdir(directory)).filter(name => /^[\w-]{43}\.json$/.test(name));
    if (files.length >= maxFiles && !files.some(name => join(directory, name) === path)) return;
    const temp = path + '.' + randomUUID() + '.tmp';
    try {
        await fs.writeFile(temp, JSON.stringify([current, ...versions.slice(0, 1)]), { flag: 'wx' });
        await fs.rename(temp, path);
    } finally {
        await fs.rm(temp, { force: true });
    }
}
