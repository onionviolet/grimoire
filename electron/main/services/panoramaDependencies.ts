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
 * Correction, 2026-12-13: that one import (split_label) resolves in
 * game/core/pak01_dir.vpk, which the game mounts as `Game core`. The base set
 * the caller checks against must include core.
 *
 * Tooltip layouts (`file://{resources}/layout/...xml`) and particle panels
 * (`particleName="...vpcf"`) resolve fully in stock (2 and 21 references, none
 * missing), so a missing one is useful evidence. Images are not read: stock
 * itself references 1,250 of 3,134 images that neither base pack ships, so a
 * missing image says nothing about a mod. Scripts create panels by type name
 * (`$.CreatePanel("Panel", ...)`); none of the real mods examined loads a
 * layout file from script, so script panel creation adds no file references.
 */

/** include and script are strong evidence; import, tooltip layout and particle are weaker. */
export type PanoramaReferenceKind = 'include' | 'script' | 'import' | 'layout' | 'particle';
export interface PanoramaReference {
    /** Compiled entry path of the file that holds the reference, lowercase. */
    from: string;
    /** Compiled entry path it loads, lowercase. */
    to: string;
    kind: PanoramaReferenceKind;
}

const SOURCE_EXTENSIONS = /\.(?:vxml|vcss|vjs|vts)$/i;
// A path never holds quotes, whitespace, `+` or braces. Without this, `[^"]` ran
// across JavaScript string concatenation ('features/' + id + '/manifest.vjs')
// and reported a file name that is really code (seen in the QOL Lock pack).
const PATH = String.raw`[^"'()\s+{}$<>;,\\]+?`;
const SRC = new RegExp(String.raw`\b(?:src|href)="s2r:\/\/(panorama\/${PATH}\.(?:vcss|vjs|vxml|vts))(?:_c)?"`, 'gi');
const IMPORT = new RegExp(String.raw`@(?:import|include)[^;\n]*?["'(]\s*s2r:\/\/(panorama\/${PATH}\.vcss)(?:_c)?`, 'gi');
const TOOLTIP = new RegExp(String.raw`file:\/\/\{resources\}\/(layout\/${PATH})\.xml`, 'gi');
const PARTICLE = new RegExp(String.raw`particleName="(particles\/${PATH}\.vpcf)(?:_c)?"`, 'gi');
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
    if (from.endsWith('.vcss_c')) text = text.replace(/\/\*[\s\S]*?\*\//g, '');
    if (from.endsWith('.vxml_c')) text = text.replace(/<!--[\s\S]*?-->/g, '');
    const refs: PanoramaReference[] = [];
    for (const match of text.matchAll(SRC)) {
        refs.push({ from, to: `${match[1].toLowerCase()}_c`, kind: match[1].toLowerCase().endsWith('.vjs') ? 'script' : 'include' });
    }
    for (const match of text.matchAll(IMPORT)) refs.push({ from, to: `${match[1].toLowerCase()}_c`, kind: 'import' });
    for (const match of text.matchAll(TOOLTIP)) refs.push({ from, to: `panorama/${match[1].toLowerCase()}.vxml_c`, kind: 'layout' });
    for (const match of text.matchAll(PARTICLE)) refs.push({ from, to: `${match[1].toLowerCase()}_c`, kind: 'particle' });
    return refs.filter(ref => ref.to !== from);
}

export interface PanoramaDoubleLoad {
    /** Layout that includes the style directly. */
    layout: string;
    /** Nested style file whose @import loads it again. */
    via: string;
    /** Style file loaded twice. */
    style: string;
    /**
     * The layout includes the style before the sheet that leads to the second
     * import: the order seen to fail. False when the import comes first, which
     * the engine has not been seen to reject.
     */
    includedFirst: boolean;
}

/**
 * A style a layout includes directly that a nested style file (one the layout
 * reaches only through @import) imports again. Deadlock rejects that import
 * ("is trying to import ..., but that file has already been included either
 * from the layout file directly, or from a different @import"), the style
 * holding it fails, and a required layout such as hud.xml then fails to load:
 * the game stops at startup (2026-12-14, build 6913: hud.xml included
 * ability_property_icons, and hud.vcss imported a feature sheet that imported
 * it again).
 *
 * Narrow on purpose. The base game itself has 13 layouts whose directly
 * included sheet re-imports another direct include (gamestyles importing
 * citadel_base_styles) and they load, as did an import of qollock_global from
 * hud.vcss. Only the nested shape, with the direct include first, is the one
 * the engine was seen to reject; includedFirst tells the two orders apart.
 * Reads only the references given, so pass the winning files across packs; an import inside
 * a base-game style the pack does not ship is not followed.
 */
export function doubleStyleLoads(refs: PanoramaReference[]): PanoramaDoubleLoad[] {
    const imports = new Map<string, string[]>();
    for (const ref of refs) {
        if (ref.kind === 'import' && ref.from.endsWith('.vcss_c')) imports.set(ref.from, [...(imports.get(ref.from) ?? []), ref.to]);
    }
    const found: PanoramaDoubleLoad[] = [];
    const layouts = [...new Set(refs.filter(ref => ref.from.endsWith('.vxml_c')).map(ref => ref.from))];
    for (const layout of layouts) {
        const order = [...new Set(refs.filter(ref => ref.from === layout && ref.kind === 'include' && ref.to.endsWith('.vcss_c')).map(ref => ref.to))];
        const direct = new Set(order);
        const visited = new Set<string>();
        const walk = (root: number, style: string, nested: boolean): void => {
            for (const next of imports.get(style) ?? []) {
                if (nested && direct.has(next)) found.push({ layout, via: style, style: next, includedFirst: order.indexOf(next) < root });
                if (direct.has(next) || visited.has(next)) continue;
                visited.add(next);
                walk(root, next, true);
            }
        };
        // The same intermediate can be reached both before and after the direct include.
        order.forEach((style, index) => {
            visited.clear();
            walk(index, style, false);
        });
    }
    return found;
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

/**
 * Null when vpkmerge itself starts and answers; otherwise why it cannot. Lets a
 * failed decode be told apart: a broken or missing tool is one problem with
 * the reader, not a defect in every mod it was asked to read.
 */
export async function vpkmergeProblem(): Promise<string | null> {
    try {
        await runVpkmergeStdout(['--version'], 10_000);
        return null;
    } catch (error) {
        return (error instanceof Error ? error.message : String(error)).slice(0, 300);
    }
}

export function resetPanoramaReferencesForTests(): void { cache.clear(); }
