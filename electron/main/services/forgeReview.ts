import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import { z } from 'zod/v4';
import { tmpdir } from 'node:os';
import { runVpkmergeStdout, runVpkmerge } from './modMerger';
import { blenderPath, inspectGlb } from './skinTemplate';
import type { PoseResult } from '../../../src/types/skinDoctor';

// Compare original multi-mesh skins without forcing the replacement fitter's body/gun layout.
export async function reviewOriginal({base, vpk, entry}: {base:string; vpk:string; entry:string}, current: () => boolean) {
    const moving = async (path: string) => z.array(z.object({name:z.string(), frameCount:z.number()}))
        .parse(JSON.parse(await runVpkmergeStdout(['model','clips','--vpk',path,'--entry',entry,'--json'])))
        .filter(c => c.frameCount > 1).map(c => c.name);
    const [stock, donor] = await Promise.all([moving(base), moving(vpk)]);
    const names = stock.filter(n => donor.includes(n)).slice(0,24);
    const result: NonNullable<PoseResult['review']> = { independent:'unavailable', rows:[], images:[],
        skipped: stock.filter(n => !names.includes(n)) };
    if (!names.length) throw new Error('clips');
    for (let i=0; i<names.length; i+=3) {
        if (!current()) throw new Error('changed');
        const dir = await fs.mkdtemp(join(tmpdir(),'forge-direct-'));
        try {
            await runVpkmerge(['model','export','--vpk',base,'--entry',entry,'--max-texture','128',
                ...names.slice(i,i+3).flatMap(n=>['--clip',n]),'--out',join(dir,'rig.glb')]);
            const page = await reviewModel(dir,base,entry,vpk,current,false,true);
            if (!page.rows || !page.image) throw new Error('review');
            result.rows!.push(...page.rows);
            result.images!.push(page.image);
            result.independent = page.independent;
        } finally { await fs.rm(dir,{recursive:true,force:true}); }
    }
    return result;
}

const execute = promisify(execFile);
const counts = z.object({ meshes: z.int().positive(), bones: z.int().positive(), vertices: z.int().positive() });
const clips = z.array(z.object({
    clip: z.string().max(256), frame: z.number(), flags: z.array(z.string()),
    peaks: z.record(z.string(), z.number()), stretchedRegions: z.array(z.string()),
})).min(1).max(3);

export async function reviewModel(dir: string, base: string, entry: string, vpk: string,
    current?: () => boolean, nativeRig = false, direct = false): Promise<NonNullable<PoseResult['review']>> {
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
            '--python',join(tools,'skin-doctor-review.py'),'--',...(direct ? ['direct'] : []),...(nativeRig ? ['native'] : []),dir], options);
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
