import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activeScan } from './launchPreflight';
import { parseVpkDirectoryCached } from './vpk';
import { runVpkmergeStdout } from './modMerger';
import { layoutDrift } from './layoutDrift';

async function layout(vpk:string, key:string){
    const dir=await mkdtemp(join(tmpdir(),'grimoire-layout-'));
    try {
        const path=key.slice(0,-2);
        await runVpkmergeStdout(['panorama','dump','--vpk',vpk,'--out-dir',dir,'--no-raw','--prefix',path],30000);
        return await readFile(join(dir,path),'utf8');
    } finally { await rm(dir,{recursive:true,force:true}); }
}

import { getModMetadata } from './metadata';
import { snapshot } from './patchSnapshots';
import { previewTables, finishPreview, references } from './patchPreview';
import type { RepairPreview } from '../../../src/types/patchIntel';

export async function inspectPatch(game:string, changed:string[], folder:string){
    const snap=await snapshot(folder,game);
    const scan=await activeScan(game);
    const unreadable:string[]=[], affected=[], previews:RepairPreview[]=[];
    const keys=new Set(changed);
    const groups=new Map<string,{name:string;path:string}[]>();
    const live=new Set(parseVpkDirectoryCached(snap.stock)??[]);
    const core=new Set(parseVpkDirectoryCached(join(game,'game','core','pak01_dir.vpk'))??[]);
    const exists=(key:string)=>live.has(key)||core.has(key)||scan.claims.winnerOf(key)!==null;
    const old=new Set(snap.prior?parseVpkDirectoryCached(snap.prior)??[]:[]);
    for(const mod of scan.providers){
        const paths=parseVpkDirectoryCached(mod.path);
        const name=getModMetadata(mod.metaKey)?.modName??mod.name;
        if(!paths){unreadable.push(name);continue;}
        for(const path of paths){
            const key=path.toLowerCase();
            const wins=scan.claims.winnerOf(key)===mod.id;
            if(keys.has(key))affected.push({key,mod:name,id:mod.id,wins});
            if(!/^(soundevents\/[\w/-]+\.vsndevts|scripts\/(abilities|heroes|generic_data)\.vdata|panorama\/layout\/[\w/-]+\.vxml)_c$/.test(key))continue;
            const rows=groups.get(key)??[];
            rows.push({name,path:mod.path});
            groups.set(key,rows);
        }
    }
    for(const [key,rows] of groups){
        const sound=key.endsWith('.vsndevts_c');
        const xml=key.endsWith('.vxml_c');
        if(sound&&rows.length===1&&!keys.has(key))continue;
        if(!live.has(key)){if(!xml)unreadable.push(key);continue;}
        const base=old.has(key)?snap.prior:undefined;
        const item:RepairPreview={key,providers:rows.map(r=>r.name),historical:!!base,dependencies:0,
            missing:[],resolved:[],keep:[],restore:[],conflicts:[],incomplete:false};
        try{
            if(xml){
                const native=await layout(snap.path,key);
                const mod=await layout(rows[0].path,key);
                const drift=layoutDrift(base?await layout(base,key):'',native,mod);
                item.conflicts=[...drift.missing,...drift.stale];
                const refs=references([...mod.matchAll(/["']([^"']+\.(?:vpcf|vxml|vcss|vjs|vtex)(?:_c)?)["']/g)].map(m=>m[1]));
                finishPreview(item,refs,exists);
                if(!item.missing.length&&!item.conflicts.length&&rows.length===1)continue;
            }else{
                const decode=async(file:string)=>JSON.parse(await runVpkmergeStdout(['soundevents',key,'--from-vpk',file]));
                const tables=[];
                for(const row of sound?rows:rows.slice(0,1))tables.push(await decode(row.path));
                const {refs,...diff}=previewTables(key,await decode(snap.path),tables,base?await decode(base):undefined);
                Object.assign(item,diff);
                finishPreview(item,refs,exists);
            }
        }catch{item.incomplete=true;unreadable.push(key);}
        previews.push(item);
    }
    return {snapshot:snap.info,affected,unreadable,previews:previews.sort((a,b)=>Number(b.key.endsWith('.vdata_c'))-Number(a.key.endsWith('.vdata_c'))||b.missing.length-a.missing.length)};
}
