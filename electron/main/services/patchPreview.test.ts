import { test, expect } from 'vitest';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { snapshot } from './patchSnapshots';
import { previewTables, references } from './patchPreview';
import { writeNativeVpk } from './nativeVpk';
import { readVpkEntryBytes } from './vpk';

test('an observed build survives upgrade, retry and rollback',async()=>{
    const folder=await mkdtemp(join(tmpdir(),'patch-stock-'));
    const game=join(folder,'game','citadel');
    const key='scripts/abilities.vdata_c';
    try {
        await mkdir(game,{recursive:true});
        async function install(build:number){
            await writeFile(join(game,'steam.inf'),'ClientVersion='+build);
            await writeFile(join(game,'pak01_dir.vpk'),writeNativeVpk(new Map([[key,Buffer.from(String(build))]])));
            return snapshot(folder,folder);
        }
        const first=await install(10);
        const bytes=await readFile(first.path);
        expect((await install(11)).prior).toBe(first.path);
        expect((await install(11)).info.previous).toBe('10');
        expect(readVpkEntryBytes(first.path,key)?.toString()).toBe('10');
        expect((await install(10)).prior).toBeUndefined();
        expect(await readFile(first.path)).toEqual(bytes);
    } finally { await rm(folder,{recursive:true,force:true}); }
});
test('separates stock changes, intended sound edits and simultaneous changes',()=>{
    const diff=previewTables('hero.vsndevts_c',{a:2,b:1,c:3},[{a:1,b:'sounds/song.vsnd',c:4}],{a:1,b:1,c:1});
    expect(diff).toEqual({restore:['a'],keep:['b'],conflicts:['c'],refs:['sounds/song.vsnd_c']});
    expect(previewTables('hero.vsndevts_c',{a:1},[{a:2},{a:3}],{a:1}).conflicts).toEqual(['a']);
    expect(references(['s2r://particles/foo.vpcf','particles/foo.vpcf_c'])).toEqual(['particles/foo.vpcf_c']);
});
test('only classify pure effect additions, never extra changes or signed zero',()=>{
    const native={melee:{rate:1},zero:-0};
    const melee={rate:1,m_MeleeImpactParticle:'particles/abilities/melee/melee_impact_heavy.vpcf'};
    const diff=previewTables('abilities.vdata_c',native,[{melee,zero:0}]);
    expect(diff.keep).toEqual(['melee']);
    expect(diff.conflicts).toEqual([]);
    expect(previewTables('abilities.vdata_c',native,[{melee:{...melee,rate:2},zero:0}]).conflicts).toEqual(['melee']);
});
