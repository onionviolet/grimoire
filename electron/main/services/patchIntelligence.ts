import { githubRateLimiter } from './rateLimiter';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

const repo = 'SteamTracking/GameTracking-Deadlock';
const api = 'https://api.github.com/repos/' + repo;
export const baseline = '67e466e84973bf2c19dd629fb84605a5e1a111ee';
export async function githubText(url: string) {
    await githubRateLimiter.acquire();
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error' });
    if (!response.ok) throw Error('Tracker HTTP ' + response.status);
    return response.text();
}
export function revision(value: string) {
    if (!/^[a-f0-9]{40}$/.test(value)) throw Error('Expected full tracker revision');
    return value;
}
export function trackedAbilities(sha: string) {
    return githubText('https://raw.githubusercontent.com/' + repo + '/' + revision(sha) + '/game/citadel/pak01_dir/scripts/abilities.vdata');
}
export function compiledPath(file: string) {
    const root = 'game/citadel/pak01_dir/';
    if (!file.startsWith(root)) return '';
    return file.slice(root.length).replace(/\.(xml|css|js)$/, '.v$1').toLowerCase() + '_c';
}
export async function patchReport(citadel: string, from = baseline, request = githubText) {
    const local = (await readFile(join(citadel,'steam.inf'),'utf8')).match(/^ClientVersion=(\d+)/m)?.[1];
    if (!local) throw Error('Missing installed build');
    const head = JSON.parse(await request(api + '/commits/HEAD'));
    const sha = revision(head.sha);
    const build = /^(\d+)\s*\|/.exec(head.commit.message)?.[1];
    if (!build) throw Error('Unrecognized tracker build');
    const diff = JSON.parse(await request(api + '/compare/' + revision(from) + '...' + sha));
    if (!Array.isArray(diff.files) || !['ahead','identical'].includes(diff.status)) throw Error('Incomplete tracker history');
    const files = diff.files.flatMap((f: {filename:string; previous_filename?:string}) =>
        [f.filename,f.previous_filename].filter(Boolean).map(p=>compiledPath(p!)).filter(Boolean)) as string[];
    return { checked:new Date().toISOString(), local, build, aligned:local===build, from, sha,
        truncated:diff.files.length>=300, files, link:'https://github.com/'+repo+'/compare/'+from+'...'+sha };
}

type Dashboard=import('../../../src/types/patchIntel').PatchDashboard;

export function startPatchWatch(folder:string, game:()=>string|null|undefined) {
    const target=join(folder,'deadlock-patches.json');
    const preference=join(folder,'patch-checks.json');
    let failed=false, automatic=true, active:Promise<void>|undefined;
    let last:Dashboard['report'];
    let lastRoot:string|undefined;
    const ready=Promise.all([
        readFile(preference,'utf8').then(s=>{automatic=JSON.parse(s)===true;}).catch((err)=>{automatic=err.code==='ENOENT';}),
        readFile(target,'utf8').then(s=>{
            const saved=JSON.parse(s);
            if(saved.inventory?.snapshot && saved.root===game()){last=saved;lastRoot=saved.root;}
        }).catch(()=>{})
    ]);
    async function run(root:string){
        const old=lastRoot===root?last:undefined;
        try {
            const { inspectPatch } = await import('./patchInventory');
            let report;
            try {
                report=await patchReport(join(root,'game','citadel'),old?.aligned && !old.truncated ? old.sha : old?.from ?? baseline);
            }catch(error){
                // Capture the installed resources even during a GitHub outage.
                const { snapshot }=await import('./patchSnapshots');
                await snapshot(folder,root);
                throw error;
            }
            if (old && report.sha===old.sha) {
                report.files=old.files;
                report.from=old.from;
                report.link=old.link;
                report.truncated=old.truncated;
            }
            const inventory=await inspectPatch(root,report.files,folder);
            const version=await readFile(join(root,'game','citadel','steam.inf'),'utf8');
            if(game()!==root||version.match(/^ClientVersion=(\d+)/m)?.[1]!==report.local)throw Error('Game changed during check');
            const result={...report,inventory};
            await writeFile(target+'.tmp',JSON.stringify({...result,root}));
            await rename(target+'.tmp',target);
            last=result;lastRoot=root;failed=false;
        }catch(error){failed=true;console.warn('[patch-intel] retaining last successful report',error);}
    }
    async function check(manual=false){
        await ready;
        const root=game();
        if(!root){failed=true;return;}
        if(!manual&&!automatic)return;
        if(!active)active=run(root).finally(()=>{active=undefined;});
        await active;
    }
    void check();
    setInterval(()=>void check(),3600000).unref();
    return async (action:unknown):Promise<Dashboard>=>{
        await ready;
        if(typeof action==='boolean'){
            await writeFile(preference,JSON.stringify(action));
            automatic=action;
            if(action)void check();
        }else if(action==='refresh')await check(true);
        return {automatic,busy:!!active,failed,report:lastRoot===game()?last:undefined};
    };
}
