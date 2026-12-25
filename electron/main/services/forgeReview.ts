import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import { z } from 'zod/v4';
import { runVpkmerge } from './modMerger';
import { blenderPath, inspectGlb } from './skinTemplate';
import type { PoseResult } from '../../../src/types/skinDoctor';

const execute = promisify(execFile);
const counts = z.object({ meshes: z.int().positive(), bones: z.int().positive(), vertices: z.int().positive() });
const clips = z.array(z.object({
    clip: z.string().max(256), frame: z.number(), flags: z.array(z.string()),
    peaks: z.record(z.string(), z.number()), stretchedRegions: z.array(z.string()),
})).min(1).max(3);

export async function reviewModel(dir: string, base: string, entry: string, vpk: string,
    current?: () => boolean, nativeRig = false): Promise<NonNullable<PoseResult['review']>> {
    const tools = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'vpkmerge');
    const options = { cwd: dir, windowsHide: true, timeout: 180000, maxBuffer: 4000000 };
    const reader = join(tools, 'forge-reader', process.platform === 'win32' ? 'ForgeReader.exe' : 'ForgeReader');
    let independent;
    try {
        const { stdout } = await execute(reader, [vpk, entry], options);
        independent = counts.parse(JSON.parse(stdout));
    } catch {
        independent = 'unavailable' as const;
    }
    let stage = 'export';
    try {
        const rig = inspectGlb(await fs.readFile(join(dir, 'rig.glb')));
        const names = rig.animations?.map(a => z.string().min(1).parse(a.name));
        if (!names?.length || names.length > 3) throw new Error('clips');
        const file = join(dir, 'packed.glb');
        await runVpkmerge(['model','export','--vpk',vpk,'--base',base,'--entry',entry,
            ...names.flatMap(name => ['--clip',name]), '--max-texture','128','--out',file]);
        const packed = inspectGlb(await fs.readFile(file));
        if (!nativeRig && !names.every(name => packed.animations?.some(a => a.name === name))) throw new Error('clips');
        stage = 'blender';
        await execute(await blenderPath(), ['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
            '--python',join(tools,'skin-doctor-review.py'),'--',...(nativeRig ? ['native'] : []),dir], options);
        const rows = clips.parse(JSON.parse(await fs.readFile(join(dir, 'review.json'), 'utf8')));
        if (rows.length !== names.length) throw new Error('coverage');
        stage = 'save';
        const folder = join(app.getPath('userData'), 'Model Forge');
        await fs.mkdir(folder, { recursive: true });
        const stat = await fs.lstat(folder);
        if (!stat.isDirectory() || stat.isSymbolicLink() || (current && !current())) throw new Error('workspace');
        const png = await fs.readFile(join(dir, 'review.png'));
        const image = createHash('sha256').update(png).digest('hex') + '.png';
        await fs.writeFile(join(folder, image), png, { flag: 'wx' }).catch(async error => {
            if (error.code !== 'EEXIST') throw error;
            const existing = join(folder, image);
            if (!(await fs.lstat(existing)).isFile() || !(await fs.readFile(existing)).equals(png)) throw error;
        });
        return { independent, image, rows };
    } catch {
        return { independent, failedAt: stage };
    }
}
