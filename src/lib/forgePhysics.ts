import * as T from 'three';

export const defaultMotion = { hair: 65, accessory: 40, skirt: 40, stiffness: 55, damping: 50, wind: 20, collision: true };
export type Motion = typeof defaultMotion;

export function stepSpring(s: { x: number; v: number }, force: number, dt: number, m: Motion) {
  const k = 22 + m.stiffness * 1.6;
  s.v += dt * (force - k * s.x - (2 + m.damping * 0.21) * s.v);
  s.x = T.MathUtils.clamp(s.x + dt * s.v, -0.45, 0.45);
}

// The native wardrobe GLB has no skirt joints. Find the welded skirt island
// by the same topology as wardrobe.py, leaving the blouse and UV seams alone.
function skirtIsland(root: T.Object3D, mark?: (p:T.Vector3)=>void) {
  let cloth: T.Mesh | undefined;
  root.traverse(o => {
    if (o instanceof T.Mesh && o.material?.name === 'cloth.vmat') cloth = o;
  });
  const geometry = cloth?.geometry;
  const attr = geometry?.getAttribute('position');
  const index = geometry?.index;
  if (!attr || !index || index.count > 900000 || attr.count > 300000) return;
  const parent = new Map<number, number>();
  const welded = new Map<string, number>();
  const find = (i: number) => {
    while (parent.has(i)) i = parent.get(i)!;
    return i;
  };
  const ids = new Set<number>();
  for (let i = 0; i < index.count; i++) {
    const id = index.getX(i);
    const key = [attr.getX(id), attr.getY(id), attr.getZ(id)].map(x => Math.round(x * 1000)).join(',');
    if (!ids.has(id)) {
      ids.add(id);
      const twin = welded.get(key);
      if (twin !== undefined) parent.set(id, twin);
      else welded.set(key, id);
    }
    const a = find(id), b = find(index.getX(i - i % 3));
    if (a !== b) parent.set(a, b);
  }
  const counts = new Map<number,number>();
  for (let i = 0; i < index.count; i++) {
    const k = find(index.getX(i));
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const skirt = [...ids].filter(i => counts.get(find(i)) === 4572 * 3);
  if (!skirt.length) return;
  const skin = cloth instanceof T.SkinnedMesh ? cloth : undefined;
  const legs = ['L','R'].flatMap(side => {
    const hip = root.getObjectByName('leg_upper_' + side);
    const knee = root.getObjectByName('leg_lower_' + side);
    return hip && knee ? [{ hip, knee, line: new T.Line3() }] : [];
  });
  const point = new T.Vector3(), closest = new T.Vector3(), delta = new T.Vector3();
  const blend = new T.Matrix4(), joint = new T.Matrix4();
  const saved = attr.clone();
  const hem = skirt.map(i => ({ i, weight: T.MathUtils.clamp((57 - attr.getZ(i)) / 12, 0, 1) ** 2 }));
  return (angle: number, collide = false) => {
    let contacts = 0;
    if (skin && collide) {
      root.updateMatrixWorld(true);
      skin.skeleton.update();
      for (const { hip, knee, line } of legs) {
        hip.getWorldPosition(line.start);
        knee.getWorldPosition(line.end);
      }
    }
    for (const { i, weight } of hem) {
      const x = saved.getX(i), y = saved.getY(i);
      const a = angle * weight;
      attr.setXYZ(i, x + a * 6, y * (1 + Math.abs(a) * 0.18), saved.getZ(i) + a * x * 0.55);
      if (!skin?.skeleton.boneMatrices || !collide || weight < 0.01) continue;
      // Project the posed point out of tapered thigh capsules, then invert
      // its own four-bone skinning matrix for a local preview displacement.
      const { skinIndex, skinWeight } = geometry.attributes;
      blend.elements.fill(0);
      for (let k=0;k<4;k++) {
        const w = skinWeight.getComponent(i,k);
        if (!w) continue;
        joint.fromArray(skin.skeleton.boneMatrices, 16 * skinIndex.getComponent(i,k));
        for (let j=0;j<16;j++) blend.elements[j] += joint.elements[j] * w;
      }
      blend.multiply(skin.bindMatrix).premultiply(skin.bindMatrixInverse).premultiply(skin.matrixWorld);
      point.fromBufferAttribute(attr,i).applyMatrix4(blend);
      let moved = false;
      for (const { line } of legs) {
        const t = line.closestPointToPointParameter(point,true);
        if (!Number.isFinite(t)) continue;
        line.at(t,closest);
        delta.subVectors(point,closest);
        const radius = line.distance() * (0.246 - 0.09 * t);
        if (delta.lengthSq() < radius * radius && delta.lengthSq() > 1e-10) {
          point.copy(closest).add(delta.setLength(radius));
          moved = true;
        }
      }
      if (moved && Math.abs(blend.determinant()) > 1e-12) {
        mark?.(point);
        point.applyMatrix4(blend.invert());
        attr.setXYZ(i,point.x,point.y,point.z);
        contacts++;
      }
    }
    attr.needsUpdate = true;
    return contacts;
  };
}

// Check posed vertices, including skinning, in accessory-local coordinates.
// This is a proximity warning, not a closed-volume or triangle intersection test.
export function accessoryContacts(root:T.Object3D,charm:T.Mesh,shape:string) {
  const inverse=charm.matrixWorld.clone().invert();
  const point=new T.Vector3();
  let hits=0, samples=0;
  root.traverse(o=>{
    if (!(o instanceof T.Mesh) || !o.visible || !o.geometry.attributes.position) return;
    const count=o.geometry.attributes.position.count;
    const matrix=inverse.clone().multiply(o.matrixWorld);
    for (let i=0;i<count;i+=Math.max(1,Math.ceil(count/12000))) {
      o.getVertexPosition(i,point).applyMatrix4(matrix);
      samples++;
      const {x,y,z}=point;
      const inside=shape==='halo' ? (Math.hypot(x,y)-1)**2+z*z<=.13**2 :
        shape==='gem' ? Math.abs(x)+Math.abs(y)+Math.abs(z)<=1 : point.lengthSq()<=1;
      if (inside) hits++;
    }
  });
  return {hits,samples};
}

export function secondaryMotion(root: T.Object3D, m: Motion, response = 0, mark?: (p:T.Vector3)=>void, follow = 0) {
  const bones = root.getObjectsByProperty('isBone', true);
  const head = bones.find(b => /^head$/i.test(b.name));
  const chest = bones.find(b => /^spine_3$/i.test(b.name));
  const breath = bones.filter(b => /^(rt|lf)_breath$/i.test(b.name));
  const torso = chest ?? bones.find(b => /^(spine2|cat_spine_2|inner_cog_scale)$/i.test(b.name));
  const soft = (breath.length ? breath : torso ? [torso] : []).map(b=>({b,scale:b.scale.clone()}));
  const lean = {x:0,v:0};
  const neutral = torso?.quaternion.clone();
  const bounce = {x:0,v:0};
  const joints = bones.filter(b => /^(hair|ribbon|ponytail|scarf|necktie|gun_strap|cloak_tail_[abc]|dress[A-Z]|tail|skirt|cape|earring|cat_tail|cat_ear|ear|tassel)[_.0-9]/i.test(b.name))
    .map(b => ({ b, q: b.quaternion.clone(), spring: { x: 0, v: 0 },
      gain: (/^(hair|ponytail)/i.test(b.name) ? m.hair : /^(skirt|cape)/i.test(b.name) ? m.skirt : m.accessory) / 100 }));
  const hem = skirtIsland(root,mark);
  const cloth = { x: 0, v: 0 };
  const origin = root.quaternion.clone();
  const point = new T.Vector3(), shoulder = new T.Vector3(), anchor = new T.Vector3();
  const up = new T.Vector3(0, 1, 0);
  let time = 0;
  function restore() {
    root.quaternion.copy(origin);
    if (follow && torso && neutral) torso.quaternion.copy(neutral);
    for (const {b,scale} of soft) b.scale.copy(scale);
    for (const j of joints) j.b.quaternion.copy(j.q);
  }
  return {
    count: joints.length + (response ? soft.length : 0) + (follow && torso && (!response || breath.length) ? 1 : 0), skirt: !!hem, restore,
    reset() { restore(); hem?.(0); },
    step(dt: number) {
      time += dt;
      const turn = Math.sin(time * 3.6);
      root.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(up, turn * 0.55));
      const force = turn * 12 + m.wind * (0.1 + 0.08 * Math.sin(time * 5));
      if (follow && torso) {
        stepSpring(lean,-turn*7*follow/100,dt,m);
        torso.rotateX(T.MathUtils.clamp(lean.x,-.1,.1));
      }
      if (response) {
        stepSpring(bounce, Math.sin(time*2.4)*8 + turn*3,dt,m);
        const swell = bounce.x * response / 100 * (breath.length ? 1 : .24);
        for (const {b} of soft) {
          b.scale.y *= 1 + swell;
          b.scale.z *= 1 - swell*.35;
        }
      }
      stepSpring(cloth, -force, dt, m);
      let contacts = hem?.(cloth.x * m.skirt / 100, m.collision) ?? 0;
      const radius = chest && head ? chest.getWorldPosition(shoulder).distanceTo(head.getWorldPosition(anchor)) * 0.67 : 0;
      for (const { b, spring, gain } of joints) {
        stepSpring(spring, force * gain, dt, m);
        b.rotateZ(spring.x);
        const child = b.children.find(c => c instanceof T.Bone);
        if (gain && m.collision && radius && child && /^hair/i.test(b.name)) {
          child.getWorldPosition(point);
          if (point.distanceTo(shoulder) < radius) {
            mark?.(point);
            const target = point.clone().sub(shoulder).setLength(radius).add(shoulder);
            const from = b.worldToLocal(point).normalize();
            const to = b.worldToLocal(target).normalize();
            b.quaternion.multiply(new T.Quaternion().setFromUnitVectors(from, to));
            contacts++;
          }
        }
      }
      return { contacts, hemAngle: cloth.x * m.skirt / 100 };
    },
  };
}
