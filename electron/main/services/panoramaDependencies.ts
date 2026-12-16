import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join, relative, sep } from 'path';
import { crc32 } from 'zlib';
import { runVpkmergeStdout } from './modMerger';
import { parseVpkDirectoryCached, readVpkEntryBytes } from './vpk';

/**
 * Reads the Panorama files a mod ships and lists what each one loads.
 *
 * Compiled Panorama resources keep their includes in a compressed block, so
 * the reader is `vpkmerge panorama dump`, which rebuilds layout and style
 * source. Calibration on the 2026-12-13 Deadlock build (914 Panorama code
 * entries, 1,102 `src` includes and 5 distinct style imports): every layout and
 * script include resolved inside the base pack, and one style `@import` did not.
 * So a missing include is strong evidence and a missing `@import` is weak,
 * except inside hud.xml's style chain, where a failed import fails the HUD
 * (2026-12-14) and the launch preflight treats it as confirmed.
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

/**
 * include and script are strong evidence; import, tooltip layout and particle are weaker.
 * self is an include or import of the file itself, which Deadlock refuses
 * ("A style file cannot import itself").
 */
export type PanoramaReferenceKind = 'include' | 'script' | 'import' | 'layout' | 'particle' | 'self';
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

interface PanoramaDump { decoded: Set<string>; refs: PanoramaReference[]; panels: PanoramaPanelUse[] }
const cache = new Map<string, PanoramaDump>();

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
    return refs.map(ref => ref.to === from ? { ...ref, kind: 'self' as const } : ref);
}

export interface PanoramaPanelUse {
    /** Compiled layout entry, lowercase. */
    from: string;
    /** Element name as written, which Panorama reads as the panel type. */
    type: string;
    /** 1-based line in the decoded layout. */
    line: number;
    /**
     * The layout's top panel. Panorama applies a layout to a panel that already
     * exists, so the top element names a type for other layouts to use rather
     * than one the engine must build: 16 stock top elements appear in no game
     * binary and load (build 6913).
     */
    root: boolean;
}

const LAYOUT_STRUCTURE = new Set(['root', 'styles', 'scripts', 'include', 'snippets', 'snippet', 'script', 'layout']);

/**
 * Panel elements a decoded layout creates, with the top panel marked. Snippet
 * bodies count as created panels: the layout instantiates them from script.
 */
export function panelTypesInLayout(from: string, text: string): PanoramaPanelUse[] {
    if (!from.endsWith('.vxml_c')) return [];
    const source = text.replace(/<!--[\s\S]*?-->/g, match => match.replace(/[^\n]/g, ' '));
    const uses: PanoramaPanelUse[] = [];
    let snippets = 0;
    let rootSeen = false;
    for (const match of source.matchAll(/<(\/?)([A-Za-z_][\w.-]*)/g)) {
        const [, close, type] = match;
        const lower = type.toLowerCase();
        if (lower === 'snippets') { snippets += close ? -1 : 1; continue; }
        if (close || LAYOUT_STRUCTURE.has(lower)) continue;
        const root = !rootSeen && snippets === 0;
        if (root) rootSeen = true;
        uses.push({ from, type, line: source.slice(0, match.index).split('\n').length, root });
    }
    return uses;
}

/**
 * True when a game binary names this panel type as a whole word (not inside a
 * longer identifier). Calibrated on build 6913 against client.dll, panorama.dll
 * and panoramauiclient.dll: every type stock hud.xml creates below its top
 * panel is named there, and the two the August HUD pack created
 * (CitadelChatWheel, CitadelRadialAbilities) are named in none of the 97
 * binaries the game ships. The engine stopped on the first of them
 * ("Unrecognized panel type: CitadelChatWheel", 2026-12-12).
 */
export function panelTypeNamedIn(type: string, binaries: Buffer[]): boolean {
    const needle = Buffer.from(type, 'latin1');
    const word = (byte: number | undefined) => byte !== undefined && (
        (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a) || byte === 0x5f);
    for (const binary of binaries) {
        for (let at = binary.indexOf(needle); at !== -1; at = binary.indexOf(needle, at + 1)) {
            if (!word(binary[at - 1]) && !word(binary[at + needle.length])) return true;
        }
    }
    return false;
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

const CODE_ENTRY = /^panorama\/(?:layout|scripts|styles)\/.+\.(?:vxml_c|vjs_c|vts_c|vcss_c)$/i;

/** The DATA block of a compiled resource, or null when the header or block table is not intact. */
function dataBlock(resource: Buffer): Buffer | null {
    if (resource.length < 16) return null;
    const table = 8 + resource.readUInt32LE(8);
    const count = resource.readUInt32LE(12);
    for (let i = 0; i < count; i++) {
        const at = table + i * 12;
        if (at + 12 > resource.length) return null;
        if (resource.toString('latin1', at, at + 4) !== 'DATA') continue;
        const start = at + 4 + resource.readUInt32LE(at + 4);
        const end = start + resource.readUInt32LE(at + 8);
        return end <= resource.length ? resource.subarray(start, end) : null;
    }
    return null;
}

/**
 * Source text of an entry that stores it uncompressed, which vpkmerge 0.30.1
 * leaves as raw-only: layouts whose DATA block is a CRC32, a zero name count
 * and the XML (the Deadlock Utils pack, 2026-12-16), and every `.vts_c` script,
 * whose DATA block is the script itself. A layout must match its checksum.
 * A script has none, so it must at least be non-empty UTF-8 without NULs. Null
 * means still unreadable, so a damaged file keeps its launch finding.
 */
export function plainPanoramaSource(entry: string, resource: Buffer): string | null {
    const data = dataBlock(resource);
    if (!data) return null;
    let text: Buffer;
    if (/\.vts_c$/i.test(entry)) {
        text = data;
    } else {
        if (data.length < 6 || data.readUInt16LE(4) !== 0) return null;
        text = data.subarray(6);
        if (crc32(text) !== data.readUInt32LE(0)) return null;
    }
    if (!text.length || text.includes(0)) return null;
    try { return new TextDecoder('utf-8', { fatal: true }).decode(text); } catch { return null; }
}

async function panoramaDump(vpkPath: string): Promise<PanoramaDump | null> {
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
        const dump: PanoramaDump = { decoded: new Set(), refs: [], panels: [] };
        const add = (from: string, text: string) => {
            dump.decoded.add(from);
            dump.refs.push(...referencesInSource(from, text));
            dump.panels.push(...panelTypesInLayout(from, text));
        };
        for (const file of await files(dir)) {
            add(`${relative(dir, file).split(sep).join('/').toLowerCase()}_c`, await fs.readFile(file, 'utf8'));
        }
        for (const path of parseVpkDirectoryCached(vpkPath) ?? []) {
            const from = path.toLowerCase();
            if (!CODE_ENTRY.test(from) || dump.decoded.has(from)) continue;
            const bytes = readVpkEntryBytes(vpkPath, path);
            const text = bytes && plainPanoramaSource(from, bytes);
            if (text) add(from, text);
        }
        cache.set(signature, dump);
        if (cache.size > 200) cache.delete(cache.keys().next().value as string);
        return dump;
    } catch (error) {
        console.warn('[launch-preflight] Panorama dump failed:', error instanceof Error ? error.message : error);
        return null;
    } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
}

const entryCache = new Map<string, PanoramaReference[]>();

/**
 * References held by named entries of a large pack (the base game), decoded one
 * entry at a time. Dumping all of citadel/pak01 takes about 30 s; a few entries
 * take about a second, so the HUD's style chain can be followed through base
 * files without decoding the whole game. The caller requests only entries known
 * to exist in this pack. Missing output means an incomplete decode.
 */
export async function entryReferences(vpkPath: string, entries: string[]): Promise<PanoramaReference[] | null> {
    let signature: string;
    try {
        const stat = await fs.stat(vpkPath, { bigint: true });
        signature = `${vpkPath}|${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    } catch { return null; }
    const wanted = entries.filter(entry => !entryCache.has(`${signature}|${entry}`));
    if (wanted.length) {
        const dir = await fs.mkdtemp(join(tmpdir(), 'grimoire-panorama-entries-'));
        try {
            await runVpkmergeStdout(['panorama', 'dump', '--vpk', vpkPath, '--out-dir', dir, '--no-raw',
                ...wanted.flatMap(entry => ['--prefix', entry.replace(/_c$/, '')])], DUMP_TIMEOUT_MS);
            const found = new Map<string, PanoramaReference[]>();
            for (const file of await files(dir)) {
                const from = `${relative(dir, file).split(sep).join('/').toLowerCase()}_c`;
                if (wanted.includes(from)) found.set(from, referencesInSource(from, await fs.readFile(file, 'utf8')));
            }
            if (found.size !== wanted.length) return null;
            for (const [entry, refs] of found) entryCache.set(`${signature}|${entry}`, refs);
        } catch (error) {
            console.warn('[launch-preflight] Panorama entry dump failed:', error instanceof Error ? error.message : error);
            return null;
        } finally {
            await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
    }
    return entries.flatMap(entry => entryCache.get(`${signature}|${entry}`) ?? []);
}

/** Null means the files could not be read: unknown, never "no references". */
export async function panoramaReferences(vpkPath: string, expected: string[] = []): Promise<PanoramaReference[] | null> {
    const dump = await panoramaDump(vpkPath);
    if (!dump) return null;
    if (expected.some(path => !dump.decoded.has(path.toLowerCase()))) {
        // A partial dump must not prevent a successful retry.
        for (const [key, value] of cache) if (value === dump) cache.delete(key);
        return null;
    }
    return dump.refs;
}

/** Panel elements in the mod's layouts. Null means the files could not be read. */
export async function panoramaPanelUses(vpkPath: string): Promise<PanoramaPanelUse[] | null> {
    return (await panoramaDump(vpkPath))?.panels ?? null;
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

export function resetPanoramaReferencesForTests(): void { cache.clear(); entryCache.clear(); }
