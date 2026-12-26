import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopForge } from './forgeMcp';
import { inspectGlb } from './skinTemplate';
import { proportions } from './forgeCompatibility';
import { starterRig } from './forgeStarter';
import { validateFitOutput } from './forgeReferenceFit';

const state = vi.hoisted(() => ({ root: '', save: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => state.root, getAppPath: () => process.cwd() } }));
vi.mock('./dialogs', () => ({ showSaveDialog: state.save }));
vi.mock('./modMerger', () => ({}));
vi.mock('./modelAttachments', () => ({}));

beforeEach(async () => { state.root = await fs.mkdtemp(join(tmpdir(), 'forge-reference-test-')); });
afterEach(async () => { await fs.rm(state.root, { recursive: true, force: true }); });
const run = (args: unknown) => desktopForge('test', 71, args);
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFAgH+AvKY3QAAAABJRU5ErkJggg==';

it('creates a reusable neutral rig without a donor, then opens the existing copy', async () => {
    const first = await run({ action: 'starterRig' });
    expect(first.file).toMatch(/^Mannequin-[a-f0-9]{12}\.glb$/);
    const second = await run({ action: 'starterRig' });
    expect(second.files).toEqual([first.file]);
    const bytes = Buffer.from((await run({ action: 'preview', file: first.file })).bytes!);
    expect(inspectGlb(bytes).skins?.[0].joints).toHaveLength(19);
    expect(proportions(bytes).filter(v => Number.isFinite(v) && v > 0)).toHaveLength(7);
    expect(bytes.equals(starterRig())).toBe(true);
    await fs.writeFile(join(state.root, 'Model Forge', first.file!), 'external change');
    await expect(run({ action: 'starterRig' })).rejects.toThrow();
    expect(await fs.readFile(join(state.root, 'Model Forge', first.file!), 'utf8')).toBe('external change');
});

it('bakes a sibling, preserves its source and only exports to a fresh picker path', async () => {
    const { file } = await run({ action: 'starterRig' });
    const text = JSON.stringify([0, 1].map(time => ({
        format: 'skowt.cc pose', version: 1, character: 'Test', move: { name: 'Shift', time },
        joints: { hips: [0, 0, 0, 1] }, hips: [time * .09, 0, 0],
    })));
    const saved = await run({ action: 'bakeMotion', file, text });
    expect(saved.baked).toMatch(/^Motion-[a-f0-9]{12}\.glb$/);
    expect(saved.families?.[saved.file!]).toBe(file);
    const bytes = Buffer.from((await run({ action: 'preview', file: saved.file })).bytes!);
    expect(inspectGlb(bytes).animations?.[0].name).toBe('Shift');
    const path = join(state.root, 'result.glb');
    const args = { action: 'exportModel', file: saved.file };
    await expect(run({ ...args, path })).rejects.toThrow();
    state.save.mockResolvedValueOnce({ canceled: true }).mockResolvedValue({ filePath: path });
    expect(await run(args)).toEqual({ canceled: true });
    expect(await run(args)).toEqual({ exported: saved.file });
    await expect(run({ action: 'exportModel', file })).rejects.toThrow('EEXIST');
    expect((await fs.readFile(path)).equals(bytes)).toBe(true);
    expect((await fs.readFile(join(state.root, 'Model Forge', file!))).equals(starterRig())).toBe(true);
});

it('rejects renderer paths, non-PNGs and duplicate views before spawning Blender', async () => {
    const { file } = await run({ action: 'starterRig' });
    const args = { action: 'referenceFit', file, front: png, side: png };
    await expect(run({ ...args, path: 'private.png' })).rejects.toThrow();
    await expect(run({ ...args, file: '../body.glb' })).rejects.toThrow();
    await expect(run({ ...args, front: 'x'.repeat(120) })).rejects.toThrow();
    await expect(run(args)).rejects.toThrow('fitViews');
    expect(await run({ action: 'cancelReferenceFit' })).toEqual({ canceled: false });
});

it('rejects unchanged models and changes to original binary payloads', () => {
    const data = starterRig();
    expect(() => validateFitOutput(data, data)).toThrow();
    const replaced = Buffer.from(data);
    replaced[replaced.length - 1] ^= 1;
    expect(() => validateFitOutput(data, replaced)).toThrow();
});
