import { Matrix4, Vector3, Quaternion } from 'three';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectGlb } from './skinTemplate';
import type { ForgeScore } from '../../../src/types/skinDoctor';

const aliases: Record<string,string> = {
    hips: 'pelvis', lefthand: 'handl', righthand: 'handr', leftarm: 'armupperl', rightarm: 'armupperr',
    leftupperarm: 'armupperl', rightupperarm: 'armupperr', upperarml: 'armupperl', upperarmr: 'armupperr',
    leftupleg: 'legupperl', rightupleg: 'legupperr', leftupperleg: 'legupperl', rightupperleg: 'legupperr',
    thighl: 'legupperl', thighr: 'legupperr', leftfoot: 'anklel', rightfoot: 'ankler', footl: 'anklel', footr: 'ankler',
    '頭': 'head', '下半身': 'pelvis', '左腕': 'armupperl', '右腕': 'armupperr',
    '左手首': 'handl', '右手首': 'handr', '左足首': 'anklel', '右足首': 'ankler', '左足': 'legupperl', '右足': 'legupperr',
};
const pairs = [['pelvis','head'], ['armupperl','armupperr'], ['armupperl','handl'], ['armupperr','handr'],
    ['legupperl','anklel'], ['legupperr','ankler'], ['legupperl','legupperr']] as const;

export function proportions(bytes: Buffer) {
    const { nodes, skins } = inspectGlb(bytes);
    const parent = new Map<number,number>();
    nodes.forEach((n,i) => n.children?.forEach(child => parent.set(child,i)));
    const points = new Map<string,Vector3>();
    const joints = new Set(skins?.flatMap(s => s.joints));
    for (const id of joints) {
        const key = nodes[id]?.name?.toLowerCase().replace(/[^a-z0-9一-龯]/g,'').replace(/^mixamorig/,'');
        if (!key) continue;
        const name = aliases[key] ?? key;
        if (!pairs.some(([a,b]) => name === a || name === b)) continue;
        let i: number | undefined = id;
        const world = new Matrix4();
        for (let depth = 0; i !== undefined; depth++) {
            const n = nodes[i];
            if (!n || depth > 150) throw new Error('skeleton');
            const local = new Matrix4();
            if (Array.isArray(n.matrix)) local.fromArray(n.matrix);
            else local.compose(new Vector3().fromArray((n.translation ?? [0,0,0]) as number[]),
                new Quaternion().fromArray((n.rotation ?? [0,0,0,1]) as number[]),
                new Vector3().fromArray((n.scale ?? [1,1,1]) as number[]));
            world.premultiply(local);
            i = parent.get(i);
        }
        points.set(name,new Vector3().setFromMatrixPosition(world));
    }
    const length = (a:string,b:string) => {
        const p = points.get(a), q = points.get(b);
        return p && q ? p.distanceTo(q) : 0;
    };
    const height = Math.max(length('head','anklel'),length('head','ankler'));
    if (!Number.isFinite(height) || height <= 0) throw new Error('skeleton');
    return pairs.map(([a,b]) => length(a,b) / height);
}

export function compareRig(hero: string, source: number[], rig: number[]): ForgeScore {
    const similarities = rig.map((v,i) => {
        const s = source[i];
        if (!(v > 0 && s > 0 && Number.isFinite(v+s))) return null;
        return Math.max(0, 1 - 2 * Math.abs(v-s) / Math.max(v,s));
    });
    const measured = similarities.filter(x => x !== null);
    if (measured.length < 3) throw new Error('skeleton');
    const score = Math.round(100 * measured.reduce((sum,x) => sum+x,0) / pairs.length);
    return { hero, score, measured: measured.length, weakest: similarities.indexOf(Math.min(...measured)) };
}

export async function rankRigs(game: string, data: Buffer, heroes: string[]) {
    const src = proportions(data);
    const { withHeroSkinSource } = await import('./heroPoseModels');
    const { runVpkmerge } = await import('./modMerger');
    const dir = await fs.mkdtemp(join(tmpdir(),'forge-rank-'));
    const scores: ForgeScore[] = [], skipped: string[] = [];
    try {
        for (const hero of new Set(heroes)) {
            try {
                await withHeroSkinSource(game,hero,[],async ({ base, entry }) => {
                    const file = join(dir,String(scores.length+skipped.length)+'.glb');
                    await runVpkmerge(['model','export','--vpk',base,'--entry',entry,'--no-anim','--max-texture','64','--out',file]);
                    scores.push(compareRig(hero,src,proportions(await fs.readFile(file))));
                });
            } catch { skipped.push(hero); }
        }
        return { scores: scores.sort((a,b) => b.score-a.score), skipped };
    } finally { await fs.rm(dir,{ recursive:true, force:true }); }
}
