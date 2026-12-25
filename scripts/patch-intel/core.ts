import { isDeepStrictEqual as equal } from 'node:util';

export function definitions(text:string) {
    const rows = new Map<string,string>();
    for(const block of text.replaceAll('\r','').split(/\n\t(?=\w+ =)/).slice(1)){
        const key=block.split(' =',1)[0];
        if(rows.has(key))throw Error('Duplicate '+key);
        rows.set(key,block.split('\n').map(l=>l.trim()).filter(Boolean).join('\n').replace(/\[ 0\.0, -0\.0 \]/g,'[ 0.0, 0.0 ]'));
    }
    if(!rows.size)throw Error('No decoded definitions');
    return rows;
}
const particle='m_MeleeImpactParticle = resource_name:"particles/abilities/melee/melee_impact_heavy.vpcf"';
function singleInsertion(old:string,value:string){
    const a=old.split('\n'),b=value.split('\n');
    const i=b.findIndex((line,n)=>line!==a[n]);
    if(b.length!==a.length+1||b[i]!==particle)return false;
    b.splice(i,1);
    return b.join('\n')===old;
}
export function meleePlan(base:Map<string,string>,mod:Map<string,string>,stock:Map<string,string>){
    const edits:string[]=[], refreshed:string[]=[];
    if(base.size!==mod.size)throw Error('Unmatched mod base');
    for(const [key,old] of base){
        const value=mod.get(key),current=stock.get(key);
        if(value===old){ if(current!==old)refreshed.push(key);continue; }
        if(!value || !key.includes('melee') || !singleInsertion(old,value) || current!==old)
            throw Error('Review overlapping or unknown change: '+key);
        edits.push(key);
    }
    if(!edits.length)throw Error('No supported effect additions');
    return {edits,refreshed};
}

type Table=Record<string,unknown>;
// Event ownership is atomic. An absent event is never a deletion instruction.
export function soundPlan(stock:Table, sources:{base:Table;mod:Table}[], choices:Record<string,number>={}){
    const winners=new Map<string,number>(), conflicts=new Set<string>();
    sources.forEach(({base,mod},i)=>{
        for(const [key,value] of Object.entries(mod)){
            if(equal(value,base[key])||equal(value,stock[key]))continue;
            const prior=winners.get(key);
            if(!Object.hasOwn(stock,key)||!Object.hasOwn(base,key)){conflicts.add(key);continue;}
            if(Object.hasOwn(choices,key)){
                if(choices[key]===i)winners.set(key,i);
                continue;
            }
            if(!equal(base[key],stock[key]) || (prior!==undefined&&!equal(sources[prior].mod[key],value)))conflicts.add(key);
            else winners.set(key,i);
        }
    });
    for(const key of Object.keys(choices))if(!winners.has(key))conflicts.add(key);
    return {edits:[...winners],conflicts:[...conflicts]};
}

export { layoutDrift } from '../../electron/main/services/layoutDrift';

// Reapply only edits to unique, single-line opening tags. Start with stock so
// inserted children survive. A competing Valve edit requires human review.
export function portLayout(base:string, stock:string, mod:string){
    const lines=(s:string)=>s.replaceAll('\r\n','\n').split('\n');
    const old=lines(base), current=lines(stock), authored=lines(mod);
    if(old.length!==authored.length)throw Error('Review structural layout edit');
    const out=current.slice();
    let edits=0;
    for(const [i,line] of old.entries()){
        const next=authored[i];
        if(line===next)continue;
        const tag=(s:string)=>/^\s*<([\w:.-]+)\s+[^<>]*?(\/?)>\s*$/.exec(s);
        const a=tag(line),b=tag(next);
        const id=(s:string)=>/\bid="([^"]+)"/.exec(s)?.[1];
        if(!a||!b||a[1]!==b[1]||a[2]!==b[2]||!id(line)||id(line)!==id(next))
            throw Error('Review structural layout edit');
        const unique=(rows:string[])=>rows.filter(x=>id(x)===id(line)).length===1;
        const at=current.findIndex(x=>x.trim()===line.trim());
        if(at<0||!unique(old)||!unique(current))throw Error('Review changed or repeated panel '+id(line));
        out[at]=next;
        edits++;
    }
    if(!edits)throw Error('No layout edits');
    return out.join(stock.includes('\r\n')?'\r\n':'\n');
}
