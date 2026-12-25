import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { writeNativeVpk } from './nativeVpk';
import { parseVpkDirectory, readVpkEntryBytes } from './vpk';

export async function snapshot(folder:string, game:string) {
    const root=join(game,'game','citadel');
    const stock=join(root,'pak01_dir.vpk');
    const version=async()=> (await readFile(join(root,'steam.inf'),'utf8')).match(/^ClientVersion=(\d+)/m)?.[1];
    const build=await version();
    if(!build)throw Error('Missing installed build');
    const dir=join(folder,'patch-stock',createHash('sha256').update(game).digest('hex').slice(0,16));
    await mkdir(dir,{recursive:true});
    const builds=(await readdir(dir)).map(f=>/^(\d+)_dir\.vpk$/.exec(f)?.[1]).filter((id):id is string=>!!id);
    const previous=builds.filter(b=>Number(b)<Number(build)).sort((a,b)=>Number(b)-Number(a))[0];
    const path=join(dir,build+'_dir.vpk');
    if(!builds.includes(build)){
        const stamp=(await stat(stock)).mtimeMs;
        const entries=new Map<string,Buffer>();
        const keys=parseVpkDirectory(stock);
        if(!keys)throw Error('Unreadable stock');
        for(const key of keys){
            if(!/^(scripts\/(abilities|heroes|generic_data)\.vdata|panorama\/layout\/.+\.vxml|soundevents\/.+\.vsndevts)_c$/i.test(key))continue;
            const bytes=readVpkEntryBytes(stock,key);
            if(!bytes)throw Error('Missing stock resource '+key);
            entries.set(key,bytes);
        }
        if(!entries.has('scripts/abilities.vdata_c'))throw Error('Missing ability definitions');
        const tmp=join(dir,build+'.partial_dir.vpk');
        await writeFile(tmp,writeNativeVpk(entries));
        if((await stat(stock)).mtimeMs!==stamp||await version()!==build ||
            parseVpkDirectory(tmp)?.length!==entries.size)throw Error('Snapshot verification failed');
        await rename(tmp,path);
    }
    const keys=parseVpkDirectory(path);
    if(!keys?.includes('scripts/abilities.vdata_c'))throw Error('Incomplete snapshot');
    return {stock,path,prior:previous?join(dir,previous+'_dir.vpk'):undefined,
        info:{build,previous,count:keys.length,bytes:(await stat(path)).size}};
}
