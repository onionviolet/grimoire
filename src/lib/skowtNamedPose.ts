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

// Each sample uses the same model-space rest transforms, including after a
// backwards seek. Resolve parents first, even when the file lists children first.
export function bindNamedPose(root: Object3D, mapped: Map<Bone, string>) {
  root.updateMatrixWorld(true);
  const basis = root.getWorldQuaternion(new Quaternion());
  const inverse = basis.clone().invert();
  const joints: {
    bone: Bone; parent: Object3D; key: string; position: Vector3; rotation: Quaternion;
    rest: Quaternion; hip?: Vector3;
  }[] = [];
  root.traverse(bone => {
    if (!(bone instanceof Bone) || !bone.parent) return;
    const key = mapped.get(bone);
    if (!key) return;
    joints.push({
      bone, parent: bone.parent, key, position: bone.position.clone(), rotation: bone.quaternion.clone(),
      rest: bone.getWorldQuaternion(new Quaternion()).premultiply(inverse),
      hip: key === 'hips' ? root.worldToLocal(bone.getWorldPosition(new Vector3())) : undefined,
    });
  });
  const delta = new Quaternion(), next = new Quaternion(), parentRotation = new Quaternion();
  const offset = new Vector3(), target = new Vector3();
  const origin = [0, 0, 0];
  return {
    sample(a: NamedPose, b = a, weight = 0) {
      for (const { bone, parent, key, rest, hip, position } of joints) {
        delta.fromArray(a.joints[key]).normalize();
        if (weight) delta.slerp(next.fromArray(b.joints[key]).normalize(), weight);
        parent.getWorldQuaternion(parentRotation);
        bone.quaternion.copy(parentRotation.invert()).multiply(basis).multiply(delta).multiply(rest).normalize();
        if (hip) bone.position.copy(position);
        if (hip && hip.y > .05 && (a.hips || b.hips)) {
          offset.fromArray(a.hips ?? origin).lerp(target.fromArray(b.hips ?? origin), weight);
          target.copy(hip).addScaledVector(offset, hip.y);
          bone.position.copy(parent.worldToLocal(root.localToWorld(target)));
        }
      }
      root.updateMatrixWorld(true);
    },
    restore() {
      for (const { bone, rotation, position } of joints) {
        bone.quaternion.copy(rotation);
        bone.position.copy(position);
      }
      root.updateMatrixWorld(true);
    },
  };
}

export function previewNamedPose(root: Object3D, pose: NamedPose, mapped: Map<Bone, string>) {
  const binding = bindNamedPose(root, mapped);
  binding.sample(pose);
  return binding.restore;
}
