import { Matrix4, Quaternion, SphereGeometry, Vector3 } from 'three';

type Point = [number, number, number];
type Joint = { name: string; translation: Point; children?: number[] };

// A deliberately simple articulated starting shape. Geometry and inverse binds
// are both generated in the same Y-up model space, in metres.
export function starterRig() {
    const nodes: Joint[] = [];
    const points: Vector3[] = [];
    function joint(name: string, position: Point, parent?: number) {
        const index = nodes.length;
        const point = new Vector3(...position);
        points.push(point);
        const translation = point.clone();
        if (parent !== undefined) {
            (nodes[parent].children ??= []).push(index);
            translation.sub(points[parent]);
        }
        nodes.push({ name, translation: translation.toArray() });
        return index;
    }

    const positions: number[] = [], normals: number[] = [], joints: number[] = [], weights: number[] = [];
    const triangles: number[] = [], colors: number[] = [];
    const pearl: Point = [.61, .73, .84], graphite: Point = [.065, .105, .16], teal: Point = [.08, .54, .60];
    const unit = new SphereGeometry(1, 24, 20);
    const y = new Vector3(0, 1, 0);
    const min = new Vector3(Infinity, Infinity, Infinity), max = min.clone().negate();
    function segment(bone: number, a: Point, b: Point, width: number, depth: number, color: Point) {
        const start = new Vector3(...a), end = new Vector3(...b);
        const middle = start.clone().lerp(end, .5);
        const direction = end.sub(start);
        const half = direction.length() / 2;
        const turn = new Quaternion().setFromUnitVectors(y, direction.normalize());
        const offset = positions.length / 3;
        const source = unit.getAttribute('position');
        for (let i = 0; i < source.count; i++) {
            const u = new Vector3().fromBufferAttribute(source, i);
            const p = new Vector3(u.x * width, u.y * half, u.z * depth).applyQuaternion(turn).add(middle);
            min.min(p);
            max.max(p);
            positions.push(...p.toArray());
            normals.push(...new Vector3(u.x / width, u.y / half, u.z / depth).normalize().applyQuaternion(turn).toArray());
            colors.push(...color);
            joints.push(bone, 0, 0, 0);
            weights.push(1, 0, 0, 0);
        }
        for (const i of unit.index!.array) triangles.push(offset + i);
    }
    const hips = joint('pelvis', [0, .91, 0]);
    const spine = joint('spine_1', [0, 1.02, 0], hips);
    const chest = joint('spine_3', [0, 1.23, 0], spine);
    const neck = joint('neck_0', [0, 1.46, 0], chest);
    const head = joint('head', [0, 1.535, 0], neck);
    segment(hips, [0,.794,0], [0,1.055,0], .16, .122, graphite);
    segment(spine, [0,.93,0], [0,1.29,0], .135, .106, teal);
    segment(chest, [0,1.117,0], [0,1.483,0], .19, .119, pearl);
    segment(neck, [0,1.39,0], [0,1.59,0], .065, .068, graphite);
    segment(head, [0,1.495,.01], [0,1.76,.01], .101, .11, pearl);
    segment(head, [0,1.582,.077], [0,1.66,.077], .093, .057, graphite);
    for (const side of ['L','R']) {
        const s = side === 'L' ? 1 : -1;
        const collar = joint('clavicle_' + side, [.06*s,1.388,0], chest);
        const shoulder = joint('arm_upper_' + side, [.195*s,1.396,0], collar);
        const elbow = joint('arm_lower_' + side, [.342*s,1.157,-.01], shoulder);
        const wrist = joint('hand_' + side, [.467*s,.937,.027], elbow);
        const hip = joint('leg_upper_' + side, [.091*s,.898,0], hips);
        const knee = joint('leg_lower_' + side, [.102*s,.478,.022], hip);
        const ankle = joint('ankle_' + side, [.11*s,.089,0], knee);
        segment(collar,[.079*s,1.38,0],[.217*s,1.397,0],.062,.079,graphite);
        segment(shoulder,[.162*s,1.45,0],[.363*s,1.12,-.01],.067,.072,pearl);
        segment(elbow,[.316*s,1.196,-.01],[.489*s,.895,.027],.054,.06,teal);
        segment(wrist,[.452*s,.971,.025],[.53*s,.798,.065],.041,.057,graphite);
        segment(hip,[.086*s,.973,0],[.103*s,.421,.022],.084,.103,pearl);
        segment(knee,[.101*s,.552,.02],[.111*s,.035,-.011],.062,.077,teal);
        segment(ankle,[.11*s,.061,-.084],[.11*s,.061,.187],.066,.061,graphite);
    }
    unit.dispose();

    const parts: Buffer[] = [];
    const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
    const accessors: object[] = [];
    let length = 0;
    function add(type: string, width: number, data: Float32Array | Uint16Array, bounds = {}) {
        const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
        const padding = Buffer.alloc((4 - bytes.length % 4) % 4);
        parts.push(bytes, padding);
        bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
        length += bytes.length + padding.length;
        return accessors.push({ bufferView: bufferViews.length - 1, type, count: data.length / width,
            componentType: data instanceof Float32Array ? 5126 : 5123, ...bounds }) - 1;
    }
    const attributes = {
        POSITION: add('VEC3', 3, new Float32Array(positions), { min: min.toArray(), max: max.toArray() }),
        NORMAL: add('VEC3', 3, new Float32Array(normals)),
        COLOR_0: add('VEC3', 3, new Float32Array(colors)),
        JOINTS_0: add('VEC4', 4, new Uint16Array(joints)),
        WEIGHTS_0: add('VEC4', 4, new Float32Array(weights)),
    };
    const indices = add('SCALAR', 1, new Uint16Array(triangles));
    const inverseBindMatrices = add('MAT4', 16, new Float32Array(points.flatMap(point =>
        Array.from(new Matrix4().makeTranslation(-point.x, -point.y, -point.z).elements))));
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, nodes.length] }],
        nodes: [...nodes, { name: 'Mannequin', mesh: 0, skin: 0 }],
        meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
        materials: [{ name: 'Shell', pbrMetallicRoughness: { metallicFactor: .14, roughnessFactor: .55 } }],
        skins: [{ joints: nodes.map((_, i) => i), skeleton: 0, inverseBindMatrices }],
        buffers: [{ byteLength: length }], bufferViews, accessors,
    }));
    const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
    json.copy(padded);
    const header = Buffer.alloc(20), binary = Buffer.alloc(8);
    header.write('glTF');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + padded.length + length, 8);
    header.writeUInt32LE(padded.length, 12);
    header.write('JSON', 16);
    binary.writeUInt32LE(length);
    binary.write('BIN', 4);
    return Buffer.concat([header, padded, binary, ...parts]);
}
