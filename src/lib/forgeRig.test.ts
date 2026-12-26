import { it,expect } from 'vitest';
import { readFileSync,writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { motionOutfit } from '../types/skinDoctor';
import { parseFeModel } from './feModel';
import { createClothSimHarness,CLOTH_TIMESTEP } from './useClothSim';

it('accepts only preset native controls and bounded RGB input',()=>{
  const outfit={socket:'belt',trigger:'speed',tint:'#75dFff'};
  for(const trigger of ['off','steady','health','pulse','speed']){
    expect(motionOutfit.parse({...outfit,trigger}).trigger).toBe(trigger);
  }
  for(const invalid of [{socket:'root'},{trigger:'script'},{tint:'#abc'},{tint:'#ff0000)'},{path:'test'}]){
    expect(motionOutfit.safeParse({...outfit,...invalid}).success).toBe(false);
  }
});

it.skipIf(!process.env.FORGE_RIG)('simulates exported skirt and waist controls through a turn and stop',()=>{
  const dir=process.env.FORGE_RIG;
  const bytes=readFileSync(dir+'/after.glb');
  type Joint={name:string;translation?:number[];rotation?:number[];scale?:number[];children?:number[]};
  const glb=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12))) as {nodes:Joint[]};
  const bones=glb.nodes.map(n=>{
    const b=new THREE.Bone();
    b.name=n.name;
    if (n.translation) b.position.fromArray(n.translation);
    if (n.rotation) b.quaternion.fromArray(n.rotation);
    if (n.scale) b.scale.fromArray(n.scale);
    return b;
  });
  glb.nodes.forEach((n,i)=>n.children?.forEach(j=>bones[i].add(bones[j])));
  const root=new THREE.Group();
  bones.filter(b=>!b.parent).forEach(b=>root.add(b));
  root.updateMatrixWorld(true);
  const fe=parseFeModel(JSON.parse(readFileSync(dir+'/fe.json','utf8')))!;
  const sim=createClothSimHarness(root,fe);
  const peak:Record<string,number>={};
  let rodError=0;
  const pelvis=root.getObjectByName('pelvis')!;
  const start=pelvis.quaternion.clone();
  const tracked=bones.filter(b=>/^(hip_chain|dress|cloak_tail)/.test(b.name))
    .map(b=>({b,p:b.position.clone(),q:b.quaternion.clone()}));
  for(let i=0;i<360;i++){
    sim.step(CLOTH_TIMESTEP,()=>{
      pelvis.quaternion.copy(start);
      pelvis.rotateX(i<240 ? .45*Math.sin(Math.PI*i/30) : 0);
    });
    for(const {b,p,q} of tracked){
      const key='bone/'+b.name;
      peak[key]=Math.max(peak[key]??0,b.position.distanceTo(p),b.quaternion.angleTo(q));
    }
    const snap=sim.snapshot();
    for(const n of snap.nodes.filter(n=>!n.kinematic)){
      const d=new THREE.Vector3().fromArray(n.position).distanceTo(new THREE.Vector3().fromArray(n.target));
      peak[n.name]=Math.max(peak[n.name]??0,d);
    }
    rodError=Math.max(rodError,...snap.rods.map(r=>Math.abs(r.error)));
  }
  const {nodeCount,recoveryCount,simulationSteps}=sim.metrics();
  writeFileSync(dir+'/metrics.json',JSON.stringify({nodeCount,recoveryCount,simulationSteps,rodError,peak}));
  sim.dispose();
  if(process.env.FORGE_FIRTHO){
    expect(nodeCount).toBe(210);
    expect(recoveryCount).toBe(0);
    for(const prefix of ['hip_chain','dress','cloak_tail']){
      const values=Object.entries(peak).filter(([key])=>key.startsWith('bone/'+prefix)).map(([,v])=>v);
      expect(Math.max(...values)).toBeGreaterThan(0.001);
      expect(values.every(Number.isFinite)).toBe(true);
    }
    return;
  }
  expect(nodeCount).toBe(18);
  expect(recoveryCount).toBe(0);
  expect(rodError).toBeLessThan(.5);
  for(const part of ['hem','waist']) for(const side of ['L','R']){
    const d=peak[part+'_tip_'+side];
    expect(d).toBeGreaterThan(.001);
    expect(d).toBeLessThan(part==='hem'?11:3);
  }
});
