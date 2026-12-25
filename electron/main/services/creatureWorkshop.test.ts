import { it,expect,vi } from 'vitest';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { workshop,slotFor } from './creatureWorkshop';
import { accessoryContacts,secondaryMotion,defaultMotion } from '../../../src/lib/forgePhysics';
import { Group,Bone,Mesh,BoxGeometry,SphereGeometry } from 'three';
import { planFoundryShuffle,foundryShuffleKey } from '../../../src/lib/foundryChanges';
import type { Mod } from '../../../src/types/mod';
const saves=vi.hoisted(()=>vi.fn());
vi.mock('./importDisabledVpk',()=>({importDisabledVpk:async (_game:string,file:string)=>file}));
vi.mock('./metadata',async importOriginal=>({...await importOriginal<typeof import('./metadata')>(),setModMetadataWithHash:saves}));
vi.mock('./launch',()=>({isDeadlockRunning:async()=>false}));
vi.mock('./modChangeObservation',()=>({notifyModChanges:()=>{}}));
vi.mock('./settings',async importOriginal=>({...await importOriginal<typeof import('./settings')>(),getActiveDeadlockPath:()=>process.env.FORGE_GAME}));

vi.mock('electron',()=>({app:{getPath:()=>join(process.cwd(),'.local/tmp/creatures'),getAppPath:()=>process.cwd()}}));
vi.mock('./mods',()=>({runExclusiveModMutation:(cb:()=>Promise<void>)=>cb(),scanModsReadOnly:async()=>[17,8].map(n=>({id:String(n),name:'skin'+n,enabled:n===17,
    path:join(process.env.FORGE_GAME!,'game/citadel/addons/pak'+n+'_dir.vpk'),metaKey:'addons/'+n}))}));
vi.mock('./dialogs',()=>({showSaveDialog:async()=>({filePath:process.env.FORGE_CREATURE_ZIP})}));

it('separates the transform effect from the pet and avoids partial hero matches',()=>{
    expect(slotFor('Calico','particles/abilities/nano/nano_catform.vpcf_c')).toBe('effects');
    expect(slotFor('Rem','sounds/remix/song.vsnd_c')).toBeUndefined();
    expect(slotFor('Pocket','models/abilities/pocket_frog_small.vmdl_c')).toBe('pet');
    expect(slotFor('Rem','models/abilities/pocket_frog_small.vmdl_c')).toBeUndefined();
    expect(slotFor('Rem','sounds/rem/../other.vsnd_c')).toBeUndefined();
});
it('detects a misplaced charm and clears its warning after moving it',()=>{
    const cube=new Mesh(new BoxGeometry()),charm=new Mesh(new SphereGeometry());
    expect(accessoryContacts(cube,charm,'orb').hits).toBeGreaterThan(0);
    charm.position.x=3;
    charm.updateMatrixWorld();
    expect(accessoryContacts(cube,charm,'orb').hits).toBe(0);
});
it('restores the original breath and ear transforms after the preview',()=>{
    const root=new Group(),ear=new Bone(),lung=new Bone();
    lung.name='rt_breath';
    ear.name='ear_0_R';
    root.add(lung,ear);
    const motion=secondaryMotion(root,defaultMotion,80);
    for(let i=0;i<60;i++){ motion.restore();motion.step(1/60); }
    expect(lung.scale.y).not.toBe(1);
    expect(ear.rotation.z).not.toBe(0);
    motion.reset();
    expect(lung.scale.y).toBe(1);
    expect(ear.rotation.z).toBeCloseTo(0);
});
it.skipIf(!process.env.FORGE_CREATURE_ZIP)('reads three native pets and exports only the selected replacement',async()=>{
    const slots={body:'',pet:'',sound:'',portrait:'',effects:''};
    const req={action:'creature',hero:'Rem',target:'pet',mode:'preview',slots,repair:false} as const;
    for(const hero of ['Calico','Pocket','Rem'] as const) {
        const catalog=(await workshop(process.env.FORGE_GAME!,{...req,hero,mode:'list'})).catalog;
        console.log(hero,catalog);
        const result=await workshop(process.env.FORGE_GAME!,{...req,hero});
        expect(result.bytes?.byteLength).toBeGreaterThan(1024);
    }
    const mixed={...req,slots:{...slots,body:'17',pet:'@stock'},mode:'export'} as const;
    expect((await workshop(process.env.FORGE_GAME!,mixed)).saved).toBe(true);
    const pair=JSON.parse(new AdmZip(process.env.FORGE_CREATURE_ZIP!).readAsText('set.json'));
    expect(pair.entries).toHaveLength(2);
    expect(pair.requires).toEqual(['skin17']);
    const game=process.env.FORGE_GAME!;
    expect((await workshop(game,{...mixed,mode:'check'})).outfit?.score).toBe(100);
    const pocket={...mixed,hero:'Pocket',slots:{...slots,body:'@stock',pet:'@stock'},gravity:'light'} as const;
    expect((await workshop(game,{...pocket,mode:'preview',target:'body'})).tuned).toBe(167);
    await expect(workshop(game,{...mixed,gravity:'light'})).rejects.toThrow();
    for (const gravity of ['light','heavy'] as const) {
        const saved=await workshop(game,{...pocket,gravity,name:gravity,mode:'library'});
        expect(saved.saved).toBe(true);
        expect(saved.tuned).toBe(167);
    }
    const mods=saves.mock.calls.map(([,meta],i)=>({...meta,id:String(i),sha256:String(i),enabled:i===0}) as Mod);
    expect(mods).toHaveLength(2);
    expect(mods[0].foundryBuild?.writeSet).toHaveLength(2);
    const plan=planFoundryShuffle({mods,included:new Set(mods.map(foundryShuffleKey))});
    expect(plan.enableIds).toEqual(['1']);
    expect(plan.disableIds).toEqual(['0']);
    const patched={...req,repair:true,slots:{...slots,pet:'17'}};
    expect((await workshop(process.env.FORGE_GAME!,patched)).weightedEars).toBe(196);
    await expect(workshop(process.env.FORGE_GAME!,{...patched,hero:'Pocket'})).rejects.toThrow();
    expect((await workshop(process.env.FORGE_GAME!,{...patched,mode:'export'})).saved).toBe(true);
    const zip=new AdmZip(process.env.FORGE_CREATURE_ZIP!);
    expect(JSON.parse(zip.readAsText('set.json')).entries).toEqual(['models/abilities/familiar/familiar_helper_npc.vmdl_c']);
    expect(zip.readFile('Rem-set_dir.vpk')!.length).toBeGreaterThan(1024);
},120000);

it.skipIf(!process.env.FORGE_REVIEW_LOCAL)('reviews all moving multi-mesh clips in original form',async()=>{
    const {reviewOriginal}=await import('./forgeReview');
    const folder=join(process.env.FORGE_GAME!,'game/citadel');
    for(const [name,slot,count] of [['unicorn',27,5],['nurse',30,18]] as const) {
        const report=await reviewOriginal({base:join(folder,'pak01_dir.vpk'),
            entry:'models/heroes_wip/'+name+'/'+name+'.vmdl_c',vpk:join(folder,'addons/pak'+slot+'_dir.vpk')},()=>true);
        expect(report.rows).toHaveLength(count);
        expect(report.images).toHaveLength(Math.ceil(count/3));
    }
},600000);
