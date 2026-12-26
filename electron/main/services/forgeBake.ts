import { Bone, Group, Matrix4, Object3D, PropertyBinding, Quaternion } from 'three';
import { z } from 'zod/v4';
import { bindNamedMotion, parseNamedMotion } from '../../../src/lib/forgeMotion';
import { mapPose, type NamedPose } from '../../../src/lib/skowtNamedPose';
import { inspectGlb } from './skinTemplate';

const index = z.number().int().nonnegative();
const xyz = z.array(z.number()).length(3);
const graph = z.looseObject({
    asset: z.looseObject({ version: z.literal('2.0') }),
    scene: index.optional(),
    scenes: z.array(z.looseObject({ nodes: z.array(index).optional() })),
    nodes: z.array(z.looseObject({
        name: z.string().optional(), children: z.array(index).optional(), mesh: index.optional(), skin: index.optional(),
        translation: xyz.optional(), rotation: z.array(z.number()).length(4).optional(), scale: xyz.optional(),
        matrix: z.array(z.number()).length(16).optional(),
    })),
    meshes: z.array(z.looseObject({
        primitives: z.array(z.looseObject({ attributes: z.record(z.string(), index) })).min(1),
    })),
    skins: z.array(z.looseObject({ joints: z.array(index).min(1) })),
    animations: z.array(z.looseObject({ name: z.string().optional() })).optional(),
    buffers: z.array(z.looseObject({ byteLength: index, uri: z.never().optional() })).length(1),
    bufferViews: z.array(z.unknown()), accessors: z.array(z.unknown()),
});

// Reconstruct only the active skeleton and its ancestors. No renderer, image
// decoder or mesh decompression is involved in writing animation channels.
function armature(doc: z.infer<typeof graph>, pose: NamedPose, samples: number) {
    const parents = new Map<number, number>();
    const skins = new Set<number>();
    const meshes = new Set<number>();
    const names = new Map<string, number>();
    function visit(id: number, parent: number, depth: number) {
        const node = doc.nodes[id];
        if (!node || depth > 128 || parents.has(id)) throw new Error('skeleton');
        parents.set(id, parent);
        const name = PropertyBinding.sanitizeNodeName(node.name ?? '');
        names.set(name, (names.get(name) ?? 0) + 1);
        if (node.skin !== undefined) {
            if (node.mesh === undefined || !doc.meshes[node.mesh] || !doc.skins[node.skin]) throw new Error('skeleton');
            meshes.add(node.mesh);
            skins.add(node.skin);
        }
        for (const child of node.children ?? []) visit(child, id, depth + 1);
    }
    for (const id of doc.scenes[doc.scene ?? 0]?.nodes ?? []) visit(id, -1, 0);
    for (const id of meshes) {
        for (const { attributes } of doc.meshes[id].primitives) {
            for (const key of ['POSITION', 'JOINTS_0', 'WEIGHTS_0']) {
                if (!doc.accessors[attributes[key]]) throw new Error('skeleton');
            }
        }
    }
    const joints = new Set<number>();
    for (const id of skins) {
        const list = doc.skins[id].joints;
        if (new Set(list).size !== list.length) throw new Error('skeleton');
        for (const joint of list) {
            if (!parents.has(joint)) throw new Error('skeleton');
            joints.add(joint);
        }
    }
    const root = new Group();
    const objects = new Map<number, Object3D>();
    const ids = new Map<Bone, number>();
    function build(id: number): Object3D {
        if (id === -1) return root;
        const built = objects.get(id);
        if (built) return built;
        const node = doc.nodes[id];
        const object = joints.has(id) ? new Bone() : new Group();
        object.name = PropertyBinding.sanitizeNodeName(node.name ?? '');
        if (node.matrix) {
            if (node.translation || node.rotation || node.scale) throw new Error('skeleton');
            const matrix = new Matrix4().fromArray(node.matrix);
            matrix.decompose(object.position, object.quaternion, object.scale);
            object.updateMatrix();
            if (matrix.elements.some((v, i) => Math.abs(v - object.matrix.elements[i]) > 1e-5)) throw new Error('skeleton');
        } else {
            if (node.translation) object.position.fromArray(node.translation);
            if (node.rotation) object.quaternion.fromArray(node.rotation);
            if (node.scale) object.scale.fromArray(node.scale);
        }
        const { x, y, z } = object.scale;
        if (!(x > 0 && Math.abs(y / x - 1) < 1e-5 && Math.abs(z / x - 1) < 1e-5 &&
            Math.abs(object.quaternion.length() - 1) < 1e-4)) throw new Error('skeleton');
        build(parents.get(id)!).add(object);
        objects.set(id, object);
        if (object instanceof Bone) ids.set(object, id);
        return object;
    }
    for (const id of joints) build(id);
    const bones = [...ids.keys()];
    const mapped = mapPose(pose, bones);
    if (!mapped.size) throw new Error('joints');
    // The preview can omit ambiguous names. A saved clip must not silently
    // drop a requested joint when two nodes or aliases claim the same track.
    const remaining = { ...pose.joints };
    for (const key of mapped.values()) delete remaining[key];
    const unique = new Map(bones.map(bone => [bone.name, bone]));
    if (mapPose({ ...pose, joints: remaining }, [...unique.values()]).size) throw new Error('joints');
    let work = objects.size;
    for (const bone of mapped.keys()) {
        if (names.get(bone.name) !== 1 || doc.nodes[ids.get(bone)!].matrix) throw new Error('skeleton');
        bone.traverseAncestors(() => { work++; });
    }
    if (work * samples > 3_000_000) throw new Error('motion');
    return { root, bones, mapped, ids };
}

// Include each authored time and subdivide between keys. Interpolating just
// the local endpoints would lose the model-space path of a counter-rotating child.
function schedule(frames: NamedPose[]) {
    const start = frames[0].move!.time;
    if (frames.at(-1)!.move!.time - start > 30) throw new Error('motion');
    const seconds = [0];
    for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1].move!.time, b = frames[i].move!.time;
        const steps = Math.max(4, Math.ceil((b - a) * 30));
        for (let step = 1; step <= steps; step++) {
            const time = Math.fround((a - start) + (b - a) * step / steps);
            if (time <= seconds.at(-1)!) throw new Error('motion');
            seconds.push(time);
        }
    }
    return new Float32Array(seconds);
}

const limit = 128 * 1024 * 1024;

export function bakeMotion(input: Buffer, text: string): Buffer {
    const frames = parseNamedMotion(text);
    if (!frames || frames.length < 2) throw new Error('motion');
    if (input.length > limit) throw new Error('file');
    const doc = graph.parse(inspectGlb(input));
    const bin = 20 + input.readUInt32LE(12);
    const original = input.subarray(bin + 8);
    const padding = original.length - doc.buffers[0].byteLength;
    if (bin % 4 || input.toString('ascii', bin + 4, bin + 8) !== 'BIN\0' ||
        input.readUInt32LE(bin) !== original.length || original.length % 4 || padding < 0 || padding > 3) throw new Error('glb');

    const times = schedule(frames);
    const { root, bones, mapped, ids } = armature(doc, frames[0], times.length);
    const motion = bindNamedMotion(root, bones, frames);
    const tracks = Array.from(mapped, ([bone, key]) => ({
        bone, node: ids.get(bone)!, previous: new Quaternion(), rotations: new Float32Array(times.length * 4),
        positions: key === 'hips' && frames.some(frame => frame.hips) ? new Float32Array(times.length * 3) : undefined,
    }));
    const move = frames[0].move!;
    times.forEach((time, i) => {
        motion.seek(move.time + time);
        for (const { bone, previous, rotations, positions } of tracks) {
            const q = bone.quaternion;
            const sign = previous.dot(q) < 0 ? -1 : 1;
            previous.set(sign * q.x, sign * q.y, sign * q.z, sign * q.w).toArray(rotations, 4 * i);
            if (positions) bone.position.toArray(positions, 3 * i);
        }
    });

    const parts = [original];
    let length = original.length;
    function append(values: Float32Array, type: 'SCALAR' | 'VEC4' | 'VEC3') {
        if (!values.every(Number.isFinite)) throw new Error('motion');
        const bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: values.byteLength }) - 1;
        parts.push(Buffer.from(values.buffer, values.byteOffset, values.byteLength));
        length += values.byteLength;
        const bounds = type === 'SCALAR' ? { min: [0], max: [times.at(-1)!] } : {};
        return doc.accessors.push({ bufferView, type, count: times.length, componentType: 5126, ...bounds }) - 1;
    }
    const clock = append(times, 'SCALAR');
    const samplers: object[] = [], channels: object[] = [];
    function channel(node: number, path: 'rotation' | 'translation', values: Float32Array) {
        const output = append(values, path === 'rotation' ? 'VEC4' : 'VEC3');
        const sampler = samplers.push({ input: clock, output, interpolation: 'LINEAR' }) - 1;
        channels.push({ sampler, target: { node, path } });
    }
    for (const { node, rotations, positions } of tracks) {
        channel(node, 'rotation', rotations);
        if (positions) channel(node, 'translation', positions);
    }
    const animations = doc.animations ??= [];
    const names = new Set(animations.map(animation => animation.name));
    let name = move.name;
    for (let i = 2; names.has(name); i++) name = move.name + ' ' + i;
    animations.push({ name, channels, samplers });
    doc.buffers[0].byteLength = length;
    const json = Buffer.from(JSON.stringify(doc));
    const padded = Math.ceil(json.length / 4) * 4;
    if (padded > 16_000_000 || padded + 28 + length > limit) throw new Error('file');
    const header = Buffer.alloc(padded + 28, 32);
    input.copy(header, 0, 0, 20);
    header.writeUInt32LE(header.length + length, 8);
    header.writeUInt32LE(padded, 12);
    json.copy(header, 20);
    header.writeUInt32LE(length, padded + 20);
    header.write('BIN\0', padded + 24);
    return Buffer.concat([header, ...parts]);
}
