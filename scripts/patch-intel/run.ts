import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseVpkDirectory, readVpkEntryBytes } from '../../electron/main/services/vpk';
import { writeNativeVpk } from '../../electron/main/services/nativeVpk';
import { baseline, patchReport, trackedAbilities } from '../../electron/main/services/patchIntelligence';
import { definitions, layoutDrift, portLayout, meleePlan, soundPlan } from './core';

const [game,command='scan',input,extra]=process.argv.slice(2);
if(!game)throw Error('Supply the game/citadel directory');
const root=resolve(game), stock=join(root,'pak01_dir.vpk');
const work='.local/tmp/intel';
mkdirSync(work,{recursive:true});
const dir=mkdtempSync(join(work,'review-'));
const vpk=process.env.VPKMERGE || resolve('resources/vpkmerge/vpkmerge-windows-x86_64.exe');
const codec=process.env.INTEL_CODEC || resolve(work,'debug/intel-codec.exe');
const text=(path:string)=>readFileSync(path,'utf8');
const run=(exe:string,args:string[])=>execFileSync(exe,args,{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:64000000,stdio:['ignore','pipe','pipe']});
const json=(name:string,data:unknown)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2));
const entry='scripts/abilities.vdata_c';
function extract(file:string,key:string){
    const bytes=readVpkEntryBytes(file,key);
    if(!bytes)throw Error('Unreadable '+file+' '+key);
    return bytes;
}
function decoded(file:string,name:string){
    const output=resolve(dir,name);
    run(process.env.SOURCE2VIEWER!,['-i',resolve(file),'--vpk_filepath',entry,'-o',output,'-d']);
    return definitions(text(join(output,'scripts/abilities.vdata')));
}
function exportOverlay(key:string,changes:[string,string,string[]][]){
    const original=extract(stock,key);
    writeFileSync(join(dir,'base.bin'),original);
    const plan=changes.map(([kind,file,keys],i)=>{
        const path=join(dir,i+'.bin');
        writeFileSync(path,extract(file,key));
        return [kind,path,keys];
    });
    json('plan.json',plan);
    run(codec,[join(dir,'base.bin'),join(dir,'plan.json'),join(dir,'output.bin')]);
    const bytes=readFileSync(join(dir,'output.bin'));
    const out=join(dir,'candidate_dir.vpk');
    writeFileSync(out,writeNativeVpk(new Map([[key,bytes]])));
    if(!extract(out,key).equals(bytes)||!extract(stock,key).equals(original))throw Error('Candidate or game changed');
    return out;
}
function events(file:string,key:string){return JSON.parse(run(vpk,['soundevents',key,'--from-vpk',file]));}
function layouts(file:string,name:string){
    const output=join(dir,name);
    run(vpk,['panorama','dump','--vpk',file,'--out-dir',output,'--prefix','panorama/layout/','--no-raw']);
    return output;
}
async function main(){
    console.log(dir);
    if(command==='layout'){
        const {base,mod,key}=JSON.parse(text(input));
        if(!/^panorama\/layout\/[\w/-]+\.vxml_c$/.test(key))throw Error('Unsupported layout');
        const path=key.slice(0,-2);
        const [old,native,custom]=[base,stock,mod].map((file,i)=>text(join(layouts(file,'source'+i),path)));
        json('drift.json',layoutDrift(old,native,custom));
        const candidate=join(dir,'candidate.vxml');
        writeFileSync(candidate,portLayout(old,native,custom));
        return {candidate,key,remaining:layoutDrift(old,native,text(candidate))};
    }
    if(command==='sound'){
        const {key,sources,choices}=JSON.parse(text(input)) as {key:string;sources:{mod:string;base:string}[];choices?:Record<string,number>};
        if(!/^soundevents\/[\w/-]+\.vsndevts_c$/.test(key))throw Error('Unsupported event path');
        const current=events(stock,key);
        const tables=sources.map(s=>({base:events(s.base,key),mod:events(s.mod,key)}));
        const plan=soundPlan(current,tables,choices);
        json('events.json',plan);
        if(plan.conflicts.length||!plan.edits.length)throw Error('Review events.json before exporting');
        const candidate=exportOverlay(key,sources.map((s,i)=>['event',s.mod,plan.edits.filter(([,n])=>n===i).map(([k])=>k)]));
        for(const [k,i] of plan.edits)current[k]=tables[i].mod[k];
        if(!isDeepStrictEqual(events(candidate,key),current))throw Error('Event verification failed');
        return {candidate,...plan};
    }
    if(command==='melee'){
        const from=extra||baseline;
        const old=definitions(await trackedAbilities(from));
        const mod=decoded(input,'mod'), live=decoded(stock,'stock');
        const plan=meleePlan(old,mod,live);
        const candidate=exportOverlay(entry,[['melee',input,plan.edits]]);
        const actual=decoded(candidate,'check');
        const expected=new Map(live);
        for(const k of plan.edits)expected.set(k,mod.get(k)!);
        if(!isDeepStrictEqual(actual,expected))throw Error('Unexpected definition changes');
        return {candidate,from,...plan,verified:actual.size};
    }
    if(command!=='scan')throw Error('Expected scan, melee, layout or sound');
    const report=await patchReport(root,input||baseline);
    const paths=new Map<string,string[]>(),unknown:string[]=[];
    const folders=[...text(join(root,'gameinfo.gi')).matchAll(/^\s*Game\s+"?citadel\/(grimoire|addons\d*)"?\s*$/gim)].map(m=>m[1]);
    if(!folders.length)throw Error('No recognized mod mounts');
    for(const folder of folders){
        const mount=join(root,folder);
        if(!existsSync(mount)){unknown.push(mount);continue;}
        for(const name of readdirSync(mount).filter(n=>/^pak\d+_dir\.vpk$/i.test(n)).sort()){
            const file=join(mount,name), entries=parseVpkDirectory(file);
            if(!entries){unknown.push(file);continue;}
            for(const path of entries){
                const k=path.toLowerCase();
                if(!paths.has(k))paths.set(k,[]);
                paths.get(k)!.push(file);
            }
        }
    }
    const affected=report.files.filter(f=>paths.has(f)).map(f=>[f,paths.get(f)]);
    const sound=[];
    for(const [key,files] of paths){
        if(!key.endsWith('.vsndevts_c')||files.length<2)continue;
        try{
            const current=events(stock,key),tables=files.map(f=>events(f,key));
            sound.push({key,files,missing:tables.map(t=>Object.keys(current).filter(k=>!Object.hasOwn(t,k))),
                differing:[...new Set(tables.flatMap(Object.keys))].filter(k=>tables.some(t=>!isDeepStrictEqual(t[k],tables[0][k])))});
        }catch{unknown.push(key);}
    }
    const hud=[];
    const live=layouts(stock,'stock-layouts');
    const old=extra?layouts(extra,'old-layouts'):null;
    const dumps=new Map<string,string>();
    for(const [key,files] of paths){
        if(!/^panorama\/layout\/[\w/-]+\.vxml_c$/.test(key))continue;
        const path=key.slice(0,-2), native=join(live,path);
        if(!existsSync(native)){unknown.push(key);continue;}
        for(const file of files){
            try{
                if(!dumps.has(file))dumps.set(file,layouts(file,'layout-'+dumps.size));
                const prior=old&&existsSync(join(old,path))?text(join(old,path)):'';
                const drift=layoutDrift(prior,text(native),text(join(dumps.get(file)!,path)));
                if(drift.missing.length||drift.stale.length)hud.push({key,file,historical:!!prior,...drift});
            }catch{unknown.push(file+' '+key);}
        }
    }
    const summary=[
        '# Deadlock patch review',
        '',
        'Installed '+report.local+' / GitHub '+report.build+' at '+report.checked,
        report.link,
        report.truncated?'Partial comparison. GitHub returned its file limit.':'',
        'Mounted folders in search order: '+folders.join(', '),
        '## Changed resources supplied by mods ('+affected.length+')',
        ...affected.map(([key,files])=>'- '+key+' in '+files),
        '## Shared sound tables ('+sound.length+')',
        ...sound.map(s=>'- '+s.key+' has '+s.differing.length+' differing events across '+s.files.join(', ')),
        '## Layouts to review ('+hud.length+')',
        'Without historical stock these are differences only. A custom HUD can intentionally omit native panels.',
        ...hud.map(h=>'- '+h.key+' in '+h.file+' ('+h.missing.length+' missing facts, '+h.stale.length+' stale)'),
        '## Unresolved ('+unknown.length+')',
        ...unknown.map(k=>'- '+k),
        'See verified.json in this folder for the complete scan. No installed files changed.'
    ].join('\n');
    writeFileSync(join(dir,'review.md'),summary);
    return {...report,folders,affected,sound,hud,unknown};
}
main().then(data=>{json('verified.json',data);console.log(JSON.stringify(data).slice(0,380));}).catch(e=>{console.error(String(e).slice(-1200));process.exitCode=1;});
