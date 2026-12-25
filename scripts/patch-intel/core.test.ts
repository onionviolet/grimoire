import { test, expect } from 'vitest';
import { soundPlan, layoutDrift, meleePlan } from './core';
import { patchReport, compiledPath } from '../../electron/main/services/patchIntelligence';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('only the effect is replayed and a changed melee base stops export',()=>{
    const a=new Map([['melee','x'],['broker','old']]);
    const b=new Map(a).set('melee','x\nm_MeleeImpactParticle = resource_name:"particles/abilities/melee/melee_impact_heavy.vpcf"');
    const c=new Map(a).set('broker','new');
    expect(meleePlan(a,b,c)).toEqual({edits:['melee'],refreshed:['broker']});
    expect(()=>meleePlan(a,b,c.set('melee','new'))).toThrow();
    expect(()=>meleePlan(a,b.set('broker','oops'),a)).toThrow();
});
test('independent events combine in either order and collisions need a choice',()=>{
    const base={a:1,b:2},stock={...base,new:3};
    const x={base,mod:{a:4}},y={base,mod:{b:5}},z={base,mod:{a:6}};
    expect(soundPlan(stock,[x,y]).edits).toEqual([['a',0],['b',1]]);
    expect(soundPlan(stock,[y,x]).edits).toEqual([['b',0],['a',1]]);
    expect(soundPlan(stock,[x,z]).conflicts).toEqual(['a']);
    expect(soundPlan(stock,[x,z],{a:1}).edits).toEqual([['a',1]]);
    expect(soundPlan({...stock,a:7},[x]).conflicts).toEqual(['a']);
});
test('detect new children and removed bindings without flagging unchanged customizations',()=>{
    const a='<Panel id="A"><Label id="B" html="true"/></Panel>';
    const b='<Panel id="A"><Label id="B" trusted="false"/><Panel id="C"/></Panel>';
    expect(layoutDrift(a,b,a)).toEqual({missing:['A/B Label trusted="false"','A/C Panel'],stale:['A/B Label html="true"']});
    expect(layoutDrift(a,b,b)).toEqual({missing:[],stale:[]});
});
test('distinguish tracker lead, failed checks and a truncated comparison',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'intel-test-'));
    try{
        writeFileSync(join(dir,'steam.inf'),'ClientVersion=10');
        const r=await patchReport(dir,undefined,async url=>JSON.stringify(url.endsWith('HEAD')?
            {sha:'a'.repeat(40),commit:{message:'11 | update'}}:{status:'ahead',files:Array(300).fill({filename:'game/citadel/pak01_dir/scripts/abilities.vdata'})}));
        expect(r.aligned).toBe(false);
        expect(r.truncated).toBe(true);
        expect(r.files[0]).toBe('scripts/abilities.vdata_c');
        expect(compiledPath('game/citadel/pak01_dir/panorama/layout/hud.xml')).toBe('panorama/layout/hud.vxml_c');
        await expect(patchReport(dir,undefined,async()=>{throw Error('offline');})).rejects.toThrow('offline');
    }finally{rmSync(dir,{recursive:true,force:true});}
});
test('layout replay retains native children and refuses competing tag changes',async()=>{
    const {portLayout}=await import('./core');
    const base='<Panel id="root">\n</Panel>';
    const stock=base.replace('</Panel>','<Panel id="new"/>\n</Panel>');
    const mod=base.replace('>',' class="custom">');
    expect(portLayout(base,stock,mod)).toContain('<Panel id="root" class="custom">\n<Panel id="new"/>');
    expect(()=>portLayout(base,stock.replace('>',' visible="false">'),mod)).toThrow();
    expect(()=>portLayout(base,stock+stock,mod)).toThrow();
});
