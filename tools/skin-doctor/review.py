"""Compare evaluated packed meshes to stock on matching animation samples."""
from collections import Counter
import json
import struct
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

root = Path(sys.argv[-1]).resolve()
samples = 17  # Includes midpoints omitted from the nine-sample fitting pass.


def geometry(obj):
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.data
    xyz = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get('co', xyz)
    matrix = np.array(evaluated.matrix_world)
    xyz = xyz.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
    faces = np.empty(len(mesh.loop_triangles) * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get('vertices', faces)
    return xyz.astype(np.float32), faces.reshape(-1, 3)


def scan(file):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(root / file))
    if 'direct' in sys.argv:
        meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.find_armature()]
        weapons = [o for o in meshes if o.name.lower().split('.')[0] == 'gun'
                   or '_weapon_' in o.name or '_baton_' in o.name]

        def combine(parts):
            if not parts:
                return None
            bpy.ops.object.select_all(action='DESELECT')
            for obj in parts:
                obj.select_set(True)
            active = max(parts, key=lambda o: len(o.data.vertices))
            bpy.context.view_layer.objects.active = active
            if len(parts) > 1:
                if any(o.find_armature() != active.find_armature() for o in parts):
                    raise ValueError('Separate rigs')
                bpy.ops.object.join()
            return active

        body = combine([o for o in meshes if o not in weapons])
        gun = combine(weapons)
    else:
        body = bpy.data.objects['body']
        gun = bpy.data.objects.get('gun')
    arm = body.find_armature()
    anim = arm.animation_data
    for track in anim.nla_tracks:
        track.mute = True
    groups = [g.name.lower() for g in body.vertex_groups]
    labels = np.array([groups[max(v.groups, key=lambda g: g.weight).group] if v.groups else ''
                       for v in body.data.vertices])
    def mask(prefixes):
        return np.array([name.startswith(prefixes) for name in labels])
    torso = mask(('spine', 'pelvis', 'neck', 'head'))
    hands = {s: mask(('hand_' + s,)) for s in 'rl'}
    feet = {s: mask(('ankle_' + s, 'ball_' + s, 'foot_' + s)) for s in 'rl'}
    arm.data.pose_position = 'REST'
    bpy.context.view_layer.update()
    rest, _ = geometry(body)
    edges = np.empty(len(body.data.edges) * 2, dtype=np.int32)
    body.data.edges.foreach_get('vertices', edges)
    left, right = edges.reshape(-1, 2).T

    def lengths(points):
        return np.linalg.norm(points[left] - points[right], axis=1)

    baseline = lengths(rest)
    arm.data.pose_position = 'POSE'
    result = {}
    for track in anim.nla_tracks:
        action = track.strips[0].action
        anim.action = action
        if hasattr(action, 'slots'):
            anim.action_slot = action.slots[0]
        frames = result[track.name] = []
        for time in np.linspace(*action.frame_range, samples):
            bpy.context.scene.frame_set(int(time), subframe=float(time % 1))
            points, faces = geometry(body)
            frame = dict(meshes=[(points, faces)], feet={}, grip={}, time=float(time))
            length = lengths(points)
            # Count unusually stretched edges only if they also grew by 5 cm.
            stretched = (length > 3 * baseline) & (length > baseline + .05)
            frame['stretch'] = stretched.sum() / len(length)
            frame['edges'] = int(stretched.sum())
            frame['regions'] = [str(n) for n, _ in Counter(labels[left[stretched]]).most_common(5) if n]
            frames.append(frame)
            for side, selection in feet.items():
                if selection.any():
                    foot = points[selection]
                    # Stable subset of sole vertices, tracked across samples.
                    if len(frames) == 1:
                        frames[0][side] = foot[:, 2] <= np.percentile(foot[:, 2], 10)
                    frame['feet'][side] = foot[frames[0][side]].mean(axis=0)
            if gun:
                weapon, triangles = geometry(gun)
                frame['meshes'].append((weapon, triangles))
                tree = BVHTree.FromPolygons(weapon.tolist(), triangles.tolist(), all_triangles=True)
                for side, selection in hands.items():
                    if selection.any():
                        palm = points[selection].mean(axis=0)
                        frame['grip'][side] = tree.find_nearest(Vector(palm))[3]
                if torso.any():
                    core = faces[torso[faces].all(axis=1)]
                    if len(core):
                        surface = BVHTree.FromPolygons(points.tolist(), core.tolist(), all_triangles=True)
                        frame['cross'] = len({i for i, _ in tree.overlap(surface)}) / len(triangles)
    return result


def compare(stock, packed):
    rows = []
    if not stock or stock.keys() != packed.keys():
        raise ValueError('Animation mismatch')
    for name, original in stock.items():
        candidate = packed[name]
        best = -1
        peaks = {}
        for i, (a, b) in enumerate(zip(original, candidate)):
            metrics = {'stretchPct': 100 * max(0, b['stretch'] - a['stretch'])}
            for s in a['grip'].keys() & b['grip'].keys():
                if a['grip'][s] < .15:
                    metrics['gripCm'] = max(metrics.get('gripCm', 0), 100 * (b['grip'][s] - a['grip'][s]))
            if 'cross' in a and 'cross' in b:
                metrics['torsoPct'] = 100 * max(0, b['cross'] - a['cross'])
            for s in a['feet'].keys() & b['feet'].keys():
                low = min(f['feet'][s][2] for f in original)
                if a['feet'][s][2] > low + .04:
                    continue
                delta = b['feet'][s] - a['feet'][s]
                metrics['floorCm'] = max(metrics.get('floorCm', 0), abs(delta[2]) * 100)
                if i and original[i-1]['feet'][s][2] <= low + .04:
                    prev = candidate[i-1]['feet'][s] - original[i-1]['feet'][s]
                    metrics['slideCm'] = max(metrics.get('slideCm', 0), np.linalg.norm((delta-prev)[:2]) * 100)
            span = lambda frame: np.ptp(frame['meshes'][0][0], axis=0)
            metrics['spanPct'] = 100 * max(abs(span(b) / np.maximum(span(a), .01) - 1))
            limits = dict(stretchPct=.1, gripCm=3, torsoPct=1, slideCm=3, floorCm=5, spanPct=40)
            score = max(v / limits[k] for k, v in metrics.items())
            for k, v in metrics.items():
                peaks[k] = max(peaks.get(k, 0), round(float(v), 2))
            if score > best:
                best, index = score, i
        peaks['stretchedEdges'] = max(f['edges'] for f in candidate)
        peaks['stockEdges'] = max(f['edges'] for f in original)
        rows.append((dict(clip=name, frame=round(original[index]['time'], 2), peaks=peaks,
                          stretchedRegions=candidate[index]['regions'] if peaks['stretchPct'] >= .1 else [],
                          flags=[k for k, v in peaks.items() if k in limits and v >= limits[k]]),
                     original[index]['meshes'], candidate[index]['meshes']))
    return rows


def render(rows):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.color_type = 'OBJECT'
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.display.shading.show_object_outline = False
    scene.view_settings.view_transform = 'Standard'
    scene.world = bpy.data.worlds.new('Slate')
    scene.world.color = (.036, .048, .07)
    angle = .65
    for row, (info, stock, mod) in enumerate(rows):
        z = -row * 3.15
        # Keep both subjects at the same scale and preserve vertical differences.
        # A fixed standing frame clips extended wings and airborne abilities.
        clouds = [np.concatenate([p for p, _ in parts]) for parts in (stock, mod)]
        projected = [p[:, 0]*math.cos(angle)-p[:, 1]*math.sin(angle) for p in clouds]
        low = min(p[:, 2].min() for p in clouds)
        high = max(p[:, 2].max() for p in clouds)
        scale = min(2.32/max(high-low, .01), 2.25/max(.01, *(np.ptp(x) for x in projected)))
        for side, parts in enumerate((stock, mod)):
            x = projected[side]
            center = .5*(x.min()+x.max())
            for part, (points, faces) in enumerate(parts):
                mesh = bpy.data.meshes.new('Pose')
                mesh.from_pydata(points.tolist(), [], faces.tolist())
                obj = bpy.data.objects.new('Pose', mesh)
                scene.collection.objects.link(obj)
                obj.scale = (scale,)*3
                obj.location = (side * 2.4 - 1.2 - center*scale, 0, z + 1.17 - .5*(low+high)*scale)
                obj.rotation_euler.z = angle
                obj.color = (1, .44, .08, 1) if part else ((.25, .84, .78, 1) if side else (.75, .8, .9, 1))
            bpy.ops.object.text_add(location=(side * 2.4 - 1.2, -3, z - .36), rotation=(math.pi/2, 0, 0))
            label = bpy.context.object
            label.data.align_x = 'CENTER'
            label.data.size = .121
            label.data.body = ('PACKED' if side else 'STOCK') + '   /   ' + info['clip'][:24] + '   ' + str(info['frame'])
            label.color = (.94, .96, 1, 1)
    height = len(rows) * 3.15
    bpy.ops.object.camera_add(location=(0, -10, 1.07 - (height - 3.15)/2), rotation=(math.pi/2, 0, 0))
    scene.camera = bpy.context.object
    scene.camera.data.type = 'ORTHO'
    scene.camera.data.ortho_scale = max(height, 5)
    scene.render.resolution_x = 1000
    scene.render.resolution_y = round(height * 200)
    scene.render.filepath = str(root / 'review.png')
    bpy.ops.render.render(write_still=True)


def attach_reference_tracks():
    # A native donor can carry physics but no clips. Reuse stock motion only
    # on shared named bones in a disposable copy, never in the game VPK.
    def load(name):
        data = (root / name).read_bytes()
        end = 20 + struct.unpack_from('<I', data, 12)[0]
        return json.loads(data[20:end]), data[end + 8:]

    rig, motion = load('rig.glb')
    model, mesh = load('packed.glb')
    names = {node['name']: i for i, node in enumerate(model['nodes']) if 'name' in node}
    offset = len(model['accessors'])
    views = len(model['bufferViews'])
    for view in rig['bufferViews']:
        view['byteOffset'] = view.get('byteOffset', 0) + len(mesh)
        model['bufferViews'].append(view)
    for accessor in rig['accessors']:
        accessor['bufferView'] += views
        model['accessors'].append(accessor)
    for clip in rig['animations']:
        for channel in clip['channels']:
            target = channel['target']
            target['node'] = names[rig['nodes'][target['node']]['name']]
        for sampler in clip['samplers']:
            sampler['input'] += offset
            sampler['output'] += offset
    model['animations'] = rig['animations']
    binary = mesh + motion
    model['buffers'][0]['byteLength'] = len(binary)
    header = json.dumps(model, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    (root / 'reference.glb').write_bytes(
        struct.pack('<4sIII4s', b'glTF', 2, 28 + len(header) + len(binary), len(header), b'JSON') +
        header + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


native = sys.argv[-2] == 'native'
if native:
    attach_reference_tracks()
rows = compare(scan('rig.glb'), scan('reference.glb' if native else 'packed.glb'))
render(rows)
(root / 'review.json').write_text(json.dumps([r[0] for r in rows], allow_nan=False))
