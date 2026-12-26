import { expect, it, vi } from 'vitest';
import { mobileNames, portOptions, portSettings } from './forgePort';

vi.mock('electron',()=>({ app:{} }));
vi.mock('./skinTemplate',()=>({}));
vi.mock('./forgeCompatibility',()=>({}));

it('isolates live controls from anchors and generated helpers',()=>{
    expect(mobileNames({m_CtrlName:['anchor','dress','$ccdress','ribbon'],m_NodeInvMasses:[0,.2,1,.3]})).toEqual(['dress','ribbon']);
    expect(()=>mobileNames({m_CtrlName:['lost'],m_NodeInvMasses:[]})).toThrow();
});

it('prevents ambiguous port instructions',()=>{
    const region={material:'coat',family:'cloth'} as const;
    expect(()=>portSettings({regions:[region,region]})).toThrow();
    expect(()=>portSettings({pieces:['belt','belt']})).toThrow();
    expect(()=>portSettings({regions:[region],transfer:false})).toThrow();
    expect(portSettings({transfer:false}).transfer).toBe(false);
    expect(portSettings({}).pieces).toEqual([]);
});

it('limits accessories, transfer and file access to known options',()=>{
    for(const bad of [{path:'../file'},{color:'fff'},{pieces:['external']},{strength:.8},{heroes:['../']}]){
        expect(portOptions.safeParse(bad).success).toBe(false);
    }
    expect(portOptions.parse({pieces:['halo','belt','earrings','pendant'],heroes:['Celeste']})).toBeTruthy();
});