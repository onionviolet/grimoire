"""Prepare a self-contained donor GLB, preserving authored weights and materials."""
import bpy
import json
import math
import re
from mathutils import Vector
from mathutils.kdtree import KDTree
from pathlib import Path

root = Path.cwd()
settings = json.loads((root / 'port.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / 'input.glb'), import_pack_images=True)
objects = list(bpy.context.scene.objects)
rigs = [o for o in objects if o.type == 'ARMATURE']
if len(rigs) != 1:
    raise ValueError('Choose a single character rig')
arm = rigs[0]
arm.data.pose_position = 'REST'
widgets = {b.custom_shape for b in arm.pose.bones}
objects = [o for o in objects if o not in widgets]
if settings['pieces']:
    for obj in objects[:]:
        if obj.type == 'MESH' and obj.name in {'Forge_belt','Forge_pendant','Forge_ear_L','Forge_ear_R','Forge_halo'}:
            objects.remove(obj)
            bpy.data.objects.remove(obj, do_unlink=True)
meshes = [o for o in objects if o.type == 'MESH' and len(o.data.polygons)]
if not meshes or sum(len(o.data.vertices) for o in meshes) > 350000:
    raise ValueError('Empty or oversized character')
bones = {b.name: arm.matrix_world @ b.head_local for b in arm.data.bones}
aliases = {re.sub(r'[^a-z0-9一-龯]', '', n.lower()).removeprefix('mixamorig'): n for n in bones}
def find(*options):
    return next((aliases[n] for n in options if n in aliases), None)

hips = find('pelvis','hips','下半身')
head = find('head','頭')
neck = find('neck0','neck','首','spine3','chest')
left = find('armupperl','leftarm','leftupperarm','upperarml','左腕','legupperl')
right = find('armupperr','rightarm','rightupperarm','upperarmr','右腕','legupperr')
if not all([hips,head,left,right]):
    raise ValueError('Missing pelvis, head or paired landmarks')
up = (bones[head]-bones[hips]).normalized()
side = (bones[left]-bones[right]).normalized()
front = side.cross(up).normalized()
side = up.cross(front).normalized()
unit = (bones[head]-bones[hips]).length / 24
if unit <= 0 or front.length < .9:
    raise ValueError('Degenerate bind pose')

families = {'cloth':r'dress|skirt|cloak|coat|cape|hem|sleeve|スカート',
            'hair':r'hair|pony|bang|braid|髪','trim':r'ribbon|strap|chain|scarf|tassel|wing|tie_'}
def family(name):
    return next((k for k,v in families.items() if re.search(v,name,re.I)),None)

mobile = set(settings['mobile']) & set(bones)
# Only explicit donor controls or source chains with garment semantics are eligible.
controls = mobile if settings['native'] else {n for n in bones if family(n)}
def tree(names):
    data = KDTree(len(names))
    for i,name in enumerate(names):
        data.insert(bones[name],i)
    data.balance()
    return data
pools = {}
for key in families:
    names = sorted(n for n in controls if family(n)==key)
    if names:
        pools[key] = (names, tree(names))

report = dict(meshes=len(meshes), joints=len(bones), controls=len(controls), native=settings['native'],
              regions=[], accessories=[], changed=0, preserved=0)
surfaces = {n:[] for n in [hips,head,neck] if n}
seen = set()
used = set()
for obj in meshes:
    if obj.find_armature() != arm:
        continue
    obj['forge_port'] = True
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    slots = [s.material.name if s.material else '' for s in obj.material_slots]
    per_vertex = [set() for v in obj.data.vertices]
    for face in obj.data.polygons:
        for i in face.vertices:
            per_vertex[i].add(face.material_index)
    groups = {g.index:g.name for g in obj.vertex_groups}
    stats = [dict(mesh=obj.name, material=label, vertices=0, moving=0, changed=0) for label in slots]
    for v,indices in zip(obj.data.vertices,per_vertex):
        weights = {groups[g.group]:g.weight for g in v.groups if g.weight>.00001 and groups[g.group] in bones}
        if not weights:
            continue
        point = obj.matrix_world @ v.co
        for n in surfaces:
            if weights.get(n,0) > .25:
                surfaces[n].append(point)
        dynamic = set(weights) & controls
        used.update(dynamic)
        for k in indices:
            if k < len(stats):
                stats[k]['vertices'] += 1
                stats[k]['moving'] += bool(dynamic)
        if dynamic:
            report['preserved'] += 1
            continue
        if len(indices)!=1 or not settings['transfer']:
            continue
        k = next(iter(indices))
        if k >= len(slots):
            continue
        label = slots[k]
        match = next((m for m in settings['regions'] if m['material']==label),None)
        group = match['family'] if match else family(label+' '+obj.name)
        if not match and (settings['regions'] or re.search('skin|face|eye|gun|weapon',label,re.I)):
            continue
        if group not in pools or len(weights)>2:
            continue
        names,spatial = pools[group]
        nearby = [(names[j],d/unit) for _,j,d in spatial.find_n(point,min(2,len(names))) if d < unit*10]
        if not nearby:
            continue
        strength = settings['strength'] * (1-nearby[0][1]/10)**2
        if strength<.008:
            continue
        values = [(n,(1-d/10)**2) for n,d in nearby]
        total = sum(weights.values())
        for n,w in weights.items():
            obj.vertex_groups[n].add([v.index], w*(1-strength)/total, 'REPLACE')
        for n,value in values:
            g = obj.vertex_groups.get(n)
            if g is None:
                g = obj.vertex_groups.new(name=n)
                groups[g.index] = n
            g.add([v.index], strength*value/sum(w for _,w in values), 'REPLACE')
            seen.add(n)
        if abs(sum(g.weight for g in v.groups)-1)>.002:
            raise ValueError('Invalid skin weights')
        report['changed'] += 1
        stats[k]['changed'] += 1
    report['regions'].extend(stats)
report.update(usedBefore=len(used), newlyBound=len(seen-used))
if settings['regions'] and any(not any(r['material']==m['material'] for r in report['regions']) for m in settings['regions']):
    raise ValueError('Unknown material')

def attach(kind,bone,center,size,ring=False):
    if ring:
        bpy.ops.mesh.primitive_torus_add(major_segments=36, minor_segments=6, major_radius=unit*size,
                                        minor_radius=unit*.16,location=center,rotation=up.to_track_quat('Z','Y').to_euler())
    else:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=unit*size,location=center,
                                             rotation=up.to_track_quat('Z','Y').to_euler())
        bpy.context.object.scale.z = 1.7
    o = bpy.context.object
    o.name = 'Forge_'+kind
    if not o.data.uv_layers:
        o.data.uv_layers.new()
    mat = bpy.data.materials.get('Forge_silver') or bpy.data.materials.new('Forge_silver')
    mat.diffuse_color = (*[int(settings['color'][i:i+2],16)/255 for i in (1,3,5)],1)
    mat.metallic = .55
    mat.roughness = .22
    o.data.materials.append(mat)
    o.vertex_groups.new(name=bone).add(list(range(len(o.data.vertices))),1.,'REPLACE')
    o.modifiers.new('Attachment','ARMATURE').object = arm
    bpy.context.view_layer.update()
    o.parent = arm
    o.matrix_parent_inverse = arm.matrix_world.inverted()
    report['accessories'].append(dict(piece=o.name,bone=bone))

def surface(n,axis,normal,offset=0):
    origin = bones[n]+up*offset*unit
    nearby = [v for v in surfaces[n] if abs((v-origin).dot(normal))<1.8*unit
              and abs((v-origin).dot(up))<1.7*unit and 0<(v-origin).dot(axis)<14*unit]
    if not nearby:
        raise ValueError('No weighted surface for '+n)
    return origin+axis*(max((v-origin).dot(axis) for v in nearby)+unit*.27)

for piece in settings['pieces']:
    if piece=='belt':
        attach(piece,hips,surface(hips,front,side),1.05)
    elif piece=='pendant':
        if not neck:
            raise ValueError('Missing neck')
        attach(piece,neck,surface(neck,front,side,-1),.7)
    elif piece=='earrings':
        for sign in (1,-1):
            attach('ear_L' if sign==1 else 'ear_R',head,surface(head,side*sign,front,1),.6)
    elif piece=='halo':
        heights = [(v-bones[head]).dot(up) for v in surfaces[head]]
        if not heights:
            raise ValueError('No head weights')
        attach(piece,head,bones[head]+up*(max(heights)+unit*1.7),5.7,True)

arm.data.pose_position = 'POSE'
bpy.ops.export_scene.gltf(filepath=str(root/'port.glb'),export_format='GLB',export_skins=True,
                          export_animations=settings['animated'],export_extras=True,export_all_influences=True)
# Check the actual exported rig and attachment weights.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root/'port.glb'),import_pack_images=True)
for a in report['accessories']:
    o = bpy.data.objects.get(a['piece'])
    if not o or not o.find_armature() or any(abs(o.vertex_groups[a['bone']].weight(v.index)-1)>.001 for v in o.data.vertices):
        raise ValueError('Attachment lost')
if len([o for o in bpy.context.scene.objects if o.type=='MESH' and len(o.data.polygons)]) < report['meshes']+len(report['accessories']):
    raise ValueError('Mesh lost')
(root/'port-report.json').write_text(json.dumps(report))
