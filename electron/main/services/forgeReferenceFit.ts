import { inspectGlb } from './skinTemplate';
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify, isDeepStrictEqual } from 'node:util';
import { z } from 'zod/v4';
import { forgeFile, referencePng } from './forgeSources';

const png = z.string().min(44).max(4 * Math.ceil(512 * 1024 / 3));
export const referenceFit = z.strictObject({
    action: z.literal('referenceFit'), file: forgeFile, front: png, side: png, check: png.optional(),
});
const unit = z.number().min(0).max(1);
const scores = z.object({ front: unit, side: unit, check: unit.nullish(), mean: unit });
const report = z.object({
    attachments: z.object({
        parts: z.int().positive(), samples: z.int().positive().max(2048),
        before: z.number().nonnegative(), after: z.number().nonnegative(), maxChange: z.number().nonnegative(),
    }).optional(),
    images: z.object({ front: z.tuple([png, png]), side: z.tuple([png, png]), check: z.tuple([png, png]).optional() }),
    improved: z.boolean(), before: scores, after: scores,
    iterations: z.int().min(0), vertices: z.int().positive(), triangles: z.int().positive(),
});

let active: { sender: number; controller: AbortController } | undefined;
export function cancelReferenceFit(sender: number) {
    if (active?.sender !== sender) return false;
    active.controller.abort();
    return true;
}

// The worker appends changed attributes. Existing accessors, bind matrices,
// texture bytes, weights, animation channels and morphs must survive exactly.
export function validateFitOutput(input: Buffer, output: Buffer) {
    const original = inspectGlb(input);
    const fitted = inspectGlb(output);
    const inputBin = input.subarray(28 + input.readUInt32LE(12));
    const outputBin = output.subarray(28 + output.readUInt32LE(12));
    if (!inputBin.length || outputBin.length <= inputBin.length || !outputBin.subarray(0, inputBin.length).equals(inputBin)) {
        throw new Error('fitFailed');
    }
    const streams = z.array(z.unknown()).parse(fitted.accessors);
    const views = z.array(z.unknown()).parse(fitted.bufferViews);
    const appended = z.object({ bufferView: z.int(), type: z.enum(['VEC3', 'VEC4']),
        componentType: z.literal(5126), count: z.int().positive() });
    const packed = z.object({ buffer: z.literal(0), byteOffset: z.int(), byteLength: z.int().positive() });
    for (const field of ['accessors', 'bufferViews'] as const) {
        const base = original[field], next = fitted[field];
        if (!Array.isArray(base) || !Array.isArray(next) || next.length <= base.length) throw new Error('fitFailed');
        fitted[field] = next.slice(0, base.length);
    }
    const meshes = z.array(z.object({ primitives: z.array(z.object({
        attributes: z.record(z.string(), z.int().nonnegative()),
    }).passthrough()) }).passthrough());
    const source = meshes.parse(original.meshes), result = meshes.parse(fitted.meshes);
    let moved = false;
    result.forEach((mesh, i) => mesh.primitives.forEach(({ attributes }, j) => {
        const old = source[i]?.primitives[j]?.attributes;
        if (!old) throw new Error('fitFailed');
        for (const key of ['POSITION', 'NORMAL', 'TANGENT']) {
            if (attributes[key] === old[key]) continue;
            if (attributes[key] == null || old[key] == null || attributes[key] < (original.accessors as unknown[]).length) {
                throw new Error('fitFailed');
            }
            const next = appended.parse(streams[attributes[key]]);
            const size = key === 'TANGENT' ? 4 : 3;
            const oldStream = z.object({ count: z.int() }).parse((original.accessors as unknown[])[old[key]]);
            const layout = packed.parse(views[next.bufferView]);
            if (next.bufferView < (original.bufferViews as unknown[]).length || next.count !== oldStream.count
                || next.type !== 'VEC' + size || layout.byteLength !== size * 4 * next.count
                || layout.byteOffset < inputBin.length || layout.byteOffset + layout.byteLength > outputBin.length) {
                throw new Error('fitFailed');
            }
            if (key === 'POSITION') moved = true;
            attributes[key] = old[key];
        }
    }));
    fitted.meshes = result;
    original.meshes = source;
    const buffers = z.tuple([z.object({ byteLength: z.int() }).passthrough()]);
    const binary = buffers.parse(fitted.buffers);
    if (binary[0].byteLength !== outputBin.length) throw new Error('fitFailed');
    binary[0].byteLength = buffers.parse(original.buffers)[0].byteLength;
    fitted.buffers = binary;
    if (!moved || !isDeepStrictEqual(original, fitted)) throw new Error('fitFailed');
}

export async function fitReference(sender: number, input: Buffer, args: z.infer<typeof referenceFit>) {
    if (active) throw new Error('fitBusy');
    const controller = new AbortController();
    const { signal } = controller;
    active = { sender, controller };
    let cwd: string | undefined;
    try {
        const { blenderPath } = await import('./skinTemplate');
        inspectGlb(input);
        const images = [referencePng(args.front), referencePng(args.side)];
        if (args.check) images.push(referencePng(args.check));
        if (images.some((image, i) => images.slice(0, i).some(other => image.equals(other)))) throw new Error('fitViews');
        const blender = await blenderPath().catch(() => { throw new Error('fitBlender'); });
        const script = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
            'forge', 'forge-reference-fit.py');
        cwd = await fs.mkdtemp(join(tmpdir(), 'forge-reference-'));
        await fs.writeFile(join(cwd, 'input.glb'), input);
        for (const [i, image] of images.entries()) {
            await fs.writeFile(join(cwd, ['front.png', 'side.png', 'check.png'][i]), image);
        }
        signal.throwIfAborted();
        try {
            await promisify(execFile)(blender, ['-b', '--factory-startup', '--disable-autoexec', '-t', '2',
                '--python-exit-code', '1', '--python', script], {
                cwd, signal, timeout: 180000, maxBuffer: 2_000_000, windowsHide: true,
                env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
            });
        } catch (error) {
            const failure = error as { stdout?: string; code?: string; killed?: boolean };
            if (failure.code === 'ENOENT') throw new Error('fitBlender', { cause: error });
            if (failure.killed) throw new Error('fitTimeout', { cause: error });
            const code = /FORGE_FIT_ERROR=(mask|model|limit|unsupported|output)\b/.exec(failure.stdout ?? '')?.[1];
            throw new Error(code === 'mask' ? 'fitViews' : code === 'limit' ? 'fitLimit'
                : code === 'model' || code === 'unsupported' ? 'fitModel' : 'fitFailed', { cause: error });
        }
        const result = report.parse(JSON.parse(await fs.readFile(join(cwd, 'report.json'), 'utf8')));
        for (const row of [result.before, result.after]) {
            if ((row.check != null) !== !!args.check || Math.abs((row.front + row.side) / 2 - row.mean) > .0001) {
                throw new Error('fitFailed');
            }
        }
        signal.throwIfAborted();
        if (!result.improved) return { result };
        if (result.after.mean < result.before.mean + .005 || result.after.front < result.before.front
            || result.after.side < result.before.side || (result.after.check ?? 0) < (result.before.check ?? 0)) {
            throw new Error('fitFailed');
        }
        const path = join(cwd, 'fit.glb');
        const info = await fs.lstat(path);
        if (!info.isFile() || info.size > 128 * 1024 * 1024) throw new Error('fitLimit');
        const output = await fs.readFile(path);
        validateFitOutput(input, output);
        signal.throwIfAborted();
        return { result, output };
    } catch (error) {
        if (signal.aborted) return { canceled: true as const };
        throw error;
    } finally {
        try {
            if (cwd) await fs.rm(cwd, { recursive: true, force: true, maxRetries: 4 });
        } finally { active = undefined; }
    }
}
