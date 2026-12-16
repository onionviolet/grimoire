import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentReview, decideReview, disconnectReviews, reviewStatus, stageReview } from './repairReview';

const state = vi.hoisted(() => ({
    game: '', file: '', staged: '', enabled: true, unrelated: false, apply: vi.fn(), slot: 5,
}));
const entry = 'resource/localization/test_english.txt';
vi.mock('./mods', () => ({
    hasPendingMetadataRecovery: () => false,
    scanModsReadOnly: async () => [{
        id: 'test', enabled: true, name: 'Example', fileName: 'mod.vpk', path: state.file,
        metaKey: 'mod.vpk', mountOrder: 0, priority: state.slot,
    }],
}));
vi.mock('./settings', () => ({
    getActiveDeadlockPath: () => state.game, loadSettings: () => ({ experimentalMcp: state.enabled }),
}));
vi.mock('./deadlock', () => ({ getCitadelPath: () => state.game, isReservedPriorityVpkPath: () => false }));
vi.mock('./modMerger', () => ({ runVpkmerge: vi.fn() }));
vi.mock('./vpk', () => ({
    findChunkSiblingNames: () => [],
    parseVpkDirectoriesAsync: async () => new Map([[state.file, [entry]]]),
    parseVpkEntryIndex: (path: string) => [
        { path: entry, crc: path === state.file ? 1 : 2, size: 10, archiveIndex: 0x7fff },
        { path: 'keep.bin', crc: state.unrelated && path !== state.file ? 1 : 0, size: 5, archiveIndex: 0x7fff },
    ],
}));
vi.mock('./compatibilityHeal', () => ({
    fileHash: (file: string) => fs.readFile(file, 'utf8'),
    hasOtherAnimationOverrides: async () => false,
    buildCompatibilityRepair: async (_base: string, _file: string, staged: string) => {
        state.staged = staged;
        await fs.writeFile(staged, 'proposed');
        return [{ status: 'repairable', entry, kind: 'localization', changes: 1 }];
    },
    repairModCompatibility: state.apply,
}));

beforeEach(async () => {
    state.game = await fs.mkdtemp(join(tmpdir(), 'repair-review-test-'));
    state.file = join(state.game, 'mod.vpk');
    state.enabled = true;
    state.unrelated = false;
    state.slot = 5;
    await fs.writeFile(join(state.game, 'pak01_dir.vpk'), 'game');
    await fs.writeFile(state.file, 'original');
    state.apply.mockReset().mockImplementation(async (_game, _id, approved) => {
        await approved.validate(state.file);
        return { kind: 'repaired', backupPath: 'backup.vpk' };
    });
});
afterEach(async () => {
    disconnectReviews();
    vi.useRealTimers();
    await fs.rm(state.game, { recursive: true, force: true });
});

async function prepare() {
    const result = await stageReview(state.game, 'test');
    if (result.status !== 'pending') throw new Error('Expected a preview');
    return result.id;
}

it('does not replace a pending proposal, approve a different id or replay a decision', async () => {
    const id = await prepare();
    expect(currentReview()?.changes[0]).toMatchObject({ entry, fixes: [{ kind: 'localization', changes: 1 }] });
    expect(await stageReview(state.game, 'test')).toEqual({ status: 'busy' });
    expect(await decideReview('wrong', true)).toEqual({ status: 'expired' });
    expect(state.apply).not.toHaveBeenCalled();
    expect(await decideReview(id, true)).toMatchObject({ status: 'applied' });
    expect(await decideReview(id, true)).toEqual({ status: 'expired' });
    expect(state.apply).toHaveBeenCalledExactlyOnceWith(state.game, 'test', expect.objectContaining({
        sourceHash: 'original', resultHash: 'proposed',
    }));
    await expect(fs.stat(state.staged)).rejects.toThrow();
});

it('refuses an unrelated changed entry, even when its size is unchanged', async () => {
    state.unrelated = true;
    await expect(prepare()).rejects.toThrow('Unexpected files');
    expect(currentReview()).toBeNull();
    await expect(fs.stat(state.staged)).rejects.toThrow();
});

it('expires on opt-out or timeout and discards without applying', async () => {
    const declined = await prepare();
    await decideReview(declined, false);
    expect(reviewStatus(declined)).toBe('declined');
    const disconnected = await prepare();
    disconnectReviews();
    expect(reviewStatus(disconnected)).toBe('expired');
    vi.useFakeTimers();
    const stale = await prepare();
    vi.advanceTimersByTime(600_001);
    expect(reviewStatus(stale)).toBe('expired');
    expect(currentReview()).toBeNull();
    expect(state.apply).not.toHaveBeenCalled();
});

it('fails the final check if the selected load order changes or MCP is disabled', async () => {
    const moved = await prepare();
    state.slot++;
    expect(await decideReview(moved, true)).toEqual({ status: 'failed' });
    const disabled = await prepare();
    state.enabled = false;
    expect(await decideReview(disabled, true)).toEqual({ status: 'failed' });
});
