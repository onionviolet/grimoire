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
    return [o for o in bpy.data.objects if o not in old]

rig = load('template.glb')
arm = next(o for o in rig if o.type == 'ARMATURE')
arm.data.pose_position = 'REST'
full = part == 'both'
parts = ['body', 'gun'] if full else [part]
incoming = load('input.glb')
fitted, replaced, sizes = [], [], {}
def compatible_weights(mesh):
    source = mesh.find_armature()
    if not source or not mesh.vertex_groups:
        return None
    # Only reuse weights when both rigs already share the same bind space.
    for name in ('head', 'pelvis', 'hand_R', 'hand_L', 'ankle_R', 'ankle_L'):
        a = arm.data.bones.get(name)
        b = source.data.bones.get(name)
        if not a or not b or (arm.matrix_world @ a.head_local - source.matrix_world @ b.head_local).length > .002:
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


for part in parts:
    donor = next(o for o in rig if o.type == 'MESH' and o.name.lower() == part)
    meshes = [o for o in incoming if o.type == 'MESH']
    matches = [o for o in meshes if o.name.lower().split('.')[0] == part]
    if full and not matches:
        raise ValueError('Name both body and gun meshes for a full replacement')
    if matches:
        meshes = matches
    if not meshes or sum(len(o.data.vertices) for o in meshes) > 300000:
        raise ValueError('No usable geometry or vertex budget exceeded')
    bpy.ops.object.select_all(action='DESELECT')
    weights = compatible_weights(meshes[0]) if len(meshes) == 1 else None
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
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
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
    if not weights or part == "body":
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
