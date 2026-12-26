#!/usr/bin/env node
// Runs the finished vpkmerge binary and confirms it still has every command and
// flag the app passes to it, plus the JSON shape of the checks the app parses.
//
// Why: in October a release shipped an engine that lacked three commands the
// app used, and the app hid the failure (it treats a failed check as "no
// answer"). scripts/check-release-engine-pin.mjs only reads workflow text; this
// one asks the binary. It needs no Rust build: `--help` for the surface, plus
// tiny VPKs written here for the JSON checks.
//
// CONTRACTS is the list of what electron/main passes to the engine. It is built
// from every runVpkmerge* call site; scripts/check-engine-commands.test.ts
// fails when the app calls a command or flag that is not listed here.
//
// Usage: pnpm engine:check [--binary <path>] [--strict] [--fork]
//   --strict  a missing binary is a failure (release builds). Without it a
//             missing binary prints a note and exits 0, so a fresh clone can push.
//   --fork    also require the fork-only commands. Implied when the binary has
//             the `.local-build` marker that `pnpm use-local-vpkmerge` writes.
//             A stock upstream binary (what `pnpm install` fetches) is expected
//             to lack them; they are listed as skipped, not failed.

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const S = 'electron/main/services/';

const ASSET = {
    win32: 'vpkmerge-windows-x86_64.exe',
    linux: 'vpkmerge-linux-x86_64',
    darwin: 'vpkmerge-macos-aarch64',
}[process.platform];

/**
 * `path` is the subcommand path ([] is the root merge command). `flags` is every
 * flag the app passes to it. `files` are the app files that need it, named in the
 * failure message. `fork` marks commands only the forked engine has.
 */
export const CONTRACTS = [
    { path: [], flags: ['--strict', '--version', '--extra-file'], files: ['modMerger.ts', 'heroCards.ts', 'heroSounds.ts', 'ipc/foundry.ts'] },
    { path: ['vdata-check'], flags: ['--base', '--json'], files: ['vdataCheck.ts'] },
    { path: ['attachments', 'check'], flags: ['--base', '--json'], files: ['vdataCheck.ts'] },
    { path: ['attachments', 'heal'], flags: ['--base', '--output', '--json'], files: ['attachmentHeal.ts'] },
    { path: ['compatibility', 'check'], flags: ['--base', '--json', '--animation-overrides'], files: ['compatibilityHeal.ts'] },
    { path: ['compatibility', 'heal'], flags: ['--base', '--output', '--json', '--animation-overrides'], files: ['compatibilityHeal.ts'] },
    { path: ['split'], flags: ['--plan'], files: ['heroCards.ts', 'heroSounds.ts', 'modMerger.ts'] },
    { path: ['metadata'], flags: ['--vpk', '--output', '--extra-file', '--drop-entry'], files: ['modMerger.ts'] },
    { path: ['portrait'], flags: ['--hero', '--out', '--manifest'], files: ['heroPortraits.ts'] },
    { path: ['icon'], flags: ['--template-vpk', '--set', '--encode-vpk'], files: ['customHeroCards.ts', 'foundryTextureReplace.ts'] },
    { path: ['soundevents'], flags: ['--from-vpk', '--set', '--encode-vpk', '--with-format', '--help'], files: ['heroSounds.ts', 'heroParticleSources.ts', 'skinEditor.ts', 'movementFx.ts'] },
    { path: ['soundswap'], flags: ['--from-vpk', '--clip', '--audio', '--loop', '--trim-start', '--trim-end', '--gain-db', '--event', '--hero', '--soundevents', '--pool', '--encode-vpk'], files: ['foundryCatalog.ts', 'repairReview.ts'] },
    { path: ['texture-info'], flags: ['--vpk', '--base', '--entry'], files: ['skinEditor.ts'] },
    { path: ['texture-hdr'], flags: ['--from-vpk', '--out', '--max-size'], files: ['hideoutScene.ts'] },
    { path: ['texture-volume'], flags: ['--from-vpk', '--out'], files: ['hideoutScene.ts', 'hideoutAtmosphere.ts'] },
    { path: ['cubemap'], flags: ['--from-vpk', '--out-dir', '--slice'], files: ['hideoutScene.ts', 'hideoutAtmosphere.ts'] },
    { path: ['recolor-hero'], flags: ['--hero', '--vpk', '--hue', '--saturation', '--brightness', '--encode-vpk', '--preview-png'], files: ['heroColors.ts'] },
    { path: ['prism'], flags: ['--hero', '--vpk', '--hue-offset', '--saturation', '--brightness', '--animated', '--gradient', '--encode-vpk'], files: ['heroColors.ts'] },
    { path: ['trippy-vfx'], flags: ['--hero', '--vpk', '--style', '--intensity', '--phase', '--animation-style', '--animation-intensity', '--targets', '--encode-vpk'], files: ['heroColors.ts'] },
    { path: ['trippy-skin'], flags: ['--hero', '--vpk', '--base', '--material', '--style', '--intensity', '--phase', '--scroll', '--scale', '--repaint', '--palette', '--hue-shift', '--saturation', '--brightness', '--mask', '--targets', '--encode-vpk'], files: ['skinEditor.ts', 'trippyEffects.ts'] },
    { path: ['trippy-preview'], flags: ['--style', '--phase', '--scroll', '--intensity', '--frames', '--size', '--out', '--palette', '--scale'], files: ['trippyEffects.ts'] },
    { path: ['vmat'], flags: ['--vpk', '--base', '--entry', '--list', '--set-vec', '--set-int', '--set-expr', '--encode-vpk'], files: ['skinEditor.ts', 'assetInspection.ts', 'skinDoctor.ts'] },
    { path: ['soul-container', 'import'], flags: ['--glb', '--pak', '--out', '--name', '--orient', '--glow', '--rotate', '--yaw', '--no-upright'], files: ['soulContainerImport.ts'] },
    { path: ['soul-container', 'import-urn'], flags: ['--glb', '--pak', '--out', '--name', '--orient', '--span', '--rotate', '--ground'], files: ['spiritUrnImport.ts'] },
    { path: ['panorama', 'dump'], flags: ['--vpk', '--out-dir', '--prefix', '--mips', '--panorama-only', '--no-raw'], files: ['panoramaDependencies.ts', 'heroParticleExport.ts', 'heroShaderNoise.ts'] },
    { path: ['workshop', 'motions'], flags: ['--vpk', '--entry', '--out'], files: ['heroPoseModels.ts', 'animationModPreview.ts'] },
    { path: ['workshop', 'movement'], flags: ['--vpk', '--encode-vpk'], files: ['movementFx.ts'] },
    { path: ['workshop', 'surface'], flags: ['--vpk', '--entry', '--mode', '--opacity', '--mask', '--encode-vpk'], files: ['skinEditor.ts'] },
    { path: ['workshop', 'finish'], flags: ['--vpk', '--entry', '--roughness', '--metalness', '--mask', '--encode-vpk'], files: ['skinEditor.ts'] },
    { path: ['workshop', 'glow'], flags: ['--vpk', '--entry', '--mask', '--color', '--strength', '--animation', '--speed', '--paint-colors', '--encode-vpk'], files: ['skinEditor.ts'] },
    { path: ['model', 'export'], flags: ['--vpk', '--base', '--entry', '--hero', '--clip', '--pose', '--require-pose', '--no-anim', '--mesh-group', '--material-group', '--include-outline-shells', '--max-texture', '--out'], files: ['heroPoseModels.ts', 'skinTemplate.ts', 'hideoutScene.ts', 'foundryModels.ts', 'modelReplacement.ts', 'particleMeshExport.ts', 'soulContainerImport.ts'] },
    { path: ['model', 'export-scene'], flags: ['--vpk', '--base', '--manifest', '--max-texture'], files: ['hideoutScene.ts'] },
    { path: ['model', 'edit'], flags: ['--vpk', '--base', '--entry', '--list-drawcalls', '--remove-material', '--json', '--encode-vpk'], files: ['skinEditor.ts'] },
    { path: ['model', 'clips'], flags: ['--vpk', '--base', '--entry', '--json'], files: ['heroPoseModels.ts', 'skinTemplate.ts', 'abilityPreview.ts'] },
    { path: ['model', 'femodel'], flags: ['--vpk', '--base', '--entry', '--hero'], files: ['heroPoseModels.ts', 'forgeMcp.ts'] },
    { path: ['model', 'live-materials'], flags: ['--vpk', '--base', '--hero', '--json'], files: ['heroPoseModels.ts', 'particleAttachments.ts'] },
    { path: ['catalog', 'voiceline'], flags: ['--vpk', '--hero', '--search', '--limit', '--json'], files: ['foundryCatalog.ts'] },
    { path: ['catalog', 'herosounds'], flags: ['--vpk', '--hero', '--category', '--search', '--limit', '--json'], files: ['foundryCatalog.ts'] },
    { path: ['catalog', 'globalsounds'], flags: ['--vpk', '--category', '--source', '--search', '--limit', '--json'], files: ['foundryCatalog.ts'], fork: true },
    { path: ['catalog', 'voiceclip'], flags: ['--vpk', '--entry', '--out'], files: ['foundryCatalog.ts', 'foundryForge.ts', 'repairReview.ts'] },
    { path: ['catalog', 'texture'], flags: ['--vpk', '--category', '--search', '--path', '--thumbs', '--thumb-size', '--json'], files: ['foundryCatalog.ts', 'hideoutScene.ts', 'particleBundle.ts'] },
    { path: ['catalog', 'heroes'], flags: ['--vpk', '--all', '--json'], files: ['foundryCatalog.ts'] },
    { path: ['catalog', 'cache'], flags: ['--vpk', '--dir', '--json'], files: ['foundryCatalog.ts'] },
];

// A tiny single-archive VPK (v2, data inline) so no Rust-built fixture is needed.
function writeVpk(path, files = {}) {
    const tree = [];
    const data = [];
    let offset = 0;
    const cstr = (text) => Buffer.concat([Buffer.from(text), Buffer.from([0])]);
    for (const [name, bytes] of Object.entries(files)) {
        const [, dir = ' ', base, ext] = /^(?:(.*)\/)?([^/.]+)\.([^./]+)$/.exec(name);
        const entry = Buffer.alloc(18);
        entry.writeUInt32LE(crc32(bytes) >>> 0, 0);
        entry.writeUInt16LE(0x7fff, 6);
        entry.writeUInt32LE(offset, 8);
        entry.writeUInt32LE(bytes.length, 12);
        entry.writeUInt16LE(0xffff, 16);
        tree.push(cstr(ext), cstr(dir), cstr(base), entry, Buffer.from([0, 0]));
        data.push(bytes);
        offset += bytes.length;
    }
    tree.push(Buffer.from([0]));
    const treeBytes = Buffer.concat(tree);
    const body = Buffer.concat(data);
    const header = Buffer.alloc(28);
    header.writeUInt32LE(0x55aa1234, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(treeBytes.length, 8);
    header.writeUInt32LE(body.length, 12);
    writeFileSync(path, Buffer.concat([header, treeBytes, body]));
}

function run(bin, args) {
    return new Promise((resolveRun, rejectRun) => {
        execFile(bin, args, { encoding: 'utf8', timeout: 20_000, windowsHide: true, maxBuffer: 16 << 20 }, (error, stdout, stderr) => {
            if (error) rejectRun(Object.assign(error, { stderr }));
            else resolveRun(stdout);
        });
    });
}

const flagIn = (help, flag) => new RegExp(`(?<![\\w-])${flag.replace(/[-]/g, '\\-')}(?![\\w-])`).test(help);
const where = (contract) => contract.files.map((file) => (file.includes('/') ? '' : S) + file).join(', ');
const name = (contract) => `vpkmerge ${contract.path.join(' ') || '(merge)'}`;

async function checkHelp(bin, contract) {
    let help;
    try {
        help = await run(bin, [...contract.path, '--help']);
    } catch (error) {
        const reason = String(error.stderr || error.message).split('\n').find(Boolean) ?? 'no output';
        return [`${name(contract)}: command missing from this engine (${reason.trim()}). Needed by ${where(contract)}.`];
    }
    return contract.flags
        .filter((flag) => flag !== '--help' && flag !== '--version' && !flagIn(help, flag))
        .map((flag) => `${name(contract)} ${flag}: flag missing from this engine. Needed by ${where(contract)}.`);
}

// The app reads `{ mod, reports }` per mod and leaves out any row without
// `reports`, so an unreadable mod must come back as `{ mod, error }`, never as a
// clean `reports: []`. A change here would make a broken mod look clean.
async function checkJsonShapes(bin) {
    const problems = [];
    const dir = mkdtempSync(join(tmpdir(), 'grimoire-engine-check-'));
    try {
        const base = join(dir, 'base.vpk');
        const clean = join(dir, 'clean.vpk');
        const broken = join(dir, 'broken.vpk');
        writeVpk(base, { 'scripts/heroes.vdata_c': Buffer.from('base') });
        writeVpk(clean, { 'notes/readme.txt': Buffer.from('hello') });
        writeFileSync(broken, 'this is not a vpk');
        for (const command of [['vdata-check'], ['attachments', 'check'], ['compatibility', 'check']]) {
            const label = `vpkmerge ${command.join(' ')}`;
            const file = command[0] === 'vdata-check' ? 'vdataCheck.ts' : command[0] === 'attachments' ? 'vdataCheck.ts' : 'compatibilityHeal.ts';
            let rows;
            try {
                rows = JSON.parse(await run(bin, [...command, '--base', base, '--json', clean, broken]));
            } catch (error) {
                problems.push(`${label}: did not return JSON for a clean and an unreadable mod (${String(error.message).split('\n')[0]}). Parsed by ${S}${file}.`);
                continue;
            }
            const [cleanRow, brokenRow] = Array.isArray(rows) ? rows : [];
            if (rows.length !== 2 || cleanRow?.mod !== clean || !Array.isArray(cleanRow.reports) || cleanRow.reports.length !== 0) {
                problems.push(`${label}: a readable mod no longer comes back as { mod, reports: [] }. Parsed by ${S}${file}.`);
            }
            if (brokenRow?.mod !== broken || typeof brokenRow.error !== 'string' || 'reports' in brokenRow) {
                problems.push(`${label}: an unreadable mod must come back as { mod, error } with no reports, or it reads as clean. Parsed by ${S}${file}.`);
            }
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    return problems;
}

export async function checkEngine(bin, { fork }) {
    const required = CONTRACTS.filter((contract) => fork || !contract.fork);
    const skipped = CONTRACTS.filter((contract) => !required.includes(contract));
    const version = (await run(bin, ['--version']).catch(() => '')).trim();
    const problems = version ? [] : [`vpkmerge --version printed nothing. Needed by ${S}ipc/foundry.ts.`];
    const results = await Promise.all([...required.map((contract) => checkHelp(bin, contract)), checkJsonShapes(bin)]);
    for (const list of results) problems.push(...list);
    return { problems, skipped, version, commands: required.length, flags: required.reduce((sum, c) => sum + c.flags.length, 0) };
}

function main(argv) {
    const flag = (name) => argv.includes(name);
    const binaryArg = argv.indexOf('--binary') >= 0 ? argv[argv.indexOf('--binary') + 1] : undefined;
    const explicit = binaryArg ?? process.env.VPKMERGE_BINARY;
    const bin = explicit ? resolve(explicit) : ASSET ? join(root, 'resources', 'vpkmerge', ASSET) : '';
    const strict = flag('--strict');
    if (!bin || !existsSync(bin)) {
        const message = `no vpkmerge binary at ${bin || '(unsupported platform)'}. Run \`pnpm fetch-vpkmerge\` (or \`pnpm use-local-vpkmerge\`).`;
        if (strict) {
            console.error(`[check-engine-commands] FAILED: ${message}`);
            return Promise.resolve(1);
        }
        console.log(`[check-engine-commands] skipped: ${message} Pass --strict to fail on this.`);
        return Promise.resolve(0);
    }
    const fork = flag('--fork') || existsSync(join(dirname(bin), '.local-build'));
    const started = Date.now();
    return checkEngine(bin, { fork }).then((result) => {
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        for (const contract of result.skipped) {
            console.log(`[check-engine-commands] note: ${name(contract)} is fork-only and this is a stock engine; not required (use --fork to require it).`);
        }
        if (result.problems.length) {
            console.error(`[check-engine-commands] FAILED: ${bin} (${result.version}) does not match what the app calls:`);
            for (const problem of result.problems) console.error(`  - ${problem}`);
            return 1;
        }
        console.log(`[check-engine-commands] OK: ${result.version}, ${result.commands} commands and ${result.flags} flags, JSON shapes, ${seconds}s${fork ? ' (fork)' : ' (stock)'}`);
        return 0;
    });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
