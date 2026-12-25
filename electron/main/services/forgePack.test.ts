import { it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import { characterPack, digestPackFile, materialPack, tintGlb } from './forgePack';
import { defaultMotion, stepSpring } from '../../../src/lib/forgePhysics';
import { inspectGlb } from './skinTemplate';

vi.mock('electron', () => ({ app: { getPath: () => process.cwd(), getAppPath: () => process.cwd() } }));
it('settles after an impulse and keeps repeated wind bounded', () => {
    const s = { x:0, v:0 };
    for (let i=0;i<600;i++) stepSpring(s,30,1/60,defaultMotion);
    expect(s.x).toBeGreaterThan(0);
    expect(s.x).toBeLessThanOrEqual(0.45);
    for (let i=0;i<300;i++) stepSpring(s,0,1/60,defaultMotion);
    expect(Math.abs(s.x)).toBeLessThan(0.001);
});
it.skipIf(!process.env.FORGE_ZIP)('round trips the Cool Mita local reference pack and its materials',async () => {
    const game = join(process.env.FORGE_GAME!,'game/citadel');
    const input = await readFile(process.env.FORGE_GLB!);
    const portrait = await readFile(process.env.FORGE_PNG!);
    const comparison = await readFile(process.env.FORGE_COMPARISON!);
    const model = await readFile(join(game,'grimoire/pak06_dir.vpk'));
    expect(digestPackFile(model)).toBe('5c9da87001277b19f674abeb140718c3c32a6520b117193ac6655e13bac9d358');
    const materials = await materialPack(join(game,'addons/pak14_dir.vpk'));
    expect(materials?.length).toBeGreaterThan(0);
    const rows = JSON.parse(await readFile(process.env.FORGE_ROWS!,'utf8'));
    const packed = characterPack({ hero: 'Holliday', model, input, portrait, comparison, materials,
        report:{ state:'installed',physics:{hair:4,moved:3043,lod:4409},review:{independent:'unavailable',rows} },
        motion:defaultMotion,donor:'Cool Mita',part:'both' });
    const zip = new AdmZip(packed);
    const manifest = JSON.parse(zip.readAsText('character.json'));
    expect(manifest.clips.length).toBe(3);
    for (const [path,hash] of Object.entries(manifest.files)) expect(digestPackFile(zip.readFile(path)!)).toBe(hash);
    const warm = zip.readFile('variants/warm.glb')!;
    expect(inspectGlb(warm).skins).toEqual(inspectGlb(input).skins);
    expect(inspectGlb(warm).materials).not.toEqual(inspectGlb(input).materials);
    expect(() => tintGlb(input,999,'#99dfff')).toThrow('material');
    await writeFile(process.env.FORGE_ZIP!,packed,{flag:'wx'});
},90000);
