import { expect, it, vi } from 'vitest';
import { inspectSkowt, parseSkowtPage } from './skowtPage';

const id = '123abcXYZ';
const html = 'publicId:"123abcXYZ",name:"Outfit",extension:"glb",size:10,metadata:$R[1]={model:$R[2]={bones:32,vertices:500,heightM:1.6,props:$R[3]=[{label:"Hat",moves:{"Run fast":[0,2]}}],animations:[{name:"Run fast",seconds:3,mode:"loop"}]}}';

it('reads only the requested outfit, with clip lengths and prop windows', () => {
    expect(parseSkowtPage('publicId:"123abcXYZ",name:"Summary",extension:"glb",rev:"v",'  + html, id)).toEqual({ bones: 32, vertices: 500, heightM: 1.6,
        props: [{ label: 'Hat', windows: [{ clip: 'Run fast', start: 0, end: 2 }] }],
        animations: [{ name: 'Run fast', seconds: 3, loop: true }] });
    expect(() => parseSkowtPage(html, '999999999')).toThrow();
    expect(() => parseSkowtPage(html.replace('bones:32', 'bones:alert()'), id)).toThrow();
    expect(() => parseSkowtPage(html.replace('extension:"glb"', 'extension:"png"') + html.replace(id, '999999999'), id)).toThrow();
});

it('requests only an asset ID, without cookies or redirects', async () => {
    const request = vi.fn(async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
    vi.stubGlobal('fetch', request);
    try {
        await expect(inspectSkowt('../foo')).rejects.toThrow();
        await expect(inspectSkowt(id)).resolves.toMatchObject({ bones: 32 });
        expect(request).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledWith('https://skowt.cc/a/' + id, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
    } finally {
        vi.unstubAllGlobals();
    }
});
