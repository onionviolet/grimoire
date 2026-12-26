"""Offline Blender worker. Accept only local, self-contained GLBs staged by Grimoire."""
import bpy
import json
import sys
from mathutils import Vector
from pathlib import Path

root = Path.cwd()
part = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

def load(name):
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(root / name), import_pack_images=True)
    objects = [o for o in bpy.context.scene.objects if o not in old]
    # The glTF importer adds a visible mesh datablock for bone widgets.
    widgets = {b.custom_shape for o in objects if o.type == 'ARMATURE' for b in o.pose.bones}
    return [o for o in objects if o not in widgets]

rig = load('template.glb')
arm = next(o for o in rig if o.type == 'ARMATURE')
arm.data.pose_position = 'REST'
full = part == 'both'
parts = ['body', 'gun'] if full else [part]
incoming = load('input.glb')
weapon = load('weapon.glb') if (root / 'weapon.glb').exists() else None
passes = int(sys.argv[sys.argv.index('--') + 2]) if len(sys.argv) > sys.argv.index('--') + 2 else 0


def relax_weights(mesh, rounds, aligned=False):
    '''Blend across strained edges only. Treat matching UV seam copies as one vertex.'''
    import numpy as np
    data = mesh.data
    edges = np.empty(len(data.edges) * 2, dtype=np.int32)
    data.edges.foreach_get('vertices', edges)
    left, right = edges.reshape(-1, 2).T
    coords = np.empty(len(data.vertices) * 3, dtype=np.float32)

    def points(source):
        source.vertices.foreach_get('co', coords)
        return coords.reshape(-1, 3).copy()

    rest = points(data)
    lengths = np.linalg.norm(rest[left] - rest[right], axis=1)
    # Keep coincident copies together so UV seams do not open up.
    _, index = np.unique(rest.round(5), axis=0, return_inverse=True)
    index = index.reshape(-1)
    anim = arm.animation_data
    previous = anim.action
    scene = bpy.context.scene
    initial = scene.frame_current_final
    arm.data.pose_position = 'POSE'
    for iteration in range(rounds):
        worst = np.zeros(len(left))
        for track in anim.nla_tracks:
            action = track.strips[0].action
            anim.action = action
            if hasattr(action, 'slots'):
                anim.action_slot = action.slots[0]
            for time in np.linspace(*action.frame_range, 9):
                scene.frame_set(int(time), subframe=float(time % 1))
                posed = points(mesh.evaluated_get(bpy.context.evaluated_depsgraph_get()).data)
                worst = np.maximum(worst, np.linalg.norm(posed[left] - posed[right], axis=1))
        # On ported rigs, redistribute stress before it concentrates at the next seam.
        bad = worst > (np.maximum(1.9 * lengths, lengths + .024) if aligned
                       else np.maximum(2.55 * lengths, lengths + .042))
        if not bad.any():
            break
        neighbors = {}
        for a, b in zip(index[left[bad]], index[right[bad]]):
            if a != b:
                neighbors.setdefault(a, set()).add(b)
                neighbors.setdefault(b, set()).add(a)
        if aligned:
            # Smooth a one-ring collar around the failing edges. Keep UV copies welded.
            core = set(neighbors)
            adjacent = np.isin(index[left], list(core)) | np.isin(index[right], list(core))
            for a,b in zip(index[left[adjacent]], index[right[adjacent]]):
                if a != b:
                    neighbors.setdefault(a,set()).add(b)
                    neighbors.setdefault(b,set()).add(a)
        affected = [v for v in data.vertices if index[v.index] in neighbors]
        rows = {index[v.index]: {g.group: g.weight for g in v.groups} for v in affected}
        for v in affected:
            key = index[v.index]
            blend = (.70 if key in core else .20) if aligned else .42
            row = {g: w * (1-blend) for g, w in rows[key].items()}
            for other in neighbors[key]:
                for g, w in rows[other].items():
                    row[g] = row.get(g, 0) + w * blend / len(neighbors[key])
            best = sorted(row, key=row.get, reverse=True)[:4]
            total = sum(row[g] for g in best)
            for g in [item.group for item in v.groups]:
                mesh.vertex_groups[g].remove([v.index])
            for g in best:
                mesh.vertex_groups[g].add([v.index], row[g] / total, 'REPLACE')
        data.update()
    anim.action = previous
    arm.data.pose_position = 'REST'
    scene.frame_set(int(initial), subframe=initial % 1)
    bpy.context.view_layer.update()


fitted, replaced, sizes = [], [], {}
def compatible_weights(mesh, require_bind=True):
    source = mesh.find_armature()
    if not source or not mesh.vertex_groups:
        return None
    # Only reuse weights when both rigs already share the same bind space.
    for name in ('head', 'pelvis', 'hand_R', 'hand_L', 'ankle_R', 'ankle_L'):
        a = arm.data.bones.get(name)
        b = source.data.bones.get(name)
        if not a or not b or (require_bind and (arm.matrix_world @ a.head_local - source.matrix_world @ b.head_local).length > .002):
            return None
    mapping = {}
    for group in mesh.vertex_groups:
        bone = source.data.bones.get(group.name)
        while bone and bone.name not in arm.data.bones:
            bone = bone.parent
        if not bone:
            return None
        mapping[group.index] = bone.name
    weights = []
    for vertex in mesh.data.vertices:
        row = {}
        for group in vertex.groups:
            name = mapping[group.group]
            row[name] = row.get(name, 0) + group.weight
        if sum(row.values()) < .99:
            return None
        weights.append(row)
    return weights


def align_port(meshes):
    """Warp a named humanoid bind pose using the same weights we will export."""
    source = meshes[0].find_armature()
    if not source or any(o.find_armature()!=source for o in meshes):
        return None
    src = {b.name:source.matrix_world @ b.head_local for b in source.data.bones}
    dst = {b.name:arm.matrix_world @ b.head_local for b in arm.data.bones}
    landmarks = ['head','pelvis','hand_L','hand_R','ankle_L','ankle_R','leg_lower_L','leg_lower_R']
    if not all(n in src and n in dst for n in landmarks):
        return None
    if (src['hand_L']-src['hand_R']).normalized().dot((dst['hand_L']-dst['hand_R']).normalized()) < .85:
        return None
    def height(points):
        return (points['head']-(points['ankle_L']+points['ankle_R'])*.5).length
    if height(src)<1e-6:
        return None
    scale = height(dst)/height(src)
    if not .01 < scale < 100:
        return None
    # The rigid gear on the original hero is not a transferable limb.
    result, coords = [], []
    for obj in meshes:
        weights = compatible_weights(obj, require_bind=False)
        if not weights:
            return None
        out = []
        for v,row in zip(obj.data.vertices,weights):
            point = obj.matrix_world @ v.co
            target = Vector()
            for n,w in row.items():
                if n not in src:
                    return None
                target += (dst[n]+(point-src[n])*scale)*w
            out.append(obj.matrix_world.inverted_safe() @ (target/sum(row.values())))
        coords.append(out)
        result.append(weights)
    for obj,positions in zip(meshes,coords):
        if obj.data.users>1:
            obj.data=obj.data.copy()
        for v,p in zip(obj.data.vertices,positions):
            v.co=p
        obj.data.update()
    return result


for part in parts:
    donor = next(o for o in rig if o.type == 'MESH' and o.name.lower() == part)
    source_objects = weapon if part == 'gun' and weapon else incoming
    meshes = [o for o in source_objects if o.type == 'MESH' and len(o.data.polygons)]
    matches = [o for o in meshes if o.name.lower().split('.')[0] == part]
    if full and not matches:
        raise ValueError('Name both body and gun meshes for a full replacement')
    if not full and part == 'body' and 'match' in sys.argv:
        import re
        meshes = [o for o in meshes if not re.search(r'(^|[._ -])(gun|weapon|sword|bow|prop|baton)([._ -]|$)', o.name, re.I)]
    elif matches:
        meshes = matches + [o for o in meshes if part == 'body' and o.name.startswith('Forge_')]
    if not meshes or sum(len(o.data.vertices) for o in meshes) > 300000:
        raise ValueError('No usable geometry or vertex budget exceeded')
    bpy.ops.object.select_all(action='DESELECT')
    weights = compatible_weights(meshes[0]) if len(meshes) == 1 else None
    # Blender can reorder the joined meshes. Track each original row through the join.
    lookup = []
    aligned = False
    if part=='body' and 'match' in sys.argv and any(o.name.startswith('Forge_') or o.get('forge_port') for o in meshes):
        meshes = [o for o in meshes if not o.name.endswith('_kept')]
        if not meshes:
            raise ValueError('Missing body')
        parts_weights = align_port(meshes)
        aligned = bool(parts_weights)
        if not aligned:
            parts_weights = [compatible_weights(o) for o in meshes]
        if all(parts_weights):
            for obj, table in zip(meshes, parts_weights):
                if obj.data.users > 1:
                    obj.data = obj.data.copy()
                attr = obj.data.attributes.new('forge_bind_index', 'INT', 'POINT')
                if attr.name != 'forge_bind_index':
                    raise ValueError('Reserved attribute name')
                attr.data.foreach_set('value', list(range(len(lookup),len(lookup)+len(table))))
                lookup.extend(table)
            weights = lookup
    # Orient foreign bind poses from their left/right upper arms when available.
    yaw = 0
    if not weights and 'match' in sys.argv:
        import math
        source = next((o.find_armature() for o in meshes if o.find_armature()), None)
        if source:
            aliases = {re.sub('[^a-z0-9左右腕]', '', b.name.lower()).removeprefix('mixamorig'): b for b in source.data.bones}
            for left, right in [('leftarm','rightarm'), ('leftupperarm','rightupperarm'), ('upperarml','upperarmr'), ('左腕','右腕')]:
                if left in aliases and right in aliases and all(n in arm.data.bones for n in ('arm_upper_L','arm_upper_R')):
                    line = source.matrix_world.to_3x3() @ (aliases[left].head_local-aliases[right].head_local)
                    target = arm.matrix_world.to_3x3() @ (arm.data.bones['arm_upper_L'].head_local-arm.data.bones['arm_upper_R'].head_local)
                    if line.xy.length > .001:
                        yaw = math.atan2(target.y,target.x)-math.atan2(line.y,line.x)
                    break
    for obj in meshes:
        obj.select_set(True)
        obj.animation_data_clear()
        obj.modifiers.clear()
        obj.vertex_groups.clear()
        transform = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = transform
    bpy.context.view_layer.objects.active = mesh = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
        if lookup:
            attr = mesh.data.attributes['forge_bind_index']
            order = [v.value for v in attr.data]
            if sorted(order) != list(range(len(lookup))):
                raise ValueError('Lost source weights')
            weights = [lookup[i] for i in order]
            mesh.data.attributes.remove(attr)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()

    if yaw:
        mesh.rotation_euler.z = yaw
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
        bpy.context.view_layer.update()

    def bounds(obj):
        pts = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
        center = sum(pts, Vector()) / 8
        if part == 'body':
            # Props like Holliday's lasso move the box midpoint far behind the pelvis.
            from statistics import median
            points = [obj.matrix_world @ v.co for v in obj.data.vertices]
            for axis in (0, 1):
                center[axis] = median(p[axis] for p in points)
            return center, max(p.z for p in pts) - min(p.z for p in pts)
        return center, max(obj.dimensions)

    native = 'native' in sys.argv and part == 'body'
    if native:
        if not weights:
            raise ValueError('Native repair requires a matching rig')
        bind = [v.co.copy() for v in mesh.data.vertices]
    center, size = bounds(donor)
    origin, extent = bounds(mesh)
    if min(size, extent) <= 0:
        raise ValueError('Empty mesh')
    if weights:
        groups = {n: mesh.vertex_groups.new(name=n) for n in sorted({n for row in weights for n in row})}
        for i, row in enumerate(weights):
            for name, weight in row.items():
                if weight > 0:
                    groups[name].add([i], weight, 'REPLACE')
    if aligned:
        # The replacement format requires exact floor and crown. Preserve lateral joint spacing.
        for v in mesh.data.vertices:
            v.co.z = center.z + (v.co.z - origin.z) * size / extent
        mesh.data.update()
    elif not weights or part == "body":
        factor = size / extent
        mesh.scale *= factor
        mesh.location = center - origin * factor
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if not weights:
        bones = set(arm.data.bones.keys())
        for group in donor.vertex_groups:
            if group.name in bones:
                mesh.vertex_groups.new(name=group.name)
        transfer = mesh.modifiers.new('Surface weights', 'DATA_TRANSFER')
        transfer.object = donor
        transfer.use_vert_data = True
        transfer.data_types_verts = {'VGROUP_WEIGHTS'}
        transfer.vert_mapping = 'POLYINTERP_NEAREST'
        transfer.layers_vgroup_select_src = 'ALL'
        transfer.layers_vgroup_select_dst = 'NAME'
        bpy.ops.object.modifier_apply(modifier=transfer.name)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    if any(not v.groups or abs(sum(g.weight for g in v.groups)-1) > .002 for v in mesh.data.vertices):
        raise ValueError('Incomplete skin weights')
    mesh.modifiers.new('Rig', 'ARMATURE').object = arm
    mesh.parent = arm
    mesh.matrix_parent_inverse = arm.matrix_world.inverted()
    if part == 'body' and passes:
        relax_weights(mesh, passes, aligned)
        if native:
            with (root / 'repair.txt').open('w') as stream:
                print(factor, *(-origin*factor+center), file=stream)
                for v, p, original in zip(mesh.data.vertices, bind, weights):
                    row = {mesh.vertex_groups[g.group].name: g.weight for g in v.groups if g.weight > 0}
                    if any(abs(w-original.get(n, 0)) > .005 for n, w in row.items()):
                        print(-p.y/.0254, p.x/.0254, p.z/.0254, *(f'{n}:{w}' for n,w in row.items()), file=stream)
    donor.name = 'reference'
    mesh.name = part
    fitted.append(mesh)
    replaced.append(donor)
    sizes[part] = size
arm.data.pose_position = 'POSE'
bpy.ops.object.select_all(action='DESELECT')
for obj in rig + fitted:
    if obj not in replaced:
        obj.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.gltf(filepath=str(root / 'fit.glb'), export_format='GLB', use_selection=True,
                          export_animations=True, export_extras=True, export_skins=True)
# Reopen the deliverable and sample each animation on the exported armature.
import math
weighted = sum(len(obj.data.vertices) for obj in fitted)
bpy.ops.wm.read_factory_settings(use_empty=True)
objects = load('fit.glb')
tested = 0
for part in parts:
    size = sizes[part]
    target = next(o for o in objects if o.type == 'MESH' and o.name == part)
    rig = target.find_armature()
    if not rig or not rig.animation_data:
        raise ValueError('Missing animation rig')
    before = tested
    rig.animation_data.action = None
    for track in rig.animation_data.nla_tracks:
        track.mute = False
        track.is_solo = True
        for strip in track.strips:
            for time in (strip.frame_start, (strip.frame_start + strip.frame_end)/2, strip.frame_end - .001):
                bpy.context.scene.frame_set(int(time), subframe=time-int(time))
                evaluated = target.evaluated_get(bpy.context.evaluated_depsgraph_get())
                points = [evaluated.matrix_world @ Vector(corner) for corner in evaluated.bound_box]
                diagonal = (points[6] - points[0]).length
                if not math.isfinite(diagonal) or diagonal < size * .02 or diagonal > size * 5:
                    raise ValueError('Invalid animated bounds')
                tested += 1
        track.is_solo = False
        track.mute = True
    if tested == before:
        raise ValueError('No actions sampled')
(root / 'result.json').write_text(json.dumps({'weighted':weighted, 'tested':tested}))
