import {test,vi,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseVpkDirectoryCached} from '../../electron/main/services/vpk';
import {inspectPatch} from '../../electron/main/services/patchInventory';
import {patchReport} from '../../electron/main/services/patchIntelligence';

vi.mock('../../electron/main/services/metadata',()=>({getModMetadata:()=>null}));
vi.mock('../../electron/main/services/modMerger',()=>({runVpkmergeStdout:async(args:string[])=>
    (await promisify(execFile)('resources/vpkmerge/vpkmerge-windows-x86_64.exe',args,{maxBuffer:64000000,windowsHide:true})).stdout}));
vi.mock('../../electron/main/services/launchPreflight',()=>({activeScan:async(root:string)=>{
    const providers=['grimoire','addons','addons1'].flatMap(folder=>{
        const dir=join(root,'game','citadel',folder);
        return readdirSync(dir).filter(f=>/^pak\d+_dir.vpk$/.test(f)).map(f=>({id:folder+'/'+f,name:folder+'/'+f,path:join(dir,f)}));
    });
    const winners=new Map<string,string>();
    for(const mod of providers)for(const key of parseVpkDirectoryCached(mod.path)??[])if(!winners.has(key))winners.set(key,mod.id);
    return {providers,claims:{winnerOf:(k:string)=>winners.get(k)??null}};
}}));
test.skipIf(!process.env.INTEL_GAME)('review live archives without mounting candidates',async()=>{
    const root=process.env.INTEL_GAME!;
    const report=await patchReport(join(root,'game','citadel'));
    const inventory=await inspectPatch(root,report.files,'.local/tmp/intel');
    writeFileSync('.local/tmp/intel/dashboard.json',JSON.stringify({...report,inventory}));
    expect(inventory.snapshot.count).toBeGreaterThan(0);
    expect(inventory.snapshot.build).toBe(report.local);
},120000);
