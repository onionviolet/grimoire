import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { app } from 'electron';
import { z } from 'zod/v4';


const count = z.number().int().nonnegative();
const region = z.strictObject({ material:z.string().min(1).max(120), family:z.enum(['cloth','hair','trim']) });
export const portOptions = z.strictObject({
    pieces: z.array(z.enum(['belt','pendant','earrings','halo'])).max(4).optional(),
    color: z.string().regex(/^#[a-fA-F0-9]{6}$/).optional(),
    transfer: z.boolean().optional(),
    strength: z.number().min(.02).max(.35).optional(),
    regions: z.array(region).max(24).optional(),
    heroes: z.array(z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9 ._'&-]+$/)).min(1).max(12).optional(),
});
type Options = z.infer<typeof portOptions>;
const summary = z.object({
    meshes:count, joints:count, controls:count, native:z.boolean(), changed:count, preserved:count,
    usedBefore:count, newlyBound:count,
    accessories:z.array(z.object({piece:z.string(),bone:z.string()})).max(5),
    regions:z.array(z.object({mesh:z.string(),material:z.string(),vertices:count,moving:count,changed:count})).max(512),
});
export function portSettings(opts: Options) {
    const {pieces=[],regions=[],color='#75dfff',transfer=true,strength=.22}=portOptions.parse(opts);
    if (new Set(pieces).size!==pieces.length || new Set(regions.map(r=>r.material)).size!==regions.length
        || (!transfer && regions.length)) throw new Error('arguments');
    return {pieces,regions,color,transfer,strength};
}
export function mobileNames(raw:unknown) {
    const fe=z.object({m_CtrlName:z.array(z.string()).max(16384),m_NodeInvMasses:z.array(z.number()).max(16384)}).parse(raw);
    if(fe.m_CtrlName.length!==fe.m_NodeInvMasses.length) throw new Error('source');
    return fe.m_CtrlName.filter((n,i)=>fe.m_NodeInvMasses[i]>0 && !n.startsWith('$cc'));
}
export async function preparePort(game:string, data:Buffer, opts:Options, mobile:string[]|undefined, current:()=>boolean) {
    const { blenderPath, inspectGlb } = await import('./skinTemplate');
    const { rankRigs } = await import('./forgeCompatibility');
    const settings=portSettings(opts);
    const original=inspectGlb(data);
    if(!original.skins?.length || !current()) throw new Error('source');
    const dir=await fs.mkdtemp(join(tmpdir(),'forge-port-'));
    try {
        await fs.writeFile(join(dir,'input.glb'),data);
        await fs.writeFile(join(dir,'port.json'),JSON.stringify({...settings,mobile:mobile??[],native:mobile!==undefined}));
        const worker=join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(),'resources'),'vpkmerge','skin-doctor-port.py');
        await promisify(execFile)(await blenderPath(),['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',worker],
            {cwd:dir, windowsHide:true, timeout:240000, maxBuffer:8000000});
        const file=join(dir,'port.glb');
        if(!current() || (await fs.stat(file)).size>128*1024*1024) throw new Error('changed');
        const bytes=await fs.readFile(file);
        const doc=inspectGlb(bytes);
        const report=summary.parse(JSON.parse(await fs.readFile(join(dir,'port-report.json'),'utf8')));
        if (!doc.skins?.length || !report.accessories.every(a=>doc.nodes.some(n=>n.name===a.piece && n.skin!==undefined && n.mesh!==undefined))) throw new Error('validation');
        const ranking=opts.heroes ? await rankRigs(game,bytes,opts.heroes) : undefined;
        return {bytes,report:{...report,ranking}};
    } finally {
        await fs.rm(dir,{recursive:true,force:true});
    }
}
