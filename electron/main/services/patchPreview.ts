import { isDeepStrictEqual as equal } from 'node:util';
import type { RepairPreview } from '../../../src/types/patchIntel';

type Table = Record<string, unknown>;
const heavy = 'particles/abilities/melee/melee_impact_heavy.vpcf';

// Only classify the known effect if removing precisely one added leaf
// produces the current definition. Other differences need inspection.
function impactOnly(native:unknown, custom:unknown):boolean {
    let count=0;
    function matches(a:unknown,b:unknown):boolean {
        if(equal(a,b))return true;
        if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
        for(const key of Object.keys(a))if(!Object.hasOwn(b,key))return false;
        for(const [k,v] of Object.entries(b)){
            if(k==='m_MeleeImpactParticle' && !Object.hasOwn(a,k) && v===heavy){count++;continue;}
            if(!Object.hasOwn(a,k)||!matches((a as Table)[k],v))return false;
        }
        return true;
    }
    return matches(native,custom)&&count===1;
}

export function references(values:unknown[]){
    const refs=new Set<string>();
    function walk(value:unknown){
        if(typeof value==='string'){
            const path=value.replace(/^s2r:\/\//i,'').toLowerCase();
            if(/^[\w./ -]+\.(vsnd|vpcf|vtex|vxml|vcss|vjs|vmdl|vmat)(_c)?$/.test(path))
                refs.add(path.endsWith('_c')?path:path+'_c');
        }else if(value && typeof value==='object')Object.values(value).forEach(walk);
    }
    values.forEach(walk);
    return [...refs];
}

export function previewTables(key:string, stock:Table, mods:Table[], prior?:Table) {
    const keep:string[]=[], restore:string[]=[], conflicts:string[]=[], values:unknown[]=[];
    const sound=key.endsWith('.vsndevts_c');
    for(const id of new Set([stock,...mods].flatMap(Object.keys))){
        // The decoder preserves signed zero. Treat the two spellings alike for review.
        const changed=mods.filter(m=>!equal(m[id],stock[id])&&JSON.stringify(m[id])!==JSON.stringify(stock[id]));
        if(!changed.length)continue;
        const edited=changed.filter(m=>Object.hasOwn(m,id)&&(!prior||!equal(m[id],prior[id])));
        if(!edited.length){restore.push(id);continue;}
        const value=edited[0][id];
        if(!sound && id.includes('melee') && impactOnly(stock[id],value)){
            keep.push(id);values.push(heavy);continue;
        }
        if(edited.some(m=>!equal(m[id],value))||!prior||!Object.hasOwn(stock,id)||!equal(prior[id],stock[id])){
            conflicts.push(id);
        }else keep.push(id);
        values.push(...edited.map(m=>m[id]));
    }
    return {keep,restore,conflicts,refs:references(values)};
}

export function finishPreview(item:RepairPreview, refs:string[], exists:(key:string)=>boolean){
    item.dependencies=refs.length;
    item.resolved=refs.filter(exists);
    item.missing=refs.filter(k=>!exists(k));
    return item;
}
