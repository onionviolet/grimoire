import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import { inspectGlb } from './skinTemplate';
import type { PoseResult } from '../../../src/types/skinDoctor';
import type { Motion } from '../../../src/lib/forgePhysics';

export const digestPackFile = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const document = z.object({
    materials: z.array(z.object({
        name: z.string().optional(),
        pbrMetallicRoughness: z.object({
            baseColorFactor: z.array(z.number().min(0).max(1)).length(4).optional(),
        }).passthrough().optional(),
    }).passthrough()),
}).passthrough();

export function tintGlb(bytes: Buffer, index: number, color: string) {
    const glb = document.parse(inspectGlb(bytes));
    const material = glb.materials[index];
    if (!material || !/^#[a-f0-9]{6}$/i.test(color)) throw new Error('material');
    const pbr = material.pbrMetallicRoughness ??= {};
    const rgba = pbr.baseColorFactor ?? [1,1,1,1];
    pbr.baseColorFactor = rgba.map((value,i) => i === 3 ? value :
        value * (parseInt(color.slice(1+i*2,3+i*2),16) / 255) ** 2.2);
    const json = Buffer.from(JSON.stringify(glb));
    const padded = Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
    const out = Buffer.concat([bytes.subarray(0,20),padded,bytes.subarray(20+bytes.readUInt32LE(12))]);
    out.writeUInt32LE(out.length,8);
    out.writeUInt32LE(padded.length,12);
    inspectGlb(out);
    return out;
}

export async function materialPack(path: string) {
    const { parseVpkDirectoryCached, readVpkEntryBytes } = await import('./vpk');
    const { writeNativeVpk } = await import('./nativeVpk');
    const entries = parseVpkDirectoryCached(path);
    if (!entries) throw new Error('source');
    const map = new Map<string,Buffer>();
    let total = 0;
    for (const key of entries) {
        if (!/^(models|materials)\/[a-zA-Z0-9_. /-]+\.(vmat|vtex)_c$/.test(key) || key.includes('..')) continue;
        const bytes = readVpkEntryBytes(path,key);
        if (!bytes || (total += bytes.length) > 96 * 1024 * 1024 || map.size >= 1024) throw new Error('source');
        map.set(key,bytes);
    }
    return map.size ? writeNativeVpk(map) : undefined;
}

export function characterPack(options: {
    hero: string; model: Buffer; input: Buffer; portrait: Buffer; comparison: Buffer; report: PoseResult;
    motion: Motion; donor?: string; materials?: Buffer; part: string;
}) {
    const { hero, model, input, portrait, comparison, report, motion, donor, materials, part } = options;
    const zip = new AdmZip();
    const files: Record<string, string> = {};
    function add(name: string, data: Buffer) {
        zip.addFile(name,data);
        files[name] = digestPackFile(data);
    }
    add('model_dir.vpk',model);
    if (materials) add('materials_dir.vpk',materials);
    add('character.glb',input);
    add('portrait.png',portrait);
    add('comparison.png',comparison);
    const source = inspectGlb(input);
    const clothing = document.safeParse(source).data?.materials.findIndex(m => /cloth|outfit|dress|jacket|shirt/i.test(m.name ?? '')) ?? -1;
    if (clothing >= 0 && input.length < 32 * 1024 * 1024) {
        add('variants/cool.glb',tintGlb(input,clothing,'#99dfff'));
        add('variants/warm.glb',tintGlb(input,clothing,'#ffb68b'));
    }
    const weapon = source.nodes.some(n => n.name === 'gun' && n.mesh !== undefined);
    const manifest = { version: 1, hero, part, donor, weapon: part === 'both' ? 'included' : 'stock',
        availablePresets: weapon ? ['body','both','gun'] : ['body'], previewMotion: motion,
        physics: report.physics, autoFit: report.autoFit?.selected, clips: report.review?.rows,
        instructions: [
            'Use model_dir.vpk for the reviewed model. Keep the named source skin enabled for native materials unless supplied separately.',
            'Open portrait.png in the Portrait editor to choose the in-game crops.',
            'Rebuild GLB color variants through Match a character. Native wardrobe builds keep the original materials.',
            'Preview motion settings do not change engine simulation.',
        ], files };
    zip.addFile('character.json',Buffer.from(JSON.stringify(manifest,null,2)));
    return zip.toBuffer();
}
