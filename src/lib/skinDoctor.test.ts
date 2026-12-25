import { describe, expect, it } from 'vitest';
import { AnimationClip, Bone, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { inspectHeadRoll } from './skinDoctor';
import { selectMovementClips } from './movementMotion';

function fixture() {
  const mesh = new SkinnedMesh();
  const neck = new Bone(), head = new Bone();
  neck.name = 'neck_0';
  head.name = 'head';
  mesh.add(neck);
  neck.add(head);
  mesh.bind(new Skeleton([neck, head]));
  const track = (bone: Bone, angles: number[]) => new QuaternionKeyframeTrack(bone.name + '.quaternion', [0, 1, 2],
    angles.flatMap(deg => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), deg * Math.PI / 180).toArray()));
  const clip = new AnimationClip('lean', 2, [track(neck, [0, 0, 0]), track(head, [28, -6, 0])]);
  return { mesh, clip };
}

describe('Skin Doctor', () => {
  it('reduces roll either way without crossing neutral or mutating the cached animation', () => {
    const { mesh, clip } = fixture();
    const original = clip.tracks[1].values.slice();
    const result = inspectHeadRoll(mesh, clip, 10)!;
    expect(result.reading.peak).toBeCloseTo(28);
    expect(result.reading.corrected).toBeCloseTo(18);
    expect(inspectHeadRoll(mesh, result.preview, 0)?.reading.peak).toBeCloseTo(18);
    expect(clip.tracks[1].values).toEqual(original);
    expect(inspectHeadRoll(mesh, clip, 0)?.preview).toBe(clip);
    for (const offset of [4, 8]) {
      const [neck, head] = result.preview.tracks.map(t => new Quaternion().fromArray(t.values, offset));
      expect(neck.multiply(head).angleTo(new Quaternion())).toBeCloseTo(0);
    }
  });
  it('declines missing joints, invalid rotations and unsynchronized channels', () => {
    const { mesh, clip } = fixture();
    expect(inspectHeadRoll(mesh, clip, NaN)).toBeNull();
    clip.tracks[0].times[0] = 0.5;
    expect(inspectHeadRoll(mesh, clip, 10)).toBeNull();
    clip.tracks[0].times[0] = 0;
    clip.tracks[0].values[0] = NaN;
    expect(inspectHeadRoll(mesh, clip, 10)).toBeNull();
    clip.tracks.shift();
    expect(inspectHeadRoll(mesh, clip, 10)).toBeNull();
  });
  it('selects only the absolute lean companion for the requested hero', () => {
    const dir = 'models/heroes_staging/astro/';
    const paths = ['weapon_stand_idle', 'corner_lean_stand'].map(n => dir + 'clips/' + n + '.vnmclip_c');
    const lean = dir + 'clips/corner_lean_stand.vnmclip+non_additive.vnmclip_c';
    const find = () => new Map(selectMovementClips(paths, dir + 'astro.vmdl_c')).get('cornerLean');
    paths.push(lean.replace('astro', 'chessmaster'));
    expect(find()).toBeUndefined();
    paths.push(lean);
    expect(find()).toBe(lean);
  });
});
