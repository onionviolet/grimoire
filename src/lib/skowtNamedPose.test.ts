import { Bone, Group, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { mapPose, parseNamedPose, previewNamedPose } from './skowtNamedPose';

const data = { format: 'skowt.cc pose', version: 1, hips: [0, .1, 0],
  joints: { 'wrist-L': [0, 0, 0, 1], hips: [0, 0, .7071, .7071] } };

it('rejects invalid versions, unnormalized rotations and out-of-range hips', () => {
  for (const changed of [{ version: 2 }, { joints: { hips: [0, 0, 0, 0] } }, { hips: [3, 0, 0] }]) {
    expect(parseNamedPose(JSON.stringify({ ...data, ...changed }))).toBeNull();
  }
  expect(parseNamedPose(' '.repeat(65537))).toBeNull();
});

it('solves parent before child in model space and restores the original pose', () => {
  const root = new Group(), hips = new Bone(), wrist = new Bone();
  root.rotation.x = .45;
  hips.name = 'pelvis';
  hips.position.y = 2;
  wrist.name = 'hand_L';
  wrist.rotation.y = .8;
  hips.add(wrist);
  root.add(hips);
  const rest = wrist.getWorldQuaternion(new Quaternion());
  const pose = parseNamedPose(JSON.stringify(data))!;
  const mapped = mapPose(pose, [wrist, hips]);
  expect(mapped.size).toBe(2);
  const undo = previewNamedPose(root, pose, mapped);
  expect(wrist.getWorldQuaternion(new Quaternion()).angleTo(rest)).toBeCloseTo(0);
  expect(hips.position.y).toBeCloseTo(2.2);
  expect(hips.rotation.z).toBeCloseTo(Math.PI / 2);
  undo();
  expect(hips.position.distanceTo(new Vector3(0, 2, 0))).toBeCloseTo(0);
  expect(wrist.rotation.y).toBeCloseTo(.8);
  expect(hips.rotation.z).toBeCloseTo(0);
  expect(mapPose(pose, [hips, hips.clone()]).size).toBe(0);
});
