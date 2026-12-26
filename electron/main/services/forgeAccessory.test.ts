import { expect, it, vi } from 'vitest';
import { adjustGlb } from './forgeAccessory';
import { gearEdits } from '../../../src/types/skinDoctor';
import { inspectGlb } from './skinTemplate';

vi.mock('electron',()=>({app:{getPath:()=>process.cwd(),getAppPath:()=>process.cwd()}}));

function fixture() {
    const stream={componentType:5126,type:'VEC3',count:2,bufferView:0};
    const json=JSON.stringify({
        asset:{version:'2.0'},nodes:[{name:'Forge_belt',skin:0,mesh:0},{name:'body',mesh:1}],
        meshes:[0,1].map(()=>({primitives:[{attributes:{POSITION:0,NORMAL:1}}]})),
        accessors:[stream,{...stream,byteOffset:24}],buffers:[{byteLength:48}],
        bufferViews:[{buffer:0,byteLength:48}],
    });
    const n=Math.ceil(json.length/4)*4;
    const bytes=Buffer.alloc(28+n+48,32);
    bytes.write('glTF');
    bytes.writeUInt32LE(2,4);
    bytes.writeUInt32LE(bytes.length,8);
    bytes.writeUInt32LE(n,12);
    bytes.write('JSON'+json,16);
    bytes.writeUInt32LE(48,20+n);
    bytes.write('BIN\0',24+n);
    [0,0,0,2,0,0,1,0,0,1,0,0].forEach((v,i)=>bytes.writeFloatLE(v,n+28+4*i));
    return bytes;
}
const edit={piece:'Forge_belt',x:10,y:0,z:0,size:200,angle:90} as const;
it('scales about the piece center and rotates normals without moving shared body data',()=>{
    const input=fixture();
    const bytes=adjustGlb(input,[edit]);
    const mesh=inspectGlb(bytes).meshes;
    expect(mesh).toMatchObject([{primitives:[{attributes:{POSITION:2,NORMAL:3}}]},
        {primitives:[{attributes:{POSITION:0,NORMAL:1}}]}]);
    expect(input.equals(fixture())).toBe(true);
    expect(bytes.subarray(-96,-48).equals(input.subarray(-48))).toBe(true);
    expect(bytes.readFloatLE(bytes.length-48)).toBeCloseTo(1.1);
    expect(bytes.readFloatLE(bytes.length-44)).toBeCloseTo(-2);
    expect(bytes.readFloatLE(bytes.length-20)).toBeCloseTo(1);
});
it('rejects missing and repeated pieces and out of range edits',()=>{
    expect(()=>adjustGlb(fixture(),[edit,edit])).toThrow();
    expect(()=>adjustGlb(fixture(),[{...edit,piece:'Forge_halo'}])).toThrow();
    expect(()=>gearEdits.parse([{...edit,size:301}])).toThrow();
});
