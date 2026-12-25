import { expect, it, vi } from 'vitest';
import { autoFit, improvesFit } from './forgeAutoFit';
import type { BackgroundForge } from './skinDoctor';
import type { PoseResult } from '../../../src/types/skinDoctor';

function sample(edges: number, grip = 1): PoseResult {
    return { state: 'exported', clips: 1, review: {
        independent: { bones: 96, meshes: 8, vertices: 80789 },
        rows: [{ clip: 'run', frame: 1, flags: [], peaks: { stretchedEdges: edges, gripCm: grip }, stretchedRegions: [] }],
    } };
}

it('requires matching clip coverage, independent checks and preserved grip', () => {
    expect(improvesFit(sample(5), sample(2))).toBe(true);
    expect(improvesFit(sample(5), sample(1, 2))).toBe(false);
    expect(improvesFit(sample(5), sample(5))).toBe(false);
    const other = sample(1);
    other.review!.independent = 'unavailable';
    expect(improvesFit(sample(5), other)).toBe(false);
    expect(() => improvesFit(sample(5), { state: 'exported' })).toThrow('incomplete');
});

it('stages only the winning artifact and keeps its own apply callback', async () => {
    const capture = vi.fn(async () => 'winner_dir.vpk');
    const io = { current: () => true, save: vi.fn(), capture };
    const apply = vi.fn();
    const run = async (trial: BackgroundForge) => {
        await trial.capture({} as Parameters<BackgroundForge['capture']>[0], Buffer.from([trial.passes!]),
            trial.passes === 3 ? apply : vi.fn());
        return sample(trial.passes === 3 ? 1 : 4);
    };
    const result = await autoFit(io, run);
    expect(result.autoFit?.selected).toBe(3);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith({}, Buffer.from([3]), apply);
    await expect(autoFit({ ...io, current: () => false }, run)).rejects.toThrow('changed');
    expect(capture).toHaveBeenCalledTimes(1);
});
