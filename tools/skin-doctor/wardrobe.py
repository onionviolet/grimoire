"""Blender background experiment on local vpkmerge GLBs. Preserve the full donor rig."""
import argparse
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from mathutils import Matrix, Quaternion, Vector


class Glb:
    def __init__(self, file):
        raw = file.read_bytes()
        end = 20 + struct.unpack_from('<I', raw, 12)[0]
        self.doc = json.loads(raw[20:end])
        self.data = bytearray(raw[end + 8:])
        self.names = {n['name']: i for i, n in enumerate(self.doc['nodes']) if 'name' in n}

    def read(self, i):
        a = self.doc['accessors'][i]
        view = self.doc['bufferViews'][a['bufferView']]
        if 'byteStride' in view or 'sparse' in a:
            raise ValueError('Use a packed vpkmerge export')
        offset = view.get('byteOffset', 0) + a.get('byteOffset', 0)
        size = {'VEC4': 4, 'VEC3': 3, 'SCALAR': 1}[a['type']]
        fmt = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: 'u1'}[a['componentType']]
        return np.frombuffer(self.data, fmt, a['count'] * size, offset).reshape(-1, size).copy()

    def add(self, values):
        a = np.asarray(values, dtype='<f4')
        view = dict(buffer=0, byteOffset=len(self.data), byteLength=a.nbytes)
        self.data.extend(a.tobytes())
        self.doc['bufferViews'].append(view)
        count, width = a.shape
        kind = 'SCALAR' if width == 1 else 'VEC' + str(width)
        self.doc['accessors'].append(dict(bufferView=len(self.doc['bufferViews'])-1, componentType=5126,
                                          count=count, type=kind, min=a.min(0).tolist(), max=a.max(0).tolist()))
        return len(self.doc['accessors']) - 1

    def save(self, path):
        self.doc['buffers'][0]['byteLength'] = len(self.data)
        header = json.dumps(self.doc, separators=(',', ':'), allow_nan=False).encode()
        header += b' ' * (-len(header) % 4)
        path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28 + len(header) + len(self.data),
                                     len(header), b'JSON') + header +
                         struct.pack('<I4s', len(self.data), b'BIN\0') + self.data)


def garment(model, slot, replacement, custom=None):
    # Weld coincident UV seams only for connected-component discovery.
    body = next(m for m in model.doc['meshes'] if m['name'] == 'body')
    part = next(p for p in body['primitives'] if model.doc['materials'][p['material']]['name'] == 'cloth.vmat')
    pos = part['attributes']['POSITION']
    xyz = model.read(pos)
    faces = model.read(part['indices']).reshape(-1, 3)
    keys = np.unique(xyz.round(3), axis=0, return_inverse=True)[1].reshape(-1)
    parent = list(range(len(xyz)))

    def find(i):
        while parent[i] != i:
            i = parent[i]
        return i

    for a, b, c in keys[faces]:
        parent[find(b)] = find(a)
        parent[find(c)] = find(a)
    groups = {}
    for face in faces:
        groups.setdefault(find(keys[face[0]]), []).extend(face)
    matches = [g for g in groups.values() if len(g) == 4572 * 3 and 44 < xyz[g, 2].min() < 45]
    if len(matches) != 1:
        raise ValueError('This skirt recipe requires the matching Cool Mita topology')
    ids = np.unique(matches[0])
    points = xyz[ids].copy()
    if not custom:
        np.savez(slot / 'original.npz', ids=ids, points=points)
    hem = np.clip((57 - points[:, 2]) / 12, 0, 1) ** 2
    points[:, :2] *= 1 + .23 * hem[:, None]
    points[:, 2] -= 1.2 * hem
    if not custom:
        np.savez(slot / 'flared.npz', ids=ids, points=points)
    with np.load(custom or slot / (replacement + '.npz'), allow_pickle=False) as selected:
        if not np.array_equal(ids, selected['ids']):
            raise ValueError('Slot mismatch')
        positions = selected['points']
        if positions.shape != xyz[ids].shape or not np.isfinite(positions).all():
            raise ValueError('Invalid garment positions')
        if np.max(np.linalg.norm(positions - xyz[ids], axis=1)) > 8:
            raise ValueError('Garment exceeds the eight-inch fit envelope')
        xyz[ids] = positions
    updated = model.add(xyz)
    for p in body['primitives']:
        if p['attributes']['POSITION'] == pos:
            p['attributes']['POSITION'] = updated
    return len(ids)


def quat(q):
    return Quaternion((q[3], q[0], q[1], q[2])).normalized()


def bake(model, stock, clip):
    # Copy the shared tracks by name. Secondary joints keep their own bind transforms.
    animation = dict(name=clip['name'], channels=[], samplers=[])
    tracks = {}
    times = stock.read(clip['samplers'][0]['input'])
    time_id = model.add(times)

    def channel(index, path, values):
        animation['channels'].append(dict(sampler=len(animation['samplers']), target=dict(node=index, path=path)))
        animation['samplers'].append(dict(input=time_id, output=model.add(values), interpolation='LINEAR'))

    for ch in clip['channels']:
        target = ch['target']
        name = stock.doc['nodes'][target['node']]['name']
        if name not in model.names:
            continue
        i = model.names[name]
        sampler = clip['samplers'][ch['sampler']]
        if sampler['input'] != clip['samplers'][0]['input']:
            raise ValueError('Expected common timing')
        values = stock.read(sampler['output'])
        tracks[i, target['path']] = values
        channel(i, target['path'], values)

    nodes = model.doc['nodes']
    parents = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    hair = [i for name, i in model.names.items() if name.startswith('hair_')]
    if not hair:
        raise ValueError('Missing hair chains')
    head = model.names['head']
    chain = [head]
    while chain[-1] in parents:
        chain.append(parents[chain[-1]])
    anchors = []
    for frame in range(len(times)):
        matrix = Matrix.Identity(4)
        for i in reversed(chain):
            if 'matrix' in nodes[i]:
                matrix @= Matrix(np.array(nodes[i]['matrix']).reshape(4, 4).T)
                continue
            matrix @= Matrix.LocRotScale(Vector(tracks[i, 'translation'][frame]),
                                          quat(tracks[i, 'rotation'][frame]), Vector(tracks[i, 'scale'][frame]))
        anchors.append(matrix)
    dt = float(times[1, 0] - times[0, 0])
    if not .001 < dt < .1:
        raise ValueError('Invalid sample rate')
    peak = 0
    for i in hair:
        rest = quat(nodes[i]['rotation'])
        local = Matrix.Identity(4)
        bone = i
        depth = 0
        while bone != head:
            n = nodes[bone]
            local = Matrix.LocRotScale(Vector(n['translation']), quat(n['rotation']), None) @ local
            bone = parents[bone]
            depth += 1
        # Cool Mita's ponytail sits inside the jacket in the stock running pose.
        # Lift the center chain away from the back before applying inertia.
        if nodes[i]['name'] == 'hair_1':
            bind = Matrix.Identity(4)
            for j in reversed(chain):
                n = nodes[j]
                if 'matrix' in n:
                    bind @= Matrix(np.array(n['matrix']).reshape(4, 4).T)
                else:
                    bind @= Matrix.LocRotScale(Vector(n['translation']), quat(n['rotation']), None)
            direction = Vector(nodes[model.names['hair_2']]['translation']).normalized()
            back = (bind @ local).to_quaternion().inverted() @ Vector((0, 0, -1))
            rest @= Quaternion(direction.cross(back).normalized(), math.radians(22))
        # Anchor acceleration drives a damped angular spring in each joint's bind frame.
        positions = [m @ local.translation for m in anchors]
        angle = Vector((0, 0, 0))
        velocity = angle.copy()
        rotations = []
        for f, matrix in enumerate(anchors):
            acceleration = Vector((0, 0, 0))
            if 0 < f < len(times)-1:
                acceleration = (positions[f+1] - 2 * positions[f] + positions[f-1]) * (1 / dt**2)
            rotation = (matrix @ local).to_quaternion()
            down = rotation.inverted() @ Vector((0, -1, 0))
            force = down.cross(rotation.inverted() @ -acceleration)
            if force.length > 18:
                force.length = 18
            frequency = 19 - min(depth, 4) * 2
            for _ in range(6):
                velocity += (force * 3 - angle * frequency**2 - velocity * frequency * 1.55) * (dt / 6)
                angle += velocity * (dt / 6)
                if angle.length > .17:
                    angle.length = .17
            # Land exactly on the bind orientation at both loop boundaries.
            offset = angle * min(1, f / 3, (len(times) - 1 - f) / 3)
            peak = max(peak, offset.length)
            q = rest @ Quaternion(offset.normalized(), offset.length) if offset.length else rest
            rotations.append((q.x, q.y, q.z, q.w))
        channel(i, 'rotation', rotations)
    model.doc.setdefault('animations', []).append(animation)
    print(clip['name'], len(hair), 'hair tracks, peak degrees', round(math.degrees(peak), 2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('skin', type=Path)
    parser.add_argument('rig', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--skirt', type=Path, help='Optional replacement NPZ with matching vertex IDs')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    args.out.mkdir(exist_ok=True, parents=True)
    rig = Glb(args.rig)
    for variant in (['custom'] if args.skirt else ['original', 'flared']):
        skin = Glb(args.skin)
        print(variant, garment(skin, args.out, variant, args.skirt), 'skirt vertices')
        skin.doc['animations'] = []
        for motion in rig.doc['animations']:
            bake(skin, rig, motion)
        skin.save(args.out / (variant + '.glb'))
