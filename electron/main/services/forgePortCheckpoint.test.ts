import { expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { portKey, resumePort } from './forgePortCheckpoint';

it('reuses only a completed, validated conversion across restarts', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'forge-checkpoint-'));
    try {
        const key = (input = 'rig', edits = 'belt', worker = 'script', tool = 'blender') =>
            portKey(Buffer.from(input), edits, Buffer.from(worker), tool);
        const convert = vi.fn(async () => ({ bytes: Buffer.from('model'), report: { joints: 5 } }));
        const validate = vi.fn((value: { bytes: Buffer; report: unknown }) => {
            expect(value.report).toEqual({ joints: 5 });
            return value.bytes.toString();
        });
        const run = (id: string) => resumePort(root, id, () => true, convert, validate);
        expect(await run(key())).toBe('model');
        const path = join(root, 'forge-last-port.bin');
        const original = await fs.readFile(path);
        expect(await run(key())).toBe('model');
        expect(await fs.readFile(path)).toEqual(original);
        expect(convert).toHaveBeenCalledTimes(1);
        expect(validate).toHaveBeenCalledTimes(2);
        const damaged = Buffer.from(original);
        damaged[damaged.length - 1] ^= 1;
        await fs.writeFile(path, damaged);
        expect(await run(key())).toBe('model');
        expect(convert).toHaveBeenCalledTimes(2);
        for (const changed of [key('other'), key('rig', 'halo'), key('rig', 'belt', 'new'), key('rig', 'belt', 'script', 'new')]) {
            expect(changed).not.toBe(key());
            await run(changed);
        }
        expect(convert).toHaveBeenCalledTimes(6);
        const saved = await fs.readFile(path);
        let active = true;
        await expect(resumePort(root, key(), () => active, async () => {
            active = false;
            return convert();
        }, validate)).rejects.toThrow('changed');
        await expect(resumePort(root, key(), () => true, convert, () => { throw new Error('bad rig'); })).rejects.toThrow('bad rig');
        expect(await fs.readFile(path)).toEqual(saved);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
