// Stage explicit material overrides without rewriting the donor's skeleton or meshes.
import { execFileSync } from 'node:child_process';
import { copyFileSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [source, output, tint, ...entries] = process.argv.slice(2);
if (!source || !output?.endsWith('_dir.vpk') || !/^#[a-f0-9]{6}$/i.test(tint)
    || !entries.length || new Set(entries).size !== entries.length
    || entries.some(path => !/^models\/heroes(?:_wip|_staging)?\/(?:[\w-]+\/)+[\w.-]+\.vmat_c$/.test(path))) {
    throw Error('Usage: node speed-tint.mjs donor.vpk look_dir.vpk "#75dfff" models/heroes/.../cloth.vmat_c [more entries]');
}
const binary = fileURLToPath(new URL('../../resources/vpkmerge/vpkmerge-windows-x86_64.exe',import.meta.url));
const run = (vpk, ...args) => execFileSync(binary, ['vmat','--vpk',resolve(vpk),...args],
    {windowsHide:true, encoding:'utf8',stdio:['ignore','pipe','pipe']});
const list = (vpk,entry) => run(vpk,'--entry',entry,'--list');
const rgb = tint.slice(1).match(/../g).map(hex => (parseInt(hex,16)/255).toFixed(4)).join(',');
const expr = 'lerp(float3(1,1,1),float3('+rgb+'),clamp(length($ent_abs_velocity)/400,0,1))';
for (const entry of entries) {
    const survey = list(source,entry);
    if (!survey.includes(entry+' [pbr.vfx]') || /expr\s+g_vColorTint1\s*=/.test(survey)) {
        throw Error('Missing PBR material or existing dynamic tint: '+entry);
    }
}
const temp = mkdtempSync(join(dirname(resolve(output)),'.forge-tint-'));
try {
    const stage = join(temp,'check_dir.vpk');
    run(source,...entries.flatMap(entry=>['--entry',entry]),'--set-expr','g_vColorTint1='+expr,'--encode-vpk',stage);
    for (const entry of entries) {
        const line = list(stage,entry).split('\n').find(row=>row.includes('expr g_vColorTint1'));
        const normalize = s=>s.replace(/\s/g,'').replace(/(\d+\.\d+)/g,n=>String(Number(n)));
        if (!line || normalize(line)!==normalize('expr g_vColorTint1='+expr)) throw Error('Speed tint readback failed: '+entry);
    }
    copyFileSync(stage,output,constants.COPYFILE_EXCL);
    console.log('Verified speed tint on '+entries.join(', ')+' in '+output);
} finally {
    rmSync(temp,{recursive:true,force:true});
}
