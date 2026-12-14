import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join, relative, sep } from 'path';
import { runVpkmergeStdout } from './modMerger';

/**
 * Reads the Panorama files a mod ships and lists what each one loads.
 *
 * Compiled Panorama resources keep their includes in a compressed block, so
 * the reader is `vpkmerge panorama dump`, which rebuilds layout and style
 * source. Calibration on the 2026-12-13 Deadlock build (914 Panorama code
 * entries, 1,102 `src` includes and 5 distinct style imports): every layout and
 * script include resolved inside the base pack, and one style `@import` did not.
 * So a missing include is strong evidence and a missing `@import` is weak.
 */

export type PanoramaReferenceKind = 'include' | 'script' | 'import';
export interface PanoramaReference {
    /** Compiled entry path of the file that holds the reference, lowercase. */
    from: string;
    /** Compiled entry path it loads, lowercase. */
    to: string;
    kind: PanoramaReferenceKind;
}

const SOURCE_EXTENSIONS = /\.(?:vxml|vcss|vjs|vts)$/i;
const SRC = /\b(?:src|href)="s2r:\/\/(panorama\/[^"]+?\.(?:vcss|vjs|vxml|vts))(?:_c)?"/gi;
const IMPORT = /@(?:import|include)[^;\n]*?["'(]\s*s2r:\/\/(panorama\/[^"')\s;]+?\.vcss)(?:_c)?/gi;
const DUMP_TIMEOUT_MS = 60_000;

const cache = new Map<string, PanoramaReference[]>();

async function files(dir: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) found.push(...await files(full));
        else if (SOURCE_EXTENSIONS.test(entry.name)) found.push(full);
    }
    return found;
}

export function referencesInSource(from: string, text: string): PanoramaReference[] {
    const refs: PanoramaReference[] = [];
    for (const match of text.matchAll(SRC)) {
        refs.push({ from, to: `${match[1].toLowerCase()}_c`, kind: match[1].toLowerCase().endsWith('.vjs') ? 'script' : 'include' });
    }
    for (const match of text.matchAll(IMPORT)) refs.push({ from, to: `${match[1].toLowerCase()}_c`, kind: 'import' });
    return refs.filter(ref => ref.to !== from);
}

/** Null means the files could not be read: unknown, never "no references". */
export async function panoramaReferences(vpkPath: string): Promise<PanoramaReference[] | null> {
    let signature: string;
    try {
        const stat = await fs.stat(vpkPath, { bigint: true });
        signature = `${vpkPath}|${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    } catch { return null; }
    const cached = cache.get(signature);
    if (cached) return cached;
    const dir = await fs.mkdtemp(join(tmpdir(), 'grimoire-panorama-'));
    try {
        await runVpkmergeStdout(['panorama', 'dump', '--vpk', vpkPath, '--out-dir', dir, '--panorama-only', '--no-raw'], DUMP_TIMEOUT_MS);
        const refs: PanoramaReference[] = [];
        for (const file of await files(dir)) {
            const from = `${relative(dir, file).split(sep).join('/').toLowerCase()}_c`;
            refs.push(...referencesInSource(from, await fs.readFile(file, 'utf8')));
        }
        cache.set(signature, refs);
        if (cache.size > 200) cache.delete(cache.keys().next().value as string);
        return refs;
    } catch (error) {
        console.warn('[launch-preflight] Panorama dump failed:', error instanceof Error ? error.message : error);
        return null;
    } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
}

export function resetPanoramaReferencesForTests(): void { cache.clear(); }
