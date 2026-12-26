"""Local end-to-end test: python scripts/test-forge-reference-fit.py --blender PATH

Requires Blender, Python 3.10+, NumPy and Pillow 10+. Only the synthetic starting GLB
and two alpha silhouettes enter the fit job. No reference model is exported.
Use --starter PATH.glb to also benchmark a generic starter at rest.
"""
import argparse
import base64
from io import BytesIO
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import sys

for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[key] = "2"

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / ".local/tmp"
WORKER = ROOT / "resources/forge/forge-reference-fit.py"
VIEWS = {"front": 0, "side": 90, "check": 45, "reverse": -64, "stride": 31}
SIZE = 448


def workdirs(root):
    global OUT, STARTER
    OUT, STARTER = root / "fit-proof", root / "fit-starter"


def mannequin(target):
    """Make a weatherproof overalls mannequin with a wrist cuff and a stride."""
    import bpy
    from mathutils import Matrix, Vector

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, 13
    bpy.ops.object.armature_add()
    rig = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bones = rig.data.edit_bones
    root = bones[0]
    root.name = "hips"
    for name, pivot in (("arm", (.34, 0, 1.62)), ("leg", (-.175, 0, .91))):
        bone = bones.new(name)
        bone.head, bone.tail = pivot, Vector(pivot) + Vector((0, 0, -.40))
        bone.parent = root
    bpy.ops.object.mode_set(mode='OBJECT')
    for name, axis, angle in (("arm", 'Y', -55), ("leg", 'X', -37)):
        bone = rig.pose.bones[name]
        for frame, degrees in ((1, 0), (13, angle)):
            pivot = Matrix.Translation(bone.head)
            bone.matrix = pivot @ Matrix.Rotation(math.radians(degrees), 4, axis) @ pivot.inverted() @ bone.bone.matrix_local
            bone.keyframe_insert(data_path="rotation_quaternion", frame=frame)

    vertices, faces, joints = [], [], []

    def shell(group, rings):
        # Axial sections (height, x, y, radii). Cap both ends.
        n = 24
        start = len(vertices)
        for z, x, y, rx, ry in rings:
            for i in range(n):
                a = i * 2 * math.pi / n
                vertices.append((x + rx * math.cos(a), y + ry * math.sin(a), z))
                joints.append(group)
        for j in range(start, len(vertices) - n, n):
            for i in range(n):
                a, b = j + i, j + (i + 1) % n
                faces.extend(((a, b, b+n), (a, b+n, a+n)))
        top = len(vertices) - n
        for i in range(1, n-1):
            faces.extend(((start, start+i+1, start+i), (top, top+i, top+i+1)))

    def finish(name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        for joint in sorted(set(joints)):
            obj.vertex_groups.new(name=joint).add([i for i, j in enumerate(joints) if j == joint], 1., 'REPLACE')
        obj.modifiers.new("Skin", "ARMATURE").object = rig
        obj.parent = rig
        vertices.clear()
        faces.clear()
        joints.clear()

    # The reference changes garment cut, boots and helmet independently.
    def profile(rows):
        return [(z, 0, 0, *(after if target else before)) for z, before, after in rows]

    shell("hips", profile([
        (.83, (.23, .14), (.26, .17)), (.94, (.26, .15), (.30, .20)),
        (1.08, (.23, .14), (.26, .17)), (1.21, (.21, .13), (.24, .17)),
        (1.47, (.25, .15), (.30, .21)), (1.58, (.31, .16), (.36, .22)),
        (1.66, (.30, .13), (.33, .18)), (1.73, (.11, .10), (.12, .13)),
        (1.80, (.10, .09), (.10, .10))]))
    shell("hips", profile([
        (1.75, (.08, .10), (.10, .12)), (1.81, (.14, .14), (.18, .15)),
        (1.94, (.15, .16), (.20, .17)), (2.03, (.12, .12), (.17, .14)),
        (2.07, (.07, .07), (.10, .08))]))
    for side in (-1, 1):
        x = side * .175
        leg = "leg" if side < 0 else "hips"
        arm = "arm" if side > 0 else "hips"
        shell(leg, [(z, x, 0, r, r * 1.1) for z, r in [
            (.07, .087), (.26, .089), (.43, .113 if target else .097),
            (.54, .105), (.79, .153 if target else .119), (.97, .123)]])
        shell(leg, [(z, x, y, r, d) for z, y, r, d in [
            (0, -.07, .119 if target else .10, .198 if target else .17),
            (.09, -.07, .115 if target else .10, .19 if target else .17),
            (.18, 0, .102, .111), (.24, 0, .098, .10)]])
        shell(arm, [(z, side * cx, 0, r, r * 1.12) for z, cx, r in [
            (.91, .56, .045), (1.02, .55, .069), (1.11, .54, .06),
            (1.23, .51, .094 if target else .08), (1.33, .48, .092),
            (1.51, .403, .126 if target else .091), (1.62, .35, .118 if target else .091),
            (1.67, .33, .073)]])
    finish("Body")
    shell("arm", [(1.036, .55, 0, .086, .092), (1.10, .54, 0, .086, .092)])
    shell("arm", [(1.045, .55, -.089, .046, .02), (1.09, .55, -.089, .046, .02)])
    finish("Cuff")
    scene.frame_set(1)
    if not target:
        bpy.ops.export_scene.gltf(filepath=str(OUT / "fit/input.glb"), export_format="GLB",
                                  export_animation_mode='ACTIVE_ACTIONS', export_force_sampling=True)


def raster(points, triangles, degrees):
    """Orthographic triangle coverage on a fixed, world-registered pixel grid."""
    angle = math.radians(degrees)
    x, y, z = points.T
    xy = np.column_stack((x * math.cos(angle) + y * math.sin(angle), 1.035 - z))
    xy = xy * (SIZE / 2.4) + SIZE / 2
    result = np.zeros((SIZE, SIZE), dtype=bool)
    # Scan rows at pixel centres, accumulating each triangle's horizontal span.
    for tri in xy[triangles]:
        low, mid, high = tri[np.argsort(tri[:, 1])]
        for a, b in ((low, mid), (mid, high)):
            for row in range(math.ceil(a[1] - .5), math.ceil(b[1] - .5)):
                t = row + .5
                first = a[0] + (b[0] - a[0]) * ((t - a[1]) / (b[1] - a[1]))
                last = low[0] + (high[0] - low[0]) * ((t - low[1]) / (high[1] - low[1]))
                left, right = sorted((first, last))
                result[row, math.ceil(left - .5):math.ceil(right - .5)] = True
    return result


def geometry(objects):
    import bpy

    graph = bpy.context.evaluated_depsgraph_get()
    points, triangles = [], []
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.data
        xyz = np.array([evaluated.matrix_world @ v.co for v in mesh.vertices])
        faces = np.array([t.vertices[:] for t in mesh.loop_triangles])
        triangles.append(faces + sum(map(len, points)))
        points.append(xyz)
    return points, np.vstack(triangles)


def sample_starter(name):
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(STARTER / (name + ".glb")))
    scene = bpy.context.scene
    rigs = [o for o in scene.objects if o.type == "ARMATURE"]
    for rig in rigs:
        rig.data.pose_position = 'REST'
    widgets = {b.custom_shape for rig in rigs for b in rig.pose.bones}
    objects = [o for o in scene.objects if o.type == "MESH" and o not in widgets]
    points, triangles = geometry(objects)
    xyz = np.vstack(points)
    xyz -= (xyz.min(0) + xyz.max(0)) * .5
    xyz *= 2.07 / np.ptp(xyz[:, 2])
    xyz[:, 2] += 1.035
    masks = {k: raster(xyz, triangles, angle) for k, angle in VIEWS.items() if k != "stride"}
    np.savez_compressed(STARTER / (name + ".npz"), **masks)


def sample(label, filename=None):
    import bpy

    if filename:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(OUT / "fit" / filename))
    scene = bpy.context.scene
    objects = [bpy.data.objects[name] for name in ("Body", "Cuff")]
    rig = objects[0].find_armature()
    assert rig and objects[1].find_armature() == rig
    data = {}
    for pose in (False, True):
        rig.data.pose_position = 'POSE' if pose else 'REST'
        # The imported glTF may start at frame zero instead of one.
        scene.frame_set(int(round(rig.animation_data.action.frame_range[1])))
        points, triangles = geometry(objects)
        body, cuff = points
        # Distance to the nearest body vertex, independent of rig transforms.
        gap = np.linalg.norm(cuff[:, None] - body[None], axis=2).min()
        key = "posed" if pose else "rest"
        data[key + "_gap"] = gap
        data[key + "_cuff"] = cuff
        for view, degrees in VIEWS.items():
            if (view == "stride") == pose:
                data[view] = raster(np.vstack(points), triangles, degrees)
    assert np.linalg.norm((data["posed_cuff"] - data["rest_cuff"]).mean(axis=0)) > .25, "Missing cuff motion"
    np.savez_compressed(OUT / (label + ".npz"), **data)


def render_comparison(target, start, fit, metrics, *, title="Reference fitting   /   synthetic rig", rows=None, out=None):
    from PIL import Image, ImageDraw, ImageFont

    rows = rows or [("front", "Front"), ("side", "Side"), ("reverse", "Unseen  -64°"), ("stride", "Stride  31°")]
    w, h = 1024, 128 + len(rows) * 291
    canvas = Image.new("RGB", (w, h), "#101922")
    pen = ImageDraw.Draw(canvas)

    def label(x, y, text, size=21, color="#ecf1f8"):
        try:
            face = ImageFont.truetype("segoeui.ttf", size)
        except OSError:
            face = ImageFont.load_default(size=size)
        pen.text((x, y), text, fill=color, font=face)

    label(34, 16, title, 33)
    label(35, 73, "Silhouette IoU", 19, "#a0b2c3")
    for i, text in enumerate(("Target", "Before", "After")):
        label(257 + i * 270, 71, text, 22)
    for row, (view, view_name) in enumerate(rows):
        y = 117 + row * 291
        pen.line((30, y, w-30, y), fill="#314352")
        label(32, y+95, view_name, 22)
        a, b = metrics[view]
        label(32, y+136, f"{100*a:.1f}%  →  {100*b:.1f}%", 20, "#7cdfc3")
        for col, masks in enumerate((target, start, fit)):
            truth, mask = target[view], masks[view]
            data = np.full((SIZE, SIZE, 3), (16, 25, 34), dtype=np.uint8)
            data[mask] = (218, 231, 241)
            data[mask & ~truth] = (252, 150, 91)
            data[truth & ~mask] = (74, 198, 227)
            canvas.paste(Image.fromarray(data).resize((273, 273), Image.Resampling.LANCZOS),
                         (175 + 270 * col, y+7))
    label(32, h-36, "Orange   excess", 18, "#fc965b")
    label(216, h-36, "Blue   missing", 18, "#4ac6e3")
    label(398, h-36, "White   overlap", 18)
    canvas.save((out or OUT) / "comparison.png")


def verify_glb():
    """Check that original skin, animation, topology and accessory bytes survive."""
    def read(file):
        data = (OUT / "fit" / file).read_bytes()
        size = struct.unpack_from("<I", data, 12)[0]
        return json.loads(data[20:20+size]), data[28+size:]

    start, old = read("input.glb")
    fit, new = read("fit.glb")
    assert start["animations"] and start["skins"]
    assert new.startswith(old), "Unexpected change to existing binary data"
    for key in ("nodes", "skins", "animations"):
        assert start[key] == fit[key], key
    for key in ("accessors", "bufferViews"):
        assert start[key] == fit[key][:len(start[key])], key
    for before, after in zip(start["meshes"], fit["meshes"], strict=True):
        if before["name"] == "Body":
            for a, b in zip(before["primitives"], after["primitives"], strict=True):
                assert a["attributes"].pop("POSITION") != b["attributes"].pop("POSITION")
                for key in ("NORMAL", "TANGENT"):
                    if key in a["attributes"]:
                        assert a["attributes"].pop(key) != b["attributes"].pop(key)
        assert before == after, before["name"]


def iou(target, start, fit, views):
    scores = {}
    for name in views:
        truth = target[name]
        scores[name] = [float((m[name] & truth).sum() / (m[name] | truth).sum()) for m in (start, fit)]
    return scores


def compare_starter():
    # Different origin and scale. Center every view on its opaque bounds.
    rows = [("front", "Front"), ("side", "Side"), ("check", "Unseen +45°"), ("reverse", "Unseen -64°")]

    def registered(path):
        result = {}
        with np.load(path) as data:
            for key, _ in rows:
                mask = data[key]
                cols = np.where(mask.any(axis=0))[0]
                shift = (mask.shape[1] - 1 - cols[0] - cols[-1]) // 2
                result[key] = np.roll(mask, shift, axis=1)
        return result

    target = registered(OUT / "target.npz")
    start, fit = [registered(STARTER / (name + ".npz")) for name in ("input", "fit")]
    scores = iou(target, start, fit, target.keys())
    for name in ("check", "reverse"):
        before, after = scores[name]
        assert after > before, f"Starter did not improve unseen {name}: {before} -> {after}"
    render_comparison(target, start, fit, scores, title="Reference fitting   /   generic starter",
                      rows=rows, out=STARTER)
    print(json.dumps(scores, indent=2))
    (STARTER / "metrics.json").write_text(json.dumps(scores, indent=2) + "\n", encoding="utf-8")


def verify(attachments):
    verify_glb()
    target, start, fit = [np.load(OUT / (name + ".npz")) for name in ("target", "start", "fitted")]
    scores = iou(target, start, fit, VIEWS)
    render_comparison(target, start, fit, scores)
    gaps = {}
    for pose in ("rest", "posed"):
        gaps[pose] = [float(m[pose + "_gap"]) for m in (start, fit)]
        np.testing.assert_allclose(start[pose + "_cuff"], fit[pose + "_cuff"], atol=1e-5)
        assert gaps[pose][1] <= gaps[pose][0] + .01, f"Detached cuff in {pose}"
    summary = {"iou": scores, "cuff_nearest_vertex_m": gaps, "attachments": attachments}
    print(json.dumps(summary, indent=2))
    (OUT / "metrics.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    for name, (a, b) in scores.items():
        assert b > a + .01, f"No useful gain for {name}: {a} -> {b}"


def check_report(job, report):
    """Recompute each IoU from the actual PNG pair displayed to the user."""
    from PIL import Image

    views = {"front", "side", "check"} if job == "regression" else {"front", "side"}
    assert set(report["images"]) == views, job
    for phase in ("before", "after"):
        scores = report[phase]
        assert all(0 <= scores[name] <= 1 for name in views), job
        assert math.isclose(scores["mean"], (scores["front"] + scores["side"]) / 2), job
    for name, pair in report["images"].items():
        targets = []
        for phase, encoded in zip(("before", "after"), pair, strict=True):
            with Image.open(BytesIO(base64.b64decode(encoded, validate=True))) as png:
                assert png.format == "PNG" and png.mode == "RGBA"
                rgba = np.asarray(png)
            # The two overlays must depict one target and the same crop.
            overlap = (rgba == [220, 232, 242, 255]).all(axis=2)
            missing = (rgba == [83, 204, 250, 255]).all(axis=2)
            excess = (rgba == [255, 148, 71, 255]).all(axis=2)
            union = overlap | missing | excess
            assert union.any() and np.array_equal(union, rgba[:, :, 3] != 0)
            assert math.isclose(overlap.sum() / union.sum(), report[phase][name]), (job, name, phase)
            targets.append(overlap | missing)
        np.testing.assert_array_equal(*targets)
    if job == "fit":
        cuff = report["attachments"]
        assert cuff["parts"] == 1 and cuff["samples"] > 1
        before, after, change = (cuff[k] for k in ("before", "after", "maxChange"))
        assert all(math.isfinite(x) and x >= 0 for x in (before, after, change))
        # Closest surface samples can switch. Check the largest paired change.
        assert .001 < change < .15 and abs(before - after) <= change + 1e-6, cuff


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blender", default="blender")
    parser.add_argument("--prepare", action="store_true", help="Only generate the fixture and references")
    parser.add_argument("--starter", type=Path, help="Additionally benchmark this starter GLB at rest")
    args = parser.parse_args()
    if args.starter and (not args.starter.is_file() or args.starter.suffix.lower() != ".glb"):
        parser.error("--starter needs a GLB file")
    # Isolate the full run, including Blender-generated masks and evaluated
    # poses. A failed command must never fall back to last run's files.
    TMP.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=TMP) as scratch:
        workdirs(Path(scratch))
        folders = [OUT, STARTER] if args.starter else [OUT]
        for folder in folders:
            published = TMP / folder.name
            published.mkdir(exist_ok=True)
            (published / "status.txt").write_text("Incomplete. Previous results are stale.\n", encoding="utf-8")
        run(args)
        for folder in folders:
            published = TMP / folder.name
            shutil.copytree(folder, published, dirs_exist_ok=True)
            status = "Inputs only. Previous results are stale." if args.prepare else "Passed"
            (published / "status.txt").write_text(status + "\n", encoding="utf-8")
            if not args.prepare:
                print(published / "comparison.png")


def run(args):
    from PIL import Image

    priority = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    cmd = [args.blender, "-b", "--factory-startup", "--disable-autoexec", "-t", "2",
           "--python-exit-code", "1", "--python"]
    def blender(action):
        subprocess.run([*cmd, __file__, "--", str(OUT.parent), action],
                       check=True, creationflags=priority, cwd=OUT)

    fit = OUT / "fit"
    fit.mkdir(parents=True, exist_ok=True)
    blender("prepare")
    jobs = ["fit", "noop", "regression"]
    if args.starter:
        jobs.append("starter")
    for job in jobs:
        source = "start" if job == "noop" else "target"
        directory = STARTER if job == "starter" else OUT / job
        directory.mkdir(exist_ok=True)
        model = args.starter if job == "starter" else fit / "input.glb"
        if model.resolve() != (directory / "input.glb").resolve():
            shutil.copyfile(model, directory / "input.glb")
        for view in ("front", "side", "check"):
            if view == "check" and job != "regression":
                continue
            label = "start" if view == "check" else source
            with np.load(OUT / (label + ".npz")) as masks:
                image = Image.new("RGBA", (SIZE, SIZE), "#306081")
                image.putalpha(Image.fromarray(masks[view].astype(np.uint8) * 255))
                image.save(directory / (view + ".png"))
        if args.prepare:
            continue
        subprocess.run([*cmd, str(WORKER)], check=True, creationflags=priority, cwd=directory)
        report = json.loads((directory / "report.json").read_text(encoding="utf-8"))
        print(job, {k: v for k, v in report.items() if k != "images"}, flush=True)
        assert (directory / "fit.glb").is_file() == report["improved"], job
        assert report["improved"] == (job in ("fit", "starter")), job
        check_report(job, report)
        if job == "regression":
            assert report["before"]["check"] > report["after"]["check"]
            assert report["before"]["mean"] < report["after"]["mean"]
        if job == "fit":
            blender("evaluate")
            verify(report["attachments"])
        elif job == "starter":
            blender("starter")
            compare_starter()
    if not args.prepare:
        print(f"{len(jobs)} cases passed", ", ".join(jobs))


if __name__ == "__main__":
    if "--" not in sys.argv:
        main()
        sys.exit(0)
    workdirs(Path(sys.argv[-2]))
    if sys.argv[-1] == "prepare":
        mannequin(True)
        sample("target")
        mannequin(False)
        sample("start", "input.glb")
    elif sys.argv[-1] == "evaluate":
        sample("fitted", "fit.glb")
    elif sys.argv[-1] == "starter":
        sample_starter("input")
        sample_starter("fit")
