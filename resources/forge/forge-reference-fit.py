"""Fit a staged GLB's rest shape to orthographic alpha masks in headless Blender.

Work directly on glTF primitives. An importer/exporter round trip can resample
animations and change skinning, material or extension data. Only the fitted
positions, normals and tangents get new binary storage. Coordinates are glTF Y-up.
"""
import json
import struct
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector


HEIGHT = 256
WIDTH = HEIGHT * 4
MAX_GLB = 128 * 1024**2
MAX_GEOMETRY = 500_000
VIEWS = {"front": (1, 0), "side": (0, -1), "check": (2**-.5, -(2**-.5))}


class FitError(Exception):
    pass


def require(ok, code="model"):
    if not ok:
        raise FitError(code)


def read_mask(path):
    require(path.stat().st_size <= 16 * 1024**2, "limit")
    with path.open("rb") as stream:
        header = stream.read(24)
    require(header[:16] == b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" and len(header) == 24, "mask")
    w, h = struct.unpack_from(">II", header, 16)
    require(0 < w <= 4096 and 0 < h <= 4096, "limit")
    image = bpy.data.images.load(str(path.resolve()), check_existing=False)
    try:
        require(tuple(image.size) == (w, h), "mask")
        rgba = np.empty(w*h*4, dtype=np.float32)
        image.pixels.foreach_get(rgba)
        # Blender pixels are bottom-up, as are projected scanlines.
        mask = rgba.reshape(h, w, 4)[:, :, 3] >= .5
    finally:
        bpy.data.images.remove(image)
    require(mask.any() and not mask.all(), "mask")
    ys = np.flatnonzero(mask.any(axis=1))
    xs = np.flatnonzero(mask.any(axis=0))
    height, width = ys[-1]-ys[0]+1, xs[-1]-xs[0]+1
    require(min(height, width) >= 4 and width / height <= WIDTH / HEIGHT, "mask")
    y = ys[0] + ((np.arange(HEIGHT)+.5)*height / HEIGHT).astype(int)
    x = np.floor((np.arange(WIDTH)+.5-WIDTH/2)*height/HEIGHT + xs[0]+width/2).astype(int)
    valid = (x >= 0) & (x < w)
    target = np.zeros((HEIGHT, WIDTH), bool)
    target[:, valid] = mask[np.ix_(y, x[valid])]
    require(target.any(), "mask")
    return target


def local_matrix(node):
    if "matrix" in node:
        return np.asarray(node["matrix"], float).reshape(4, 4).T
    x, y, z, w = node.get("rotation", [0, 0, 0, 1])
    return np.asarray(Matrix.LocRotScale(
        Vector(node.get("translation", [0]*3)), Quaternion((w, x, y, z)),
        Vector(node.get("scale", [1]*3))), float)


def world_matrices(doc):
    nodes = doc["nodes"]
    require(len(nodes) <= 10_000, "limit")
    roots = doc["scenes"][doc.get("scene", 0)]["nodes"]
    work = [(i, np.eye(4)) for i in roots]
    world = {}
    while work:
        i, parent = work.pop()
        require(0 <= i < len(nodes) and i not in world)
        node = nodes[i]
        world[i] = parent @ local_matrix(node)
        work.extend((child, world[i]) for child in node.get("children", []))
    return world


def transform(points, matrix):
    return points @ matrix[:3, :3].T + matrix[:3, 3]


def parse_object(obj):
    require("uri" not in obj or str(obj["uri"]).startswith("data:"), "unsupported")
    return obj


class Model:
    def __init__(self):
        path = Path("input.glb")
        require(path.stat().st_size <= MAX_GLB, "limit")
        data = path.read_bytes()
        magic, version, size, length, kind = struct.unpack_from("<4sIII4s", data)
        require((magic, version, size, kind) == (b"glTF", 2, len(data), b"JSON"))
        require(length <= 16_000_000, "limit")
        self.doc = doc = json.loads(data[20:20+length], object_hook=parse_object)
        size, kind = struct.unpack_from("<I4s", data, 20+length)
        self.binary = memoryview(data)[28+length:]
        require(kind == b"BIN\0" and size == len(self.binary))
        require(len(doc["buffers"]) == 1 and "uri" not in doc["buffers"][0], "unsupported")
        self.length = doc["buffers"][0]["byteLength"]
        require(0 <= size-self.length < 4)
        compressed = {"KHR_draco_mesh_compression", "EXT_meshopt_compression",
                      "KHR_meshopt_compression", "EXT_mesh_gpu_instancing"}
        require(not compressed.intersection(doc.get("extensionsUsed", [])), "unsupported")
        self.load_geometry()

    def array(self, index, kind, types, limit=MAX_GEOMETRY):
        require(0 <= index < len(self.doc["accessors"]))
        a = self.doc["accessors"][index]
        require(a["type"] == kind and a["componentType"] in types and "sparse" not in a, "unsupported")
        view = self.doc["bufferViews"][a["bufferView"]]
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]])
        cols = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[kind]
        n, width = a["count"], cols*dtype.itemsize
        require(0 < n <= limit, "limit")
        offset, start = a.get("byteOffset", 0), view.get("byteOffset", 0)
        stride = view.get("byteStride", width)
        require(view["buffer"] == 0 and start >= 0 and offset >= 0 and width <= stride <= 252)
        require(offset+(n-1)*stride+width <= view["byteLength"] <= self.length-start)
        return np.ndarray((n, cols), dtype, self.binary, start+offset, (stride, dtype.itemsize))

    def bind(self, skin, world):
        # The glTF skin replaces the mesh node transform. In a rest pose,
        # joint_world * inverse_bind maps every joint to the same mesh space.
        require(0 < len(skin["joints"]) <= 10_000, "limit")
        joint = np.stack([world[i] for i in skin["joints"]])
        if "inverseBindMatrices" in skin:
            inv = self.array(skin["inverseBindMatrices"], "MAT4", [5126], 10_000)
            require(len(inv) == len(joint))
            joint = joint @ inv.reshape(-1, 4, 4).transpose(0, 2, 1)
        require(np.allclose(joint, joint[0], atol=2e-4, rtol=2e-4), "unsupported")
        return joint[0]

    def load_geometry(self):
        doc = self.doc
        world = world_matrices(doc)
        positions, faces, self.parts = [], [], []
        total = count = 0
        meshes, binds = set(), {}
        for i, matrix in world.items():
            node = doc["nodes"][i]
            if "mesh" not in node:
                continue
            # A shared primitive may have two incompatible world-space fits.
            require(node["mesh"] not in meshes, "unsupported")
            meshes.add(node["mesh"])
            mesh = doc["meshes"][node["mesh"]]
            require(not any(node.get("weights", mesh.get("weights", []))), "unsupported")
            skin = node.get("skin")
            if skin is not None:
                if skin not in binds:
                    binds[skin] = self.bind(doc["skins"][skin], world)
                matrix = binds[skin]
            require(np.isfinite(matrix).all() and np.linalg.cond(matrix[:3, :3]) < 1e6)
            start, joints, ranges = total, set(), []
            for prim in mesh["primitives"]:
                require(prim.get("mode", 4) == 4, "unsupported")
                attributes = prim["attributes"]
                p = self.array(attributes["POSITION"], "VEC3", [5126])
                require(total+len(p) <= MAX_GEOMETRY, "limit")
                if skin is not None and len(joints) < 2:
                    ids = self.array(attributes["JOINTS_0"], "VEC4", [5121, 5123])
                    weights = self.array(attributes["WEIGHTS_0"], "VEC4", [5121, 5123, 5126])
                    require(len(ids) == len(weights) == len(p))
                    joints.update(np.unique(ids[weights > 0]).tolist())
                if "indices" in prim:
                    idx = self.array(prim["indices"], "SCALAR", [5121, 5123, 5125], MAX_GEOMETRY*3)
                else:
                    idx = np.arange(len(p))
                require(idx.size % 3 == 0 and idx.max() < len(p))
                count += idx.size // 3
                require(count <= MAX_GEOMETRY, "limit")
                positions.append(transform(p, matrix))
                faces.append(idx.reshape(-1, 3).astype(np.int32) + total)
                ranges.append((attributes, slice(total, total+len(p))))
                total += len(p)
            self.parts.append((slice(start, total), matrix, ranges, len(joints) > 1))
        require(total > 0)
        points = np.concatenate(positions)
        require(np.isfinite(points).all())
        self.tris = np.concatenate(faces)
        self.used = np.zeros(total, bool)
        self.used[self.tris] = True
        self.origin = (points[self.used].min(0) + points[self.used].max(0)) / 2
        self.scale = np.ptp(points[self.used, 1])
        require(self.scale > 1e-9)
        self.points = (points-self.origin) / self.scale
        # Fit the tallest mesh and articulated parts. Keep separate rigid
        # attachments in their bind locations, including socketed accessories.
        primary = max(self.parts, key=lambda part: np.ptp(points[part[0], 1]))
        self.moving = np.zeros(total, bool)
        for part in self.parts:
            if part is primary or part[3]:
                self.moving[part[0]] = True

    def append(self, binary, attrs, name, values):
        # Appending keeps shared or interleaved source data intact.
        doc = self.doc
        view = len(doc["bufferViews"])
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary),
                                   "byteLength": values.nbytes, "target": 34962})
        binary.extend(values.tobytes())
        attrs[name] = len(doc["accessors"])
        accessor = {"bufferView": view, "componentType": 5126,
                    "count": len(values), "type": f"VEC{values.shape[1]}"}
        if name == "POSITION":
            accessor.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        doc["accessors"].append(accessor)

    def write(self, points, scales, shear):
        doc = self.doc
        binary = bytearray(self.binary)
        for span, matrix, ranges, _ in self.parts:
            if not self.moving[span.start]:
                continue
            inv = np.linalg.inv(matrix)
            for attrs, region in ranges:
                local = transform(points[region]*self.scale + self.origin, inv).astype("<f4")
                require(np.isfinite(local).all())
                self.append(binary, attrs, "POSITION", local)
                # J = [[sx, hx, 0], [0, 1, 0], [0, hz, sz]] is the world-space
                # derivative of our height-dependent deformation. Transform
                # tangents by J, split normals by inv(J).T, preserving seams.
                sx, sz = scales[region].T
                hx, hz = shear[region].T
                for name, kind in (("NORMAL", "VEC3"), ("TANGENT", "VEC4")):
                    if name not in attrs:
                        continue
                    values = self.array(attrs[name], kind, [5126]).copy()
                    require(len(values) == len(local))
                    if name == "NORMAL":
                        n = values[:, :3] @ inv[:3, :3]
                        n[:, 0] /= sx
                        n[:, 2] /= sz
                        n[:, 1] -= hx*n[:, 0] + hz*n[:, 2]
                        result = n @ matrix[:3, :3]
                    else:
                        t = values[:, :3] @ matrix[:3, :3].T
                        t[:, 0] = sx*t[:, 0] + hx*t[:, 1]
                        t[:, 2] = sz*t[:, 2] + hz*t[:, 1]
                        result = t @ inv[:3, :3].T
                    norm = np.linalg.norm(result, axis=1, keepdims=True)
                    values[:, :3] = result / np.maximum(norm, 1e-12)
                    require(np.isfinite(values).all())
                    self.append(binary, attrs, name, values)
        doc["buffers"][0]["byteLength"] = len(binary)
        raw = json.dumps(doc, separators=(",", ":"), allow_nan=False).encode()
        raw += b" " * (-len(raw) % 4)
        length = 28+len(raw)+len(binary)
        require(length <= MAX_GLB and len(raw) <= 16_000_000, "limit")
        with Path("fit.glb").open("xb") as out:
            out.write(struct.pack("<4sIII4s", b"glTF", 2, length, len(raw), b"JSON"))
            out.write(raw)
            out.write(struct.pack("<I4s", len(binary), b"BIN\0"))
            out.write(binary)


class Projection:
    """Cache triangle crossings. Heights stay fixed for every candidate."""

    def __init__(self, model):
        y = (model.points[:, 1]+.5)*HEIGHT
        tri = model.tris
        indices = np.take_along_axis(tri, np.argsort(y[tri], axis=1), axis=1)
        a, b, c = indices.T
        start, end = np.ceil(y[a]-.5).astype(int), np.ceil(y[c]-.5).astype(int)
        counts = end-start
        size = counts.sum()
        require(0 < size <= 4_000_000, "limit")
        face = np.repeat(np.arange(len(tri), dtype=np.int32), counts)
        row = np.arange(size) + (start - np.cumsum(counts) + counts)[face]
        self.row = row.astype(np.int32)* (WIDTH+1)
        a, b, c = a[face], b[face], c[face]
        low = row+.5 < y[b]

        def edge(i, j):
            t = (row+.5-y[i]) / (y[j]-y[i])
            return i, j, t

        self.one = edge(a, c)
        self.two = edge(np.where(low, a, b), np.where(low, b, c))
        self.used = model.used

    def draw(self, points, view):
        x, z = VIEWS[view]
        p = (points[:, 0]*x + points[:, 2]*z)*HEIGHT
        visible = p[self.used]
        require(np.ptp(visible) <= WIDTH, "unsupported")
        p += (WIDTH-visible.max()-visible.min())/2

        def cross(edge):
            i, j, t = edge
            return np.ceil(p[i] + t*(p[j]-p[i]) - .5).astype(np.int32)

        first, second = cross(self.one), cross(self.two)
        size = HEIGHT*(WIDTH+1)
        starts = np.bincount(self.row+np.minimum(first, second), minlength=size)
        ends = np.bincount(self.row+np.maximum(first, second), minlength=size)
        return np.cumsum(starts-ends).reshape(HEIGHT, WIDTH+1)[:, :WIDTH] > 0


def extent(mask):
    return np.where(mask.any(1), WIDTH-mask.argmax(1)-mask[:, ::-1].argmax(1), 0)


def score(views, targets):
    scores = {name: float((mask & targets[name]).sum() / (mask | targets[name]).sum())
              for name, mask in views.items()}
    scores["mean"] = (scores["front"] + scores["side"])*.5
    return scores


def correction(actual, target, knots):
    # Penalize curvature to keep neighboring bands continuous. Thin or
    # disconnected tips should not determine the scale of the whole body.
    a, b = extent(actual), extent(target)
    valid = (a > 2) & (b > 2)
    weights = np.minimum(a, b).clip(0, HEIGHT/2)*valid / HEIGHT
    error = np.clip((b-a) / np.maximum(a, 1), -.40, .55)
    if knots == 1:
        return np.full(2, np.dot(error, weights) / (weights.sum() + .01))
    grid = np.linspace(0, 1, knots)
    t = (np.arange(HEIGHT)+.5)/HEIGHT
    basis = np.maximum(0, 1-np.abs(t[:, None]-grid)*(knots-1))
    penalty = np.diff(np.eye(knots), 2, axis=0)
    left = basis.T * weights
    system = left @ basis + .18*penalty.T @ penalty + .04*np.eye(knots)
    return np.linalg.solve(system, left @ error)


def safe_shape(base, fitted, tri):
    def edges(points):
        a, b, c = tri.T
        return points[b]-points[a], points[c]-points[a]

    b, c = edges(base)
    u, v = edges(fitted)
    for old, new in ((b, u), (c, v), (b-c, u-v)):
        ref, now = (old*old).sum(1), (new*new).sum(1)
        if ((now < .5**2*ref-1e-15) | (now > 1.75**2*ref+1e-15)).any():
            return False
    old, new = np.cross(b, c), np.cross(u, v)
    # Do not invert a triangle or squash its area to a sliver.
    return ((old*new).sum(1) >= .25*(old*old).sum(1)-1e-20).all()


class Profile:
    """Bound both horizontal movement and shear, including at far extremities.

    A width jump below an arm can otherwise pull just the fingertips outward.
    Limit changes over each vertical interval according to the furthest
    affected vertex, then interpolate the same field for every mesh.
    """
    def __init__(self, height, relative, moving):
        self.grid = np.linspace(0, 1, 61)
        self.n = len(self.grid)-1
        self.segment = (height*self.n).astype(int).clip(0, self.n-1)
        self.u = (height*self.n-self.segment).clip(0, 1)[:, None]
        radius = np.full((self.n, 2), .01)
        np.maximum.at(radius, self.segment[moving], np.abs(relative[moving]))
        nearby = np.maximum(np.vstack((radius[:1], radius)), np.vstack((radius, radius[-1:])))
        self.cap = .05 / nearby
        self.slope = .35 / (radius*self.n)

    def limit(self, profile):
        values = np.clip(profile, np.maximum(.65, 1-self.cap), np.minimum(1.45, 1+self.cap))
        # First limit segments that cross from shrinking to expanding.
        for i, bound in enumerate(self.slope):
            left, right = values[i]-1, values[i+1]-1
            ratio = np.minimum(1, bound/np.maximum(np.abs(left-right), 1e-9))
            values[i:i+2] = 1+(values[i:i+2]-1)*np.where(left*right < 0, ratio, 1)
        # The upper and lower Lipschitz envelopes pull outliers towards rest.
        above, below = np.maximum(values, 1), np.minimum(values, 1)
        for a, b in ((range(self.n), 1), (range(self.n, 0, -1), -1)):
            for i in a:
                bound = self.slope[min(i, i+b)]
                above[i+b] = np.minimum(above[i+b], above[i]+bound)
                below[i+b] = np.maximum(below[i+b], below[i]-bound)
        values = above+below-1
        gradient = np.diff(values, axis=0)[self.segment]
        return values, values[self.segment]+self.u*gradient, gradient*self.n


def comparison(target, original, fitted):
    """A common crop keeps trial and baseline silhouettes at the same scale."""
    import base64
    import zlib

    visible = np.flatnonzero((target | original | fitted).any(axis=0))
    crop = slice(max(0, visible[0]-4), min(WIDTH, visible[-1]+5))
    palette = np.array([[0, 0, 0, 0], [83, 204, 250, 255], [255, 148, 71, 255],
                        [220, 232, 242, 255]], dtype=np.uint8)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data))

    def encode(mask):
        image = palette[(target.astype(np.uint8) + 2*mask)[::-1, crop]]
        header = struct.pack(">IIBBBBB", image.shape[1], HEIGHT, 8, 6, 0, 0, 0)
        pixels = b"".join(b"\0"+row.tobytes() for row in image)
        png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) +
               chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))
        return base64.b64encode(png).decode("ascii")

    return [encode(original), encode(fitted)]


def attachment_distances(model, fitted):
    """Unsigned, rest-pose distances from sampled fixed vertices to the body.

    Use the same vertices in both passes. The closest point can switch between
    facets or parts, so also report the largest change at any one sample.
    """
    from mathutils.bvhtree import BVHTree

    fixed = [span for span, *_ in model.parts if not model.moving[span.start]]
    if not fixed:
        return None
    # Share a fixed query budget across rigid meshes so a large prop does
    # not crowd out small attachments. Ignore unused accessor vertices.
    budget = 2048
    groups = np.linspace(0, len(fixed)-1, min(len(fixed), budget), dtype=int)
    quota = budget // len(groups)
    indices = []
    for index in groups:
        span = fixed[index]
        used = np.flatnonzero(model.used[span])+span.start
        if len(used):
            indices.extend(used[np.linspace(0, len(used)-1, min(len(used), quota), dtype=int)])
    if not indices:
        return None
    samples = model.points[indices].tolist()
    body = model.tris[model.moving[model.tris[:, 0]]]
    if not len(body):
        return None

    def distances(points):
        # Build one tree at a time. Coordinates are normalized by model
        # height, then converted back to glTF metres for the report.
        tree = BVHTree.FromPolygons(points, body, all_triangles=True)
        return np.asarray([tree.find_nearest(p)[3] for p in samples], dtype=float) * model.scale

    before = distances(model.points)
    after = before if fitted is model.points else distances(fitted)
    valid = np.isfinite(before) & np.isfinite(after)
    if not valid.any():
        return None
    before, after = before[valid], after[valid]
    return dict(parts=len(fixed), samples=len(before), before=float(before.min()),
                after=float(after.min()), maxChange=float(np.abs(after-before).max()))


def fit(model, targets):
    projection = Projection(model)
    source = model.points
    anchor = (source[model.moving].min(0) + source[model.moving].max(0))*.5
    axes = [0, 2]
    relative = source[:, axes] - anchor[axes]
    best = source
    masks = {name: projection.draw(source, name) for name in ("front", "side")}
    initial = masks.copy()
    before = score(masks, targets)
    current = before
    profile = Profile(source[:, 1]+.5, relative, model.moving)
    field = np.ones((len(profile.grid), 2))
    iterations = 0
    for knots in (1, 6, 13, 21, 21):
        offsets = []
        for name in ("front", "side"):
            changes = correction(masks[name], targets[name], knots)
            offsets.append(np.interp(profile.grid, np.linspace(0, 1, len(changes)), changes))
        delta = field * np.column_stack(offsets)
        for step in (1, .5, .25):
            iterations += 1
            trial_field, scales, slope = profile.limit(field + step*delta)
            candidate = source.copy()
            candidate[:, axes] = anchor[axes] + relative*scales
            candidate[~model.moving] = source[~model.moving]
            if np.max(np.abs(candidate-best)) < .0001:
                break
            trial = {name: projection.draw(candidate, name) for name in masks}
            value = score(trial, targets)
            if (value["mean"] > current["mean"] + .0001
                    and all(value[n] >= before[n] for n in masks)
                    and safe_shape(source, candidate, model.tris)):
                field, derivative = trial_field, slope
                best, factors, masks, current = candidate, scales, trial, value
                break

    # A holdout is evaluated only at the end. It never guides the solve.
    if "check" in targets:
        initial["check"] = projection.draw(source, "check")
        masks["check"] = projection.draw(best, "check")
        before, current = score(initial, targets), score(masks, targets)
    # Subpixel rasterization differences alone can improve a matching model.
    improved = (current["mean"] >= before["mean"] + .005
                and current.get("check", 0) >= before.get("check", 0))
    if improved:
        model.write(best, factors, derivative*relative)
    images = {name: comparison(target, initial[name], masks[name]) for name, target in targets.items()}
    report = dict(improved=improved, before=before, after=current, iterations=iterations,
                  images=images, vertices=len(source), triangles=len(model.tris))
    del projection
    attachments = attachment_distances(model, best)
    if attachments is not None:
        report["attachments"] = attachments
    return report


def main():
    require(not any(Path(p).exists() for p in ("fit.glb", "report.json")), "output")
    try:
        targets = {name: read_mask(Path(name+".png")) for name in VIEWS
                   if name != "check" or Path("check.png").exists()}
    except FitError:
        raise
    except Exception as error:
        raise FitError("mask") from error
    report = fit(Model(), targets)
    with Path("report.json").open("x", encoding="utf8") as out:
        json.dump(report, out, allow_nan=False)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        code = str(error) if isinstance(error, FitError) else "model"
        print("FORGE_FIT_ERROR=" + code, flush=True)
        raise
