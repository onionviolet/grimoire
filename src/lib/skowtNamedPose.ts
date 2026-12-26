import { Bone, Object3D, Quaternion, Vector3 } from 'three';
import { z } from 'zod/v4';

const axis = z.number().min(-1).max(1);
const rotation = z.tuple([axis, axis, axis, axis]).refine(v => Math.abs(Math.hypot(...v) - 1) < .02);
const joint = z.string().regex(/^[a-zA-Z0-9-]{1,32}$/);
const position = z.number().min(-2).max(2);
const schema = z.object({
  format: z.literal('skowt.cc pose'),
  version: z.literal(1),
  character: z.string().max(160).optional(),
  move: z.object({ name: z.string().max(160), time: z.number().min(0).max(3600) }).nullish(),
  joints: z.record(joint, rotation),
  hips: z.tuple([position, position, position]).optional(),
  face: z.record(joint, z.number().min(0).max(1)).optional(),
});
export type NamedPose = z.infer<typeof schema>;

export function parseNamedPose(text: string): NamedPose | null {
  if (text.length > 65536 || new TextEncoder().encode(text).length > 65536) return null;
  try {
    const pose = schema.parse(JSON.parse(text));
    const count = Object.keys(pose.joints).length;
    return count > 0 && count <= 256 ? pose : null;
  } catch { return null; }
}

const center = new Map([['hips', 'pelvis'], ['spine', 'spine_1'], ['chest', 'spine_3'], ['neck', 'neck_0']]);
const sides = new Map([['clavicle', 'clavicle'], ['shoulder', 'arm_upper'], ['elbow', 'arm_lower'],
  ['wrist', 'hand'], ['hip', 'leg_upper'], ['knee', 'leg_lower'], ['ankle', 'ankle']]);

function alias(name: string) {
  const finger = /^(thumb|index|middle|ring|pinky)-([123])-([LR])$/.exec(name);
  if (finger) return 'finger_' + finger[1] + '_' + (Number(finger[2]) - 1) + '_' + finger[3];
  const side = /^(\w+)-([LR])$/.exec(name);
  if (side && sides.has(side[1])) return sides.get(side[1]) + '_' + side[2];
  return center.get(name);
}

export function mapPose(pose: NamedPose, bones: Bone[]) {
  const names = new Map<string, Bone | null>();
  for (const bone of bones) names.set(bone.name, names.has(bone.name) ? null : bone);
  const mapped = new Map<Bone, string>();
  for (const name of Object.keys(pose.joints)) {
    const key = names.has(name) ? name : alias(name);
    const bone = key && names.get(key);
    if (bone && !mapped.has(bone) && !name.startsWith('chain-')) mapped.set(bone, name);
  }
  return mapped;
}

// Pose files carry model-space deltas. Snapshot the whole rest pose before
// changing a parent, then solve the corresponding local rotations top down.
export function previewNamedPose(root: Object3D, pose: NamedPose, mapped: Map<Bone, string>) {
  root.updateMatrixWorld(true);
  const rest = new Map<Bone, Quaternion>();
  const undo: (() => void)[] = [];
  const basis = root.getWorldQuaternion(new Quaternion());
  for (const bone of mapped.keys()) rest.set(bone, bone.getWorldQuaternion(new Quaternion()));
  root.traverse(node => {
    if (!(node instanceof Bone) || !node.parent) return;
    const key = mapped.get(node);
    const original = rest.get(node);
    if (!key || !original) return;
    const q = node.quaternion.clone(), p = node.position.clone();
    undo.push(() => { node.quaternion.copy(q); node.position.copy(p); });
    const parent = node.parent.getWorldQuaternion(new Quaternion());
    const delta = new Quaternion().fromArray(pose.joints[key]).normalize();
    node.quaternion.copy(parent.invert()).multiply(basis).multiply(delta)
      .multiply(basis.clone().invert()).multiply(original).normalize();
    if (key === 'hips' && pose.hips) {
      const hip = root.worldToLocal(node.getWorldPosition(new Vector3()));
      if (hip.y > .05) {
        hip.addScaledVector(new Vector3().fromArray(pose.hips), hip.y);
        node.position.copy(node.parent.worldToLocal(root.localToWorld(hip)));
      }
    }
  });
  root.updateMatrixWorld(true);
  return () => { undo.forEach(restore => restore()); root.updateMatrixWorld(true); };
}
