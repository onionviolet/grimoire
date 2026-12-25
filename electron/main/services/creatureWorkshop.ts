import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import type { CreatureRequest, CreatureSlots, ForgeResult } from '../../../src/types/skinDoctor';
import { getCitadelPath } from './deadlock';
import { showSaveDialog } from './dialogs';
import { scanModsReadOnly, runExclusiveModMutation } from './mods';
import { assertVpkSafety } from './modSafety';
import { z } from 'zod/v4';
import { runVpkmerge,runVpkmergeStdout } from './modMerger';
import { writeNativeVpk } from './nativeVpk';
import { worker } from './skinDoctor';
import { inspectGlb } from './skinTemplate';
import { parseVpkDirectoryCached, readVpkEntryBytes } from './vpk';

const profiles = {
    Calico: { body:'models/heroes_staging/nano/nano_v2/nano.vmdl_c', pet:'models/abilities/nano_catform_model.vmdl_c', tag:/(^|[/_.])(nano|calico)([/_.]|$)/ },
    Pocket: { body:'models/heroes_wip/pocket/pocket.vmdl_c', pet:'models/abilities/pocket_frog_small.vmdl_c', tag:/(^|[/_.])(pocket|synth)([/_.]|$)/ },
    Rem: { body:'models/heroes_wip/familiar/familiar_wip.vmdl_c', pet:'models/abilities/familiar/familiar_helper_npc.vmdl_c', tag:/(^|[/_.])(rem|familiar)([/_.]|$)/ },
};
type Slot = keyof CreatureSlots;
export function slotFor(hero: CreatureRequest['hero'], path: string): Slot | undefined {
    const profile = profiles[hero];
    if (path === profile.body) return 'body';
    if (path === profile.pet) return 'pet';
    if (!profile.tag.test(path) || path.includes('..') || !/^[a-z0-9_./ -]+$/i.test(path)) return;
    if (/^particles\/.+\.vpcf_c$/.test(path)) return 'effects';
    if (/^panorama\/.*(heroes|portrait).*\.vtex_c$/.test(path)) return 'portrait';
    if (/^sounds\/.+\.vsnd_c$/.test(path)) return 'sound';
}

export async function workshop(game:string, args:CreatureRequest):Promise<ForgeResult> {
    const {hero,slots,target,repair} = args;
    const profile = profiles[hero];
    const base = join(getCitadelPath(game),'pak01_dir.vpk');
    const mods = await scanModsReadOnly(game);
    const sources = mods.flatMap(mod => {
        if (mod.metaKey.startsWith('grimoire/')) return [];
        const entries = parseVpkDirectoryCached(mod.path) ?? [];
        const available = [...new Set(entries.map(e=>slotFor(hero,e)).filter((s):s is Slot=>!!s))];
        return available.length ? [{ id:mod.id,name:mod.name,enabled:mod.enabled,path:mod.path,entries,slots:available }] : [];
    });
    if (args.mode === 'list') return { catalog:sources.map(({id,name,slots})=>({id,name,slots})) };
    function source(slot:Slot) {
        if (slots[slot] === '@stock' && (slot === 'body' || slot === 'pet')) {
            return {path:base,name:'@stock',entries:[profile[slot]]};
        }
        const donor = sources.find(s=>s.id === slots[slot] && s.slots.includes(slot));
        if (!donor) throw new Error('source');
        return donor;
    }
    const selected = sources.filter(s=>Object.values(slots).includes(s.id));
    const selectedPaths = new Set<string>();
    for (const key of Object.keys(slots) as Slot[]) {
        if (!slots[key]) continue;
        for (const path of source(key).entries) if (slotFor(hero,path) === key) selectedPaths.add(path);
    }
    const disabled = selected.filter(s=>!s.enabled).map(s=>s.name);
    const conflicts:string[] = [];
    const masked:string[] = [];
    let unchecked = false;
    if (args.mode === 'check' || args.mode === 'library') {
        // An exact path alone is not a conflict when packs ship the same texture.
        const owner = new Map<string,string>();
        let budget = 64*1024*1024;
        for (const s of selected) for (const entry of s.entries) {
            if (!/\.(vmat|vtex)_c$/i.test(entry)) continue;
            const other = owner.get(entry);
            if (!other) { owner.set(entry,s.path); continue; }
            if (budget<=0 || conflicts.length>=8) { unchecked=true; continue; }
            const a=readVpkEntryBytes(other,entry), b=readVpkEntryBytes(s.path,entry);
            if (!a || !b) { unchecked=true; continue; }
            budget-=a.length+b.length;
            if (!a.equals(b)) conflicts.push(entry);
        }
        for (const m of mods) {
            if (!m.enabled || !m.metaKey.startsWith('grimoire/')) continue;
            const entries = parseVpkDirectoryCached(m.path);
            if (!entries) unchecked=true;
            else if (entries.some(path=>selectedPaths.has(path))) masked.push(m.name);
        }
        const score=Math.max(0,100-disabled.length*30-conflicts.length*25-masked.length*20-(unchecked?10:0));
        const outfit={score,disabled,conflicts,masked,unchecked};
        if (args.mode==='check') return {outfit};
        if (!args.name || !slots.body || !slots.pet || disabled.length || conflicts.length || unchecked) throw new Error('outfit');
    }
    const dir = await fs.mkdtemp(join(tmpdir(),'forge-creature-'));
    try {
        const patched = join(dir,'repair_dir.vpk');
        const gravity = args.gravity ?? 'normal';
        const bodyFile=join(dir,'body_dir.vpk');
        let tuned:number|undefined;
        if (gravity!=='normal' && (args.mode!=='preview' || target==='body')) {
            const body=source('body').path;
            const {stdout}=await promisify(execFile)(worker(),['response',body,profile.body,gravity,bodyFile],
                {cwd:dir,windowsHide:true,timeout:60000});
            tuned=Number(stdout.trim());
            if (!Number.isSafeInteger(tuned) || tuned<1) throw new Error('physics');
        }
        let weightedEars: number | undefined;
        if (repair && (args.mode !== 'preview' || target === 'pet')) {
            if (hero !== 'Rem' || slots.pet === '@stock') throw new Error('rig');
            const {stdout} = await promisify(execFile)(worker(),['creature',base,source('pet').path,patched],
                {cwd:dir,windowsHide:true,timeout:60000});
            weightedEars = Number(stdout.trim());
            if (!Number.isSafeInteger(weightedEars) || weightedEars < 1) throw new Error('weights');
        }
        if (args.mode === 'preview') {
            const vpk = slots[target] ? source(target).path : base;
            const file = join(dir,'preview.glb');
            // Full hero animation libraries can overflow the GLB JSON limit.
            const clips:string[]=[];
            if (target==='body') {
                const raw=await runVpkmergeStdout(['model','clips','--vpk',vpk,'--entry',profile.body,'--json']);
                const moving=z.array(z.object({name:z.string(),frameCount:z.number()})).parse(JSON.parse(raw))
                    .filter(c=>c.frameCount>1 && !c.name.startsWith('-'));
                for (const pattern of [/run/i,/idle/i,/ability/i]) {
                    const clip=moving.find(c=>pattern.test(c.name) && !clips.includes(c.name));
                    if (clip) clips.push(clip.name);
                }
                if (!clips.length && moving.length) clips.push(moving[0].name);
            }
            await runVpkmerge(['model','export','--vpk',weightedEars ? patched : tuned ? bodyFile : vpk,
                ...(weightedEars || tuned || vpk !== base ? ['--base',weightedEars || tuned ? vpk : base] : []),
                '--entry',profile[target],...clips.flatMap(n=>['--clip',n]),'--max-texture','256','--out',file]);
            if ((await fs.stat(file)).size > 128*1024*1024) throw new Error('size');
            const bytes = await fs.readFile(file);
            inspectGlb(bytes);
            return {bytes,weightedEars,tuned};
        }
        const data = new Map<string,Buffer>();
        let total = 0;
        const donors = new Set<string>();
        for (const slot of Object.keys(slots) as Slot[]) {
            if (!slots[slot]) continue;
            const donor = source(slot);
            if (donor.path !== base) donors.add(donor.name);
            for (const entry of donor.entries) {
                if (slotFor(hero,entry) !== slot) continue;
                const bytes = readVpkEntryBytes(slot === 'pet' && repair ? patched : slot==='body' && tuned ? bodyFile : donor.path,entry);
                if (!bytes || (total += bytes.length) > 128*1024*1024 || data.size >= 2048 || data.has(entry)) throw new Error('source');
                data.set(entry,bytes);
            }
        }
        if (!data.size) throw new Error('empty');
        const file = join(dir,'set_dir.vpk');
        const output = writeNativeVpk(data);
        await fs.writeFile(file,output);
        await assertVpkSafety(file,{context:'installation',prompt:false,name:'Creature Workshop'});
        for (const [path,bytes] of data) if (!readVpkEntryBytes(file,path)?.equals(bytes)) throw new Error('validation');
        if (args.mode==='library') {
            const {importDisabledVpk}=await import('./importDisabledVpk');
            const {metaKeyFor}=await import('./deadlock');
            const {setModMetadataWithHash,removeModMetadata}=await import('./metadata');
            const {isDeadlockRunning}=await import('./launch');
            const {notifyModChanges}=await import('./modChangeObservation');
            const {getActiveDeadlockPath}=await import('./settings');
            const writeSet=[...data.keys()];
            const title=hero+' · '+args.name;
            await runExclusiveModMutation(async()=>{
                if (await isDeadlockRunning() || getActiveDeadlockPath()!==game) throw new Error('changed');
                const dest=await importDisabledVpk(game,file);
                const key=metaKeyFor(dest);
                try {
                    await setModMetadataWithHash(key,{modName:title,sourceSection:'Mod',categoryName:'Foundry build',
                        priorityMod:true,lockerHero:hero,lockerHeroSource:'manual',
                        foundryBuild:{writeSet,parts:[{kind:'model',heroName:hero,title,entries:writeSet}]}},dest);
                } catch(error) {
                    removeModMetadata(key);
                    await fs.unlink(dest);
                    throw error;
                }
            },{healPath:game});
            notifyModChanges();
            return {saved:true,tuned,weightedEars};
        }
        const zip = new AdmZip();
        zip.addFile(hero+'-set_dir.vpk',output);
        zip.addFile('set.json',Buffer.from(JSON.stringify({hero,slots,repair,weightedEars,gravity,tuned,requires:[...donors],entries:[...data.keys()]},null,2)));
        const choice = await showSaveDialog({defaultPath:hero+'-set.zip',filters:[{name:'ZIP',extensions:['zip']}]});
        if (choice.canceled || !choice.filePath) return {};
        if (!/\.zip$/i.test(choice.filePath)) throw new Error('file');
        await fs.writeFile(choice.filePath,zip.toBuffer());
        return {saved:true,weightedEars,tuned};
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
