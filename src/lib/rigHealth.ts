import { Bone, Quaternion, QuaternionKeyframeTrack, SkinnedMesh, type AnimationClip, type Object3D } from 'three';

export interface JointPeak {
  joint: string;
  rest: Quaternion;
  angle: number;
  frame: number;
  time: number;
}

// Use local rest rotations reconstructed from the inverse bind matrices. The
// scene may already be playing any other frame when the scan runs.
export function jointPeaks(scene: Object3D, clip: AnimationClip): JointPeak[] {
  const peaks: JointPeak[] = [];
  const tracks = new Map(clip.tracks.map(t => [t.name, t]));
  const seen = new Set<string>();
  scene.traverse(mesh => {
    if (!(mesh instanceof SkinnedMesh)) return;
    const { bones, boneInverses } = mesh.skeleton;
    bones.forEach((bone, index) => {
      if (!/^(spine_[0-3]|(?:clavicle|hand|arm_upper|arm_lower|leg_upper|leg_lower|ankle)_[LR])$/.test(bone.name)
          || seen.has(bone.name) || !(bone.parent instanceof Bone)) return;
      const track = tracks.get(bone.name + '.quaternion');
      if (!(track instanceof QuaternionKeyframeTrack) || track.getValueSize() !== 4 || track.times.length > 4096) return;
      const parent = boneInverses[bones.indexOf(bone.parent)];
      if (!parent || !boneInverses[index]) return;
      const local = boneInverses[index].clone().invert().premultiply(parent);
      const rest = new Quaternion().setFromRotationMatrix(local.extractRotation(local)).normalize();
      const q = new Quaternion();
      let angle = -1, frame = 0;
      for (let i = 0; i < track.times.length; i++) {
        q.fromArray(track.values, 4 * i);
        if (!Number.isFinite(track.times[i]) || !(Math.abs(q.lengthSq() - 1) < 0.01)) return;
        const degrees = q.normalize().angleTo(rest) * 180 / Math.PI;
        if (degrees > angle) { angle = degrees; frame = i; }
      }
      if (angle >= 0) {
        peaks.push({ joint: bone.name, rest, angle, frame, time: track.times[frame] });
        seen.add(bone.name);
      }
    });
  });
  return peaks.sort((a,b) => b.angle - a.angle);
}

export function relaxJoint(clip: AnimationClip, joint: JointPeak, limit: number) {
  const preview = clip.clone();
  const track = preview.tracks.find(t => t.name === joint.joint + '.quaternion');
  if (!(track instanceof QuaternionKeyframeTrack) || !Number.isFinite(limit) || joint.angle >= 179.95) return null;
  const amount = joint.angle > 0 ? Math.min(1, Math.max(0, Math.min(15, limit)) / joint.angle) : 0;
  const q = new Quaternion(), previous = new Quaternion();
  for (let i = 0; i < track.times.length; i++) {
    q.fromArray(track.values, i * 4).normalize();
    if (q.dot(joint.rest) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    if (i && q.dot(previous) < 0) return null;
    previous.copy(q);
    q.slerp(joint.rest, amount).normalize().toArray(track.values, i * 4);
  }
  return { preview, reading: { name: clip.name, joint: joint.joint, peak: joint.angle,
    corrected: joint.angle * (1 - amount), frames: track.times.length, worst: joint.frame, time: joint.time } };
}

export function inspectWeights(scene: Object3D) {
  let vertices = 0, invalid = 0;
  const checked = new Set<string>();
  scene.traverse(mesh => {
    if (!(mesh instanceof SkinnedMesh) || checked.has(mesh.geometry.uuid)) return;
    checked.add(mesh.geometry.uuid);
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    if (!position) return;
    vertices += position.count;
    if (!skinIndex || !skinWeight || skinIndex.count !== position.count || skinWeight.count !== position.count
      || skinIndex.itemSize !== 4 || skinWeight.itemSize !== 4) { invalid += position.count; return; }
    for (let i = 0; i < position.count; i++) {
      let total = 0, broken = false;
      for (let j = 0; j < 4; j++) {
        const w = skinWeight.getComponent(i, j), id = skinIndex.getComponent(i, j);
        if (w < 0 || (w > 0 && (!Number.isInteger(id) || !mesh.skeleton.bones[id]))) broken = true;
        total += w;
      }
      if (broken || !(Math.abs(total - 1) <= 0.02)) invalid++;
    }
  });
  return { vertices, invalid };
}
