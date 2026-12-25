// Decompiler output can contain snippets and repeated ids. Compare ancestry,
// element type and binding attributes, never infer a crash from a mismatch.
export function layoutFacts(xml:string){
    const facts=new Set<string>(), stack:string[]=[];
    for(const [token,close,type,attrs] of xml.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<(\/?)([\w:.-]+)((?:[^"'>]|"[^"]*"|'[^']*')*)>/g)){
        if(close){stack.pop();continue;}
        const id=/\bid=["']([^"']+)["']/.exec(attrs)?.[1];
        const path=[...stack.filter(Boolean),id].filter(Boolean).join('/');
        if(id)facts.add(path+' '+type);
        for(const [attr] of attrs.matchAll(/\b(?:on\w+|trusted|src|text|html|binding)=["'][^"']*["']/g))facts.add(path+' '+type+' '+attr);
        if(!token.endsWith('/>'))stack.push(id||'');
    }
    return facts;
}
export function layoutDrift(base:string,stock:string,mod:string){
    const a=layoutFacts(base),b=layoutFacts(stock),c=layoutFacts(mod);
    return {missing:[...b].filter(x=>!c.has(x)&&!a.has(x)),stale:[...a].filter(x=>!b.has(x)&&c.has(x))};
}
