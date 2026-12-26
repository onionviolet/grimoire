import { expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startPatchWatch } from './patchIntelligence';

vi.mock('./patchSnapshots',()=>({snapshot:vi.fn()}));
const inspect = vi.hoisted(()=>vi.fn());
vi.mock('./patchInventory',()=>({inspectPatch:inspect}));
test('watch refreshes inventory on unchanged build and retains prior report offline',async()=>{
    const root=mkdtempSync(join(tmpdir(),'patch-watch-'));
    const target=join(root,'deadlock-patches.json');
    mkdirSync(join(root,'game','citadel'),{recursive:true});
    writeFileSync(join(root,'game','citadel','steam.inf'),'ClientVersion=6959');
    const fetcher=vi.fn(async(url:string)=>Response.json(url.endsWith('HEAD')?
        {sha:'b'.repeat(40),commit:{message:'6959 | update'}}:
        {status:'ahead',files:[{filename:'game/citadel/pak01_dir/panorama/layout/hud.xml'}]}));
    vi.stubGlobal('fetch',fetcher);
    inspect.mockResolvedValueOnce({winner:'A'}).mockResolvedValueOnce({winner:'B'});
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    vi.useFakeTimers({toFake:['setInterval','clearInterval']});
    try{
        const watch=startPatchWatch(root,()=>root);
        // Wait for the actual automatic check, including its final rename. Do
        // not start a manual refresh or race a fixed timeout on a busy disk.
        async function waitForCheck() {
            while ((await watch(undefined)).busy) {
                await new Promise(resolve=>setTimeout(resolve,10));
            }
        }
        const report=()=>JSON.parse(readFileSync(target,'utf8'));
        await waitForCheck();
        expect(report().inventory.winner).toBe('A');
        vi.advanceTimersByTime(3600000);
        await waitForCheck();
        expect(report().inventory.winner).toBe('B');
        expect(report().files).toEqual(['panorama/layout/hud.vxml_c']);
        fetcher.mockRejectedValueOnce(Error('offline'));
        vi.advanceTimersByTime(3600000);
        await waitForCheck();
        expect(warn).toHaveBeenCalled();
        expect(report().inventory.winner).toBe('B');
    }finally{
        vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
        rmSync(root,{recursive:true,force:true});
    }
});
