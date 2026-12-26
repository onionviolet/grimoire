import { Bone, BufferGeometry, Float32BufferAttribute, Group, Quaternion, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { bindNamedMotion, motionTextLimit, parseNamedMotion } from './forgeMotion';

const frame = (time: number) => ({
  format: 'skowt.cc pose', version: 1, character: 'Test rig', move: { name: 'Reach', time },
  joints: { 'wrist-L': [0, 0, 0, 1], hips: [0, 0, 0, 1] },
});
const first = frame(2), last = frame(5);

it('accepts a single pose, pretty-printed copies on new lines, or a JSON array', () => {
  const plain = { ...first, character: undefined, move: null };
  expect(parseNamedMotion(JSON.stringify(plain))).toEqual([plain]);
  const pair = [first, last];
  expect(parseNamedMotion(pair.map(value => JSON.stringify(value, null, 2)).join('\r\n'))).toEqual(pair);
  expect(parseNamedMotion(JSON.stringify(pair))).toEqual(pair);
});

it('rejects mixed, partial, malformed, unordered and oversized motion input as a whole', () => {
  for (const edit of [
    { character: 'Other' }, { character: undefined }, { move: null },
    { move: { name: 'Turn', time: 5 } }, { move: first.move }, { move: frame(1).move },
    { joints: { hips: first.joints.hips } }, { joints: { hips: first.joints.hips, head: first.joints.hips } },
    { hips: [0, 3, 0] }, { version: 0 },
  ]) {
    expect(parseNamedMotion(JSON.stringify([first, { ...last, ...edit }]))).toBeNull();
  }
  expect(parseNamedMotion('[]')).toBeNull();
  expect(parseNamedMotion(JSON.stringify(first) + '\n{')).toBeNull();
  expect(parseNamedMotion(JSON.stringify(Array.from({ length: 257 }, (_, i) => frame(i))))).toBeNull();
  expect(parseNamedMotion(' '.repeat(motionTextLimit) + '[]')).toBeNull();
});

it('uses source times, shortest-arc rotations and model-space hip offsets without drift on seek', () => {
  const root = new Group(), hips = new Bone(), wrist = new Bone();
  root.rotation.y = .3;
  hips.name = 'pelvis';
  hips.position.y = 2;
  wrist.name = 'hand_L';
  wrist.position.x = 1;
  wrist.rotation.y = .7;
  root.add(hips.add(wrist));
  root.updateMatrixWorld(true);
  const rest = wrist.getWorldQuaternion(new Quaternion());
  const originals = [hips, wrist].map(b => [b.position.toArray(), b.quaternion.toArray()]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([1, 2, 0], 3));
  geometry.setAttribute('skinIndex', new Float32BufferAttribute([0, 0, 0, 0], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0], 4));
  const gear = new SkinnedMesh(geometry);
  root.add(gear);
  root.updateMatrixWorld(true);
  gear.bind(new Skeleton([wrist]), gear.matrixWorld);
  const middle = { ...frame(3), hips: [.2, 0, 0],
    joints: { ...first.joints, hips: [0, 0, -Math.SQRT1_2, -Math.SQRT1_2] } };
  const frames = parseNamedMotion(JSON.stringify([first, middle, last, frame(6)]))!;
  const motion = bindNamedMotion(root, [wrist, hips], frames);
  for (const time of [2.5, 4, 2.5]) {
    motion.seek(time);
    expect(hips.position.x).toBeCloseTo(.2);
    expect(hips.rotation.z).toBeCloseTo(Math.PI / 4);
    expect(wrist.getWorldQuaternion(new Quaternion()).angleTo(rest)).toBeCloseTo(0);
    const vertex = gear.getVertexPosition(0, new Vector3());
    expect(vertex.x).toBeCloseTo(.2 + Math.SQRT1_2);
    expect(vertex.y).toBeCloseTo(2 + Math.SQRT1_2);
  }
  motion.seek(6);
  expect(hips.position.x).toBeCloseTo(0);
  motion.seek(3);
  expect(hips.position.x).toBeCloseTo(.4);
  motion.restore();
  expect([hips, wrist].map(b => [b.position.toArray(), b.quaternion.toArray()])).toEqual(originals);
  expect(gear.getVertexPosition(0, new Vector3()).distanceTo(new Vector3(1, 2, 0))).toBeCloseTo(0);
});
