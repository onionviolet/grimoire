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

// Off by default. Never send local build, paths or inventory to GitHub.
export function startPatchWatch(folder:string, game:()=>string|null|undefined) {
    let busy=false;
    const target=join(folder,'deadlock-patches.json');
    async function check(){
        const root=game();
        if (!root || busy) return;
        busy=true;
        try {
            const old=await readFile(target,'utf8').then(s=>JSON.parse(s)).catch(()=>null);
            const report=await patchReport(join(root,'game','citadel'),old?.aligned && !old.truncated ? old.sha : old?.from ?? baseline);
            // Recheck installed providers even if the tracker did not move.
            // A profile reorder or a restored mod can change the winner.
            if (report.sha===old?.sha && old.inventory) {
                report.files=old.files;
                report.from=old.from;
                report.link=old.link;
                report.truncated=old.truncated;
            }
            const { inspectPatch } = await import('./patchInventory');
            const inventory = await inspectPatch(root, report.files);
            const version=await readFile(join(root,'game','citadel','steam.inf'),'utf8');
            if (game()!==root || version.match(/^ClientVersion=(\d+)/m)?.[1]!==report.local) return;
            await writeFile(target+'.tmp',JSON.stringify({...report,inventory},null,2));
            await rename(target+'.tmp',target);
            console.info('[patch-intel]', report.build, report.files.length, target);
        } catch(err){console.warn('[patch-intel] retaining last successful report',err);}
        finally { busy=false; }
    }
    void check();
    setInterval(()=>void check(), 3600000).unref();
}
