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

export async function inspectPatch(game:string, changed:string[]){
    const scan=await activeScan(game);
    const unreadable:string[]=[], affected=[], sounds=new Map<string,string[]>();
    const keys=new Set(changed);
    for(const mod of scan.providers){
        const paths=parseVpkDirectoryCached(mod.path);
        if(!paths){unreadable.push(mod.name);continue;}
        for(const path of paths){
            const key=path.toLowerCase();
            if(key.endsWith('.vsndevts_c')){
                const names=sounds.get(key)??[];
                names.push(mod.name);
                sounds.set(key,names);
            }
            if(!keys.has(key))continue;
            const wins=scan.claims.winnerOf(key)===mod.id;
            let review;
            if(wins && /^panorama\/layout\/[\w/-]+\.vxml_c$/.test(key)){
                try {
                    const native=await layout(join(game,'game','citadel','pak01_dir.vpk'),key);
                    review=layoutDrift('',native,await layout(mod.path,key));
                } catch {unreadable.push(mod.name+' '+key);}
            }
            affected.push({key,mod:mod.name,id:mod.id,wins,review});
        }
    }
    return {affected,unreadable,soundOverlaps:[...sounds].filter(([,names])=>names.length>1)};
}
