import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import type { CreatureRequest, CreatureSlots, ForgeResult } from '../../../src/types/skinDoctor';
import { getCitadelPath } from './deadlock';
import { showSaveDialog } from './dialogs';
import { scanModsReadOnly } from './mods';
import { assertVpkSafety } from './modSafety';
import { runVpkmerge } from './modMerger';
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
    const sources = (await scanModsReadOnly(game)).flatMap(mod => {
        if (mod.metaKey.startsWith('grimoire/')) return [];
        const entries = parseVpkDirectoryCached(mod.path) ?? [];
        const available = [...new Set(entries.map(e=>slotFor(hero,e)).filter((s):s is Slot=>!!s))];
        return available.length ? [{ id:mod.id,name:mod.name,path:mod.path,entries,slots:available }] : [];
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
    const dir = await fs.mkdtemp(join(tmpdir(),'forge-creature-'));
    try {
        const patched = join(dir,'repair_dir.vpk');
        let weightedEars: number | undefined;
        if (repair && (args.mode === 'export' || target === 'pet')) {
            if (hero !== 'Rem' || slots.pet === '@stock') throw new Error('rig');
            const {stdout} = await promisify(execFile)(worker(),['creature',base,source('pet').path,patched],
                {cwd:dir,windowsHide:true,timeout:60000});
            weightedEars = Number(stdout.trim());
            if (!Number.isSafeInteger(weightedEars) || weightedEars < 1) throw new Error('weights');
        }
        if (args.mode === 'preview') {
            const vpk = slots[target] ? source(target).path : base;
            const file = join(dir,'preview.glb');
            await runVpkmerge(['model','export','--vpk',weightedEars ? patched : vpk,
                ...(weightedEars || vpk !== base ? ['--base',weightedEars ? vpk : base] : []),
                '--entry',profile[target],'--max-texture','256','--out',file]);
            if ((await fs.stat(file)).size > 128*1024*1024) throw new Error('size');
            const bytes = await fs.readFile(file);
            inspectGlb(bytes);
            return {bytes,weightedEars};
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
                const bytes = readVpkEntryBytes(slot === 'pet' && repair ? patched : donor.path,entry);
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
        const zip = new AdmZip();
        zip.addFile(hero+'-set_dir.vpk',output);
        zip.addFile('set.json',Buffer.from(JSON.stringify({hero,slots,repair,weightedEars,requires:[...donors],entries:[...data.keys()]},null,2)));
        const choice = await showSaveDialog({defaultPath:hero+'-set.zip',filters:[{name:'ZIP',extensions:['zip']}]});
        if (choice.canceled || !choice.filePath) return {};
        if (!/\.zip$/i.test(choice.filePath)) throw new Error('file');
        await fs.writeFile(choice.filePath,zip.toBuffer());
        return {saved:true,weightedEars};
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
