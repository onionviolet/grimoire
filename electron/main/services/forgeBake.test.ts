import { AnimationMixer, Bone, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { bindNamedMotion, parseNamedMotion } from '../../../src/lib/forgeMotion';
import { bakeMotion } from './forgeBake';
import { starterRig } from './forgeStarter';
import { inspectGlb } from './skinTemplate';

vi.mock('electron', () => ({ app: { getPath: () => process.cwd(), getAppPath: () => process.cwd() } }));
vi.mock('./dialogs', () => ({}));
vi.mock('./modMerger', () => ({}));
vi.mock('./modelAttachments', () => ({}));

const frame = (time: number, angle: number) => ({
    format: 'skowt.cc pose', version: 1, character: 'Synthetic', move: { name: 'Reach', time },
    hips: [.2 * angle, 0, 0], joints: {
        'wrist-L': [0, -Math.sin(.7 * angle), 0, -Math.cos(.7 * angle)],
        hips: [0, 0, Math.sin(angle), Math.cos(angle)],
    },
});
const frames = [frame(2, 0), frame(2.3, .7), frame(3, 1.1)];
const text = JSON.stringify(frames);
const payload = (bytes: Buffer) => bytes.subarray(28 + bytes.readUInt32LE(12));
const load = (bytes: Buffer) => new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');

it('appends a playable clip without changing prior animation, mesh streams, materials, joints or input', async () => {
    const source = starterRig();
    const once = bakeMotion(source, text);
    const twice = bakeMotion(once, text);
    const doc = inspectGlb(twice);
    expect(source.equals(starterRig())).toBe(true);
    expect(payload(once).subarray(0, payload(source).length).equals(payload(source))).toBe(true);
    expect(payload(twice).subarray(0, payload(once).length).equals(payload(once))).toBe(true);
    const original = inspectGlb(source);
    for (const key of ['nodes', 'skins', 'meshes', 'materials']) expect(doc[key]).toEqual(original[key]);
    expect(doc.animations![0]).toEqual(inspectGlb(once).animations![0]);
    const { scene, animations } = await load(twice);
    expect(animations.map(clip => clip.name)).toEqual(['Reach', 'Reach 2']);
    expect(animations[1].duration).toBeCloseTo(1);
    expect(animations[1].tracks).toHaveLength(3);
    const mixer = new AnimationMixer(scene);
    const action = mixer.clipAction(animations[1]).play();
    const preview = (await load(source)).scene;
    const bones = preview.getObjectsByProperty('isBone', true).filter((object): object is Bone => object instanceof Bone);
    const sampler = bindNamedMotion(preview, bones, parseNamedMotion(text)!);
    for (const time of [0, .17, .3, .561, 1, .22]) {
        sampler.seek(2 + time);
        action.time = time;
        mixer.update(0);
        scene.updateMatrixWorld(true);
        for (const name of ['pelvis', 'hand_L']) {
            const expected = preview.getObjectByName(name)!, actual = scene.getObjectByName(name)!;
            expect(actual.getWorldQuaternion(new Quaternion()).angleTo(expected.getWorldQuaternion(new Quaternion()))).toBeLessThan(.003);
            expect(actual.getWorldPosition(new Vector3()).distanceTo(expected.getWorldPosition(new Vector3()))).toBeLessThan(.001);
        }
        const mesh = scene.getObjectByName('Mannequin') as SkinnedMesh;
        const originalMesh = preview.getObjectByName('Mannequin') as SkinnedMesh;
        expect(mesh.getVertexPosition(0, new Vector3()).distanceTo(originalMesh.getVertexPosition(0, new Vector3()))).toBeLessThan(.001);
    }
    sampler.restore();
    mixer.stopAllAction();
    mixer.uncacheRoot(scene);
});

function edit(change: (doc: ReturnType<typeof inspectGlb>) => void) {
    const source = starterRig();
    const doc = inspectGlb(source);
    change(doc);
    const json = Buffer.from(JSON.stringify(doc));
    const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
    json.copy(padded);
    const result = Buffer.concat([source.subarray(0, 20), padded, source.subarray(20 + source.readUInt32LE(12))]);
    result.writeUInt32LE(result.length, 8);
    result.writeUInt32LE(padded.length, 12);
    return result;
}

it('rejects ambiguous or detached skeletons and malformed binary chunks', () => {
    for (const bytes of [
        edit(doc => { doc.nodes[1].name = 'pelvis'; }),
        edit(doc => { doc.nodes[0].children = [0]; }),
        edit(doc => { doc.nodes[0].children = []; }),
        edit(doc => { doc.nodes[0].scale = [1, 2, 1]; }),
        edit(doc => { doc.nodes[0].matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }),
        edit(doc => { doc.skins = []; }),
        edit(doc => { doc.meshes = [{ primitives: [] }]; }),
        edit(doc => { doc.accessors = []; }),
        edit(doc => { doc.buffers = [{ byteLength: 1 }]; }),
        starterRig().subarray(0, -4),
    ]) expect(() => bakeMotion(bytes, text)).toThrow();
});

it('preserves opaque embedded images and supports partial joint matches without loading textures', () => {
    const source = edit(doc => {
        doc.images = [{ uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' }];
        doc.textures = [{ source: 0 }];
        doc.extras = { author: 'Synthetic' };
    });
    const data = JSON.stringify(frames.map(f => ({ ...f, joints: { ...f.joints, unknown: [0, 0, 0, 1] } })));
    const out = inspectGlb(bakeMotion(source, data));
    const original = inspectGlb(source);
    expect(out.images).toEqual(original.images);
    expect(out.textures).toEqual(original.textures);
    expect(out.extras).toEqual(original.extras);
    expect(out.animations?.[0].channels).toHaveLength(3);
});

it('requires matching timed snapshots with distinct float32 keys and a bounded duration', () => {
    const source = starterRig();
    for (const input of [
        [frames[0]], [frames[0], frames[0]], [frames[0], frame(33, 1)],
        [frames[0], frame(3, 1), frame(3.000000001, .5)],
        frames.map(f => ({ ...f, joints: { unknown: [0, 0, 0, 1] } })),
        frames.map(f => ({ ...f, joints: { ...f.joints, pelvis: [0, 0, 0, 1] } })),
    ]) expect(() => bakeMotion(source, JSON.stringify(input))).toThrow();
});
