import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { RepairPreview, RepairStatus } from '../../../src/types/mcp';
import { buildCompatibilityRepair, fileHash, hasOtherAnimationOverrides, repairModCompatibility } from './compatibilityHeal';
import { getCitadelPath, isReservedPriorityVpkPath } from './deadlock';
import { diffVpkEntryIndexes } from './foundryBuildSnapshots';
import { runVpkmerge } from './modMerger';
import { hasPendingMetadataRecovery, modLoadOrder, scanModsReadOnly, type Mod } from './mods';
import { getActiveDeadlockPath, loadSettings } from './settings';
import { findChunkSiblingNames, parseVpkDirectoriesAsync, parseVpkEntryIndex } from './vpk';

const MAX_AUDIO = 32 * 1024 * 1024;
const TEN_MINUTES = 600_000;
type SoundEdit = { entry: string; gainDb: number } | { entry: string; mp3: Uint8Array };

function order(mod: Mod) {
    return mod.mountOrder === undefined ? modLoadOrder(mod.path, mod.priority) : mod.mountOrder * 100 + mod.priority;
}

async function inventory(game: string, modId: string) {
    const mods = await scanModsReadOnly(game);
    const matches = mods.filter(mod => mod.id === modId && !isReservedPriorityVpkPath(mod.path));
    if (matches.length !== 1) throw new Error('Refresh the selected mod.');
    const mod = matches[0];
    const mounted = mods.filter(item => item.enabled && item.mountOrder !== -1).sort((a, b) => order(a) - order(b));
    return { mod, mounted, mods };
}

/** Include other providers, even those ignored in the overlap UI. */
async function providers(mounted: Mod[], paths: string[]) {
    const trees = await parseVpkDirectoriesAsync(mounted.map(item => item.path));
    const targets = new Set(paths.map(path => path.toLowerCase()));
    const winners = new Map<string, Mod>();
    for (const item of mounted) {
        const files = trees.get(item.path);
        if (!files) throw new Error('Cannot verify load order.');
        for (const file of files) {
            const key = file.toLowerCase();
            if (targets.has(key) && !winners.has(key)) winners.set(key, item);
        }
    }
    return winners;
}

export async function inspectEntries(game: string, modId: string, query: string, offset: number, limit: number) {
    const { mod, mounted } = await inventory(game, modId);
    const entries = parseVpkEntryIndex(mod.path)?.filter(item => item.path.toLowerCase().includes(query.toLowerCase()));
    if (!entries) throw new Error('Cannot read archive.');
    const page = entries.slice(offset, offset + limit);
    const winners = await providers(mounted, page.map(item => item.path));
    return {
        total: entries.length, offset, nextOffset: offset + limit < entries.length ? offset + limit : null,
        items: page.map(item => {
            const winner = winners.get(item.path.toLowerCase());
            return { entry: item.path, size: item.size, winningModId: winner?.id ?? null, selectedWins: winner?.id === mod.id };
        }),
    };
}

async function libraryStamp(game: string, mods: Mod[]) {
    const paths = [join(getCitadelPath(game), 'pak01_dir.vpk'), ...mods.map(mod => mod.path)];
    const files = await Promise.all(paths.map(async path => {
        const stat = await fs.stat(path);
        return [path, stat.size, stat.mtimeMs, stat.ctimeMs];
    }));
    return JSON.stringify([loadSettings().devMode, files, mods.map(m => [m.id, m.enabled, m.mountOrder, m.priority])]);
}

async function decode(path: string, entry: string, file: string) {
    await runVpkmerge(['catalog', 'voiceclip', '--vpk', path, '--entry', entry, '--out', file]);
    if ((await fs.stat(file)).size > MAX_AUDIO) throw new Error('Clip too large.');
    return 'data:audio/mpeg;base64,' + (await fs.readFile(file)).toString('base64');
}

async function buildSound(dir: string, mod: Mod, sound: SoundEdit, output: string) {
    const entry = sound.entry;
    const source = join(dir, 'original.mp3');
    const before = await decode(mod.path, entry, source).catch(() => undefined);
    const args = ['soundswap', '--from-vpk', mod.path, '--clip', entry, '--loop', 'auto'];
    if ('mp3' in sound) {
        if (!(sound.mp3 instanceof Uint8Array) || !sound.mp3.length || sound.mp3.length > MAX_AUDIO) throw new Error('Invalid MP3.');
        const input = join(dir, 'edited.mp3');
        await fs.writeFile(input, sound.mp3);
        args.push('--audio', input);
    } else {
        if (!before || !Number.isFinite(sound.gainDb) || sound.gainDb < -24 || sound.gainDb > 6 || sound.gainDb === 0) {
            throw new Error('Invalid gain or undecodable sound.');
        }
        args.push('--audio', source, '--gain-db', String(sound.gainDb));
    }
    const patch = join(dir, 'sound_dir.vpk');
    await runVpkmerge([...args, '--encode-vpk', patch]);
    await runVpkmerge([output, mod.path, patch]);
    const after = await decode(output, entry, join(dir, 'after.mp3'));
    return { before, after, gainDb: 'gainDb' in sound ? sound.gainDb : undefined };
}

async function buildReview(dir: string, game: string, modId: string, fromMcp: boolean, edit?: SoundEdit) {
    const { mod, mounted, mods } = await inventory(game, modId);
    const stamp = await libraryStamp(game, mods);
    const root = getCitadelPath(game);
    const base = join(root, 'pak01_dir.vpk');
    const staged = join(dir, 'review_dir.vpk');
    async function validate(path: string) {
        if (path !== mod.path || getActiveDeadlockPath() !== game || hasPendingMetadataRecovery(game)
            || (fromMcp && !loadSettings().experimentalMcp) || relative(await fs.realpath(mod.path), join(await fs.realpath(root), mod.path.slice(root.length + 1))) !== ''
            || findChunkSiblingNames(mod.fileName, await fs.readdir(dirname(mod.path))).length
            || stamp !== await libraryStamp(game, (await inventory(game, modId)).mods)) {
            throw new Error('Unsafe or stale repair.');
        }
    }
    await validate(mod.path);
    const original = parseVpkEntryIndex(mod.path);
    if (!original || !original.length || original.some(item => item.archiveIndex !== 0x7fff)) throw new Error('Expected a single VPK.');
    const sourceHash = await fileHash(mod.path);
    const expected = new Map<string, RepairPreview['changes'][number]['fixes']>();
    let sound: RepairPreview['sound'];
    if (edit) {
        const target = original.find(item => item.path === edit.entry);
        if (!target || target.size > MAX_AUDIO || !/^sounds\/[^\\\0]+\.vsnd_c$/i.test(edit.entry) || edit.entry.split('/').includes('..')) {
            throw new Error('Unknown sound.');
        }
        sound = await buildSound(dir, mod, edit, staged);
        expected.set(edit.entry, []);
    } else {
        const overrides = await hasOtherAnimationOverrides(mods.filter(item => item.enabled).map(item => item.path), mod.path);
        const findings = await buildCompatibilityRepair(base, mod.path, staged, overrides);
        for (const item of findings) {
            if (item.status === 'repairable') {
                const fixes = expected.get(item.entry) ?? [];
                fixes.push({ kind: item.kind, changes: item.changes });
                expected.set(item.entry, fixes);
            }
        }
    }
    if (!expected.size) return null;
    const built = parseVpkEntryIndex(staged);
    if (!built || built.length !== original.length || new Set(original.map(item => item.path.toLowerCase())).size !== original.length) {
        throw new Error('Invalid repair output.');
    }
    const diff = diffVpkEntryIndexes(original, built);
    if (diff.length !== expected.size || diff.some(item => !expected.has(item.path) || !item.before || !item.after)) {
        throw new Error('Unexpected files changed.');
    }
    const winners = await providers(mounted, diff.map(item => item.path));
    const preview: RepairPreview = {
        id: randomUUID(), fromMcp, name: [mod.name, mod.variantLabel].filter(Boolean).join(' · '), location: mod.metaKey,
        changes: diff.map(item => {
            const winner = winners.get(item.path.toLowerCase());
            return { entry: item.path, fixes: expected.get(item.path)!, winner: winner?.id === mod.id ? undefined : winner?.metaKey ?? '' };
        }),
        sound,
    };
    const resultHash = await fileHash(staged);
    await validate(mod.path);
    if (sourceHash !== await fileHash(mod.path)) throw new Error('Mod changed.');
    return {
        preview,
        apply: () => repairModCompatibility(game, modId, {
            sourceHash, resultHash, validate, sound: edit && { staged, entry: edit.entry },
        }),
    };
}

let pending: { dir: string; review: NonNullable<Awaited<ReturnType<typeof buildReview>>>; timer: NodeJS.Timeout } | undefined;
let busy = false;
let generation = 0;
let notify = () => {};
const history = new Map<string, RepairStatus>();
export function onReviewChanged(listener: () => void) { notify = listener; }
export function currentReview() { return pending?.review.preview ?? null; }
export function reviewStatus(id: string) { return history.get(id) ?? 'unknown'; }
function cleanup(dir: string) { return fs.rm(dir, { force: true, recursive: true }).catch(() => {}); }

export async function stageReview(game: string, modId: string, edit?: SoundEdit) {
    const fromMcp = !edit || !('mp3' in edit);
    if (pending || busy) return { status: 'busy' as const };
    const epoch = generation;
    busy = true;
    let dir: string | undefined;
    try {
        dir = await fs.mkdtemp(join(tmpdir(), 'grimoire-review-'));
        const review = await buildReview(dir, game, modId, fromMcp, edit);
        if (!review) return { status: 'unchanged' as const };
        if (fromMcp && epoch !== generation) throw new Error('Disconnected.');
        const id = review.preview.id;
        pending = { dir, review, timer: setTimeout(() => discardReview(), TEN_MINUTES) };
        if (fromMcp) {
            if (history.size >= 32) history.delete(history.keys().next().value!);
            history.set(id, 'pending');
        }
        notify();
        return { status: 'pending' as const, id, changes: review.preview.changes };
    } finally {
        if (dir && !pending) await cleanup(dir);
        busy = false;
    }
}

function discardReview() {
    if (!pending) return;
    const { dir, review, timer } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (review.preview.fromMcp) history.set(review.preview.id, 'expired');
    void cleanup(dir);
    notify();
}

export function disconnectReviews() {
    generation++;
    if (pending?.review.preview.fromMcp) discardReview();
}

export async function decideReview(id: string, approve: boolean) {
    if (!pending || pending.review.preview.id !== id || typeof approve !== 'boolean') return { status: 'expired' as const };
    const { review, dir, timer } = pending;
    pending = undefined;
    clearTimeout(timer);
    busy = true;
    const update = (status: RepairStatus) => { if (review.preview.fromMcp) history.set(id, status); };
    try {
        if (!approve) {
            update('declined');
            return { status: 'declined' as const };
        }
        update('applying');
        const result = await review.apply();
        if (result.kind !== 'repaired') throw new Error('No repair applied.');
        update('applied');
        return { status: 'applied' as const, backupPath: result.backupPath };
    } catch {
        update('failed');
        return { status: 'failed' as const };
    } finally {
        await cleanup(dir);
        busy = false;
        notify();
    }
}
