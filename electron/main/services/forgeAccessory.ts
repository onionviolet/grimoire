import { Box3, Vector3 } from 'three';
import { z } from 'zod/v4';
import { pieceMatrix } from '../../../src/lib/forgeAccessory';
import { inspectGlb } from './skinTemplate';

import type { gearEdits as edits } from '../../../src/types/skinDoctor';
const index=z.number().int().nonnegative();
const geometry=z.looseObject({
    meshes:z.array(z.looseObject({primitives:z.array(z.looseObject({attributes:z.record(z.string(),index)}))})),
    accessors:z.array(z.unknown()), bufferViews:z.array(z.unknown()),
    buffers:z.array(z.looseObject({byteLength:index})).length(1)
});

// Append private streams so a shared buffer cannot move a neighbouring piece.
export function adjustGlb(input:Buffer, changes:z.infer<typeof edits>) {
    const glb=inspectGlb(input);
    const doc=geometry.parse(glb);
    const bin=20+input.readUInt32LE(12);
    if (input.toString('ascii',bin+4,bin+8)!=='BIN\0' || bin+8+input.readUInt32LE(bin)!==input.length
        || new Set(changes.map(a=>a.piece)).size!==changes.length) throw new Error('glb');
    const parts=[input.subarray(bin+8)];
    let length=parts[0].length;
    for (const edit of changes) {
        const mesh=glb.nodes.find(n=>n.name===edit.piece && n.skin!==undefined)?.mesh;
        if (mesh===undefined || glb.nodes.filter(n=>n.mesh===mesh).length!==1 || doc.meshes[mesh]?.primitives.length!==1) throw new Error('source');
        const attrs=doc.meshes[mesh].primitives[0].attributes;
        let center=new Vector3();
        for(const key of ['POSITION','NORMAL']) {
            const a=z.object({componentType:z.literal(5126),type:z.literal('VEC3'),count:index.min(1).max(5000),
                byteOffset:index.optional(),bufferView:index,sparse:z.never().optional()}).parse(doc.accessors[attrs[key]]);
            const view=z.object({buffer:z.literal(0),byteOffset:index.optional(),byteLength:index,byteStride:z.literal(12).optional()}).parse(doc.bufferViews[a.bufferView]);
            const start=(view.byteOffset??0)+(a.byteOffset??0);
            if(start+a.count*12>parts[0].length || (a.byteOffset??0)+a.count*12>view.byteLength) throw new Error('bounds');
            const data=Buffer.from(parts[0].subarray(start,start+a.count*12));
            const points=Array.from({length:a.count},(_,i)=>new Vector3(data.readFloatLE(12*i),data.readFloatLE(12*i+4),data.readFloatLE(12*i+8)));
            if(key==='POSITION')center=new Box3().setFromPoints(points).getCenter(center);
            const matrix=pieceMatrix(center,edit);
            points.forEach((p,i)=>{
                if(key==='POSITION')p.applyMatrix4(matrix);else p.transformDirection(matrix);
                p.toArray().forEach((v,k)=>{if(!Number.isFinite(v))throw new Error('glb');data.writeFloatLE(v,12*i+4*k);});
            });
            const bounds=new Box3().setFromPoints(points);
            const bufferView=doc.bufferViews.push({buffer:0,byteOffset:length,byteLength:data.length,target:34962})-1;
            attrs[key]=doc.accessors.push({...a,bufferView,byteOffset:0,min:bounds.min.toArray(),max:bounds.max.toArray()})-1;
            parts.push(data);
            length+=data.length;
        }
    }
    doc.buffers[0].byteLength=length;
    const json=Buffer.from(JSON.stringify(doc));
    const header=Buffer.alloc(28+Math.ceil(json.length/4)*4,32);
    input.copy(header,0,0,20);
    header.writeUInt32LE(header.length+length,8);
    header.writeUInt32LE(header.length-28,12);
    json.copy(header,20);
    header.writeUInt32LE(length,header.length-8);
    header.write('BIN\0',header.length-4,'ascii');
    const bytes=Buffer.concat([header,...parts]);
    if(bytes.length>128*1024*1024)throw new Error('file');
    inspectGlb(bytes);
    return bytes;
}
