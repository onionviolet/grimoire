import { Bone, Quaternion, QuaternionKeyframeTrack, SkinnedMesh, Vector3, type AnimationClip, type Object3D } from 'three';

export interface PoseReading {
  also?: import('../types/skinDoctor').Correction[];
  joint?: string;
  name: string;
  peak: number;
  corrected: number;
  frames: number;
  worst?: number;
  time?: number;
  joints?: import('./rigHealth').JointPeak[];
  weights?: { vertices: number; invalid: number };
  samples?: PoseReading[];
  inspect?: (sample: PoseReading) => void;
}

export interface PosePreview {
  also?: import('../types/skinDoctor').Correction[];
  joint?: string;
  limit: number;
  clip: string;
  report: (reading: PoseReading | null) => void;
}

// vpkmerge exports Source coordinates within the skeleton wrapper. Measure against
// inverse bind, never against the last animated frame of a cached viewer.
export function inspectHeadRoll(scene: Object3D, clip: AnimationClip, limit: number) {
  const head = scene.getObjectByName('head');
  if (!(head instanceof Bone) || head.parent?.name !== 'neck_0' || !Number.isFinite(limit)) return null;
  const meshes: SkinnedMesh[] = [];
  scene.traverse(node => { if (node instanceof SkinnedMesh) meshes.push(node); });
  const skeleton = meshes.find(mesh => mesh.skeleton.bones.includes(head))?.skeleton;
  const inverse = skeleton?.boneInverses[skeleton.bones.indexOf(head)];
  if (!inverse) return null;
  const bindSide = new Vector3(0, 1, 0).transformDirection(inverse);
  const chain: QuaternionKeyframeTrack[] = [];
  for (let bone: Object3D | null = head; bone instanceof Bone; bone = bone.parent) {
    const track = clip.tracks.find(t => t.name === bone.name + '.quaternion');
    if (!(track instanceof QuaternionKeyframeTrack) || track.getValueSize() !== 4) return null;
    chain.unshift(track);
  }
  const times = chain[0].times;
  // Do not guess at missing channels or resample an unrelated rig.
  if (!times.length || times.length > 4096 || chain.some(t => t.times.length !== times.length
    || t.times.some((time, i) => !Number.isFinite(time) || time !== times[i]))) return null;
  const max = Math.max(0, Math.min(limit, 15));
  const neck = chain.length - 2;
  const replacements = max ? chain.slice(neck).map(t => t.clone()) : [];
  const world = new Quaternion(), local = new Quaternion(), parent = new Quaternion();
  const side = new Vector3(), axis = new Vector3(), delta = new Quaternion();
  let peak = 0, corrected = 0, worst = 0;
  for (let i = 0; i < times.length; i++) {
    world.identity();
    for (const [index, track] of chain.entries()) {
      if (index === neck) parent.copy(world);
      local.fromArray(track.values, 4 * i);
      if (!(Math.abs(local.lengthSq() - 1) < 0.01)) return null;
      world.multiply(local.normalize());
    }
    side.copy(bindSide).applyQuaternion(world);
    const angle = Math.asin(Math.max(-1, Math.min(1, side.z)));
    if (!Number.isFinite(angle)) return null;
    if (Math.abs(angle) > peak) { peak = Math.abs(angle); worst = i; }
    if (!max) { corrected = peak; continue; }
    const amount = Math.sign(angle) * Math.min(Math.abs(angle), max * Math.PI / 180);
    // Rotate around the horizontal perpendicular to the head's side vector.
    axis.set(side.y, -side.x, 0);
    if (axis.lengthSq() < 1e-8) return null;
    axis.normalize();
    world.copy(parent);
    for (const [j, track] of replacements.entries()) {
      local.fromArray(track.values, 4 * i);
      delta.setFromAxisAngle(axis, -amount * (j === 0 ? 0.4 : 0.6));
      local.premultiply(parent.copy(world).invert().multiply(delta).multiply(world)).normalize();
      local.toArray(track.values, 4 * i);
      world.multiply(local);
    }
    const z = side.copy(bindSide).applyQuaternion(world).z;
    corrected = Math.max(corrected, Math.abs(Math.asin(Math.max(-1, Math.min(1, z)))));
  }
  const preview = max && peak ? clip.clone() : clip;
  if (preview !== clip) {
    replacements.forEach((t, j) => { preview.tracks[clip.tracks.indexOf(chain[neck + j])] = t; });
  }
  return { preview, reading: { name: clip.name, peak: peak * 180 / Math.PI, corrected: corrected * 180 / Math.PI, frames: times.length, worst, time: times[worst] } };
}
