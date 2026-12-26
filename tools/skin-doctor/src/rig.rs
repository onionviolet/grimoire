//! Native follow-through for the verified flared wardrobe topology.
use anyhow::{ensure, Context, Result};
use morphic::{
    kv3::{self, Value as V},
    model::*,
    resource::Resource,
    vfx_expr::attribute_token,
};
use std::collections::{HashMap, HashSet};
fn u(n: usize) -> V {
    V::UInt(n as u64)
}
fn a(x: &[f32]) -> V {
    V::Array(x.iter().map(|v| V::Double(*v as f64)).collect())
}
fn field<'a>(v: &'a mut V, k: &str) -> Result<&'a mut V> {
    v.get_mut(k).with_context(|| format!("missing {k}"))
}
fn arr<'a>(v: &'a mut V, k: &str) -> Result<&'a mut Vec<V>> {
    match field(v, k)? {
        V::Array(x) => Ok(x),
        _ => anyhow::bail!("array {k}"),
    }
}
fn block(bytes: &[u8], idx: usize, f: impl FnOnce(&mut V) -> Result<()>) -> Result<Vec<u8>> {
    let r = Resource::parse(bytes)?;
    let raw = r.get_block_by_index(idx).context("block")?;
    let mut v = kv3::decode(raw)?;
    f(&mut v)?;
    let packed = kv3::encode_v5_like(&v, &kv3::decode_lossless(raw)?)?;
    ensure!(kv3::decode(&packed)? == v, "KV3 readback {idx}");
    Ok(r.rebuild_with_block(idx, &packed)?)
}
const NAMES: [&str; 8] = [
    "hem_pin_L",
    "hem_pin_R",
    "waist_pin_L",
    "waist_pin_R",
    "hem_tip_L",
    "hem_tip_R",
    "waist_tip_L",
    "waist_tip_R",
];
const L: [f32; 4] = [11., 11., 3., 3.];
fn center(i: usize) -> [f32; 3] {
    let side = if i % 2 == 0 { 1. } else { -1. };
    let j = i % 4;
    let z = if j < 2 { 56. } else { 59. };
    [
        0.,
        side * if j < 2 { 8. } else { 5.5 },
        z - if i >= 4 { L[j] } else { 0. },
    ]
}
fn skeleton(v: &mut V, pelvis: &Bone) -> Result<()> {
    let sk = field(v, "m_modelSkeleton")?;
    ensure!(arr(sk, "m_boneName")?.len() == 105);
    for (i, name) in NAMES.iter().enumerate() {
        let [x, y, z] = center(i);
        let p = pelvis.inverse_bind.transform_point(Vec3 { x, y, z });
        arr(sk, "m_boneName")?.push(V::String(name.to_string()));
        arr(sk, "m_nParent")?.push(V::Int(if i < 4 { 7 } else { 101 + i as i64 }));
        arr(sk, "m_nFlag")?.push(u(4201672));
        arr(sk, "m_boneSphere")?.push(V::Double(18.));
        arr(sk, "m_bonePosParent")?.push(if i < 4 {
            a(&[p.x, p.y, p.z])
        } else {
            a(&[0., 0., -L[i - 4]])
        });
        arr(sk, "m_boneRotParent")?.push(if i < 4 {
            a(&[0.5, 0.5, 0.5, 0.5])
        } else {
            a(&[0., 0., 0., 1.])
        });
        arr(sk, "m_boneScaleParent")?.push(V::Double(1.));
    }
    let starts = arr(v, "m_remappingTableStarts")?;
    ensure!(starts.len() == 6 && starts[1].as_int() == Some(126));
    for s in starts.iter_mut().skip(1) {
        *s = u(s.as_int().context("start")? as usize + 8)
    }
    arr(v, "m_remappingTable")?.splice(105..105, (105..113).map(V::Int));
    Ok(())
}
fn mesh(v: &mut V) -> Result<()> {
    let bones = arr(field(v, "m_skeleton")?, "m_bones")?;
    ensure!(bones.len() == 105);
    for (i, name) in NAMES.iter().enumerate() {
        let mut row = bones[77].clone();
        let [x, y, z] = center(i);
        *field(&mut row, "m_boneName")? = V::String(name.to_string());
        *field(&mut row, "m_parentName")? =
            V::String(if i < 4 { "pelvis" } else { NAMES[i - 4] }.into());
        *field(&mut row, "m_invBindPose")? = a(&[1., 0., 0., -x, 0., 1., 0., -y, 0., 0., 1., -z]);
        *field(&mut row, "m_flSphereRadius")? = V::Double(18.);
        let bbox = field(&mut row, "m_bbox")?;
        *field(bbox, "m_vecCenter")? = a(&[0.; 3]);
        *field(bbox, "m_vecSize")? = a(&[24.; 3]);
        bones.push(row);
    }
    Ok(())
}
fn shift(v: &mut V) -> Result<()> {
    if let V::Array(items) = v {
        for x in items {
            shift(x)?
        }
    } else {
        let n = v.as_int().context("node")?;
        ensure!((0..10).contains(&n));
        if n >= 6 {
            *v = u(n as usize + 4)
        }
    }
    Ok(())
}
fn physics(root: &mut V) -> Result<()> {
    let fe = field(root, "m_pFeModel")?;
    for (k, old, n) in [
        ("m_nNodeCount", 10, 18),
        ("m_nStaticNodes", 6, 10),
        ("m_nFirstPositionDrivenNode", 10, 18),
        ("m_nTreeDepth", 2, 3),
    ] {
        let x = field(fe, k)?;
        ensure!(x.as_int() == Some(old));
        *x = u(n);
    }
    for k in [
        "m_CtrlName",
        "m_CtrlHash",
        "m_NodeInvMasses",
        "m_NodeIntegrator",
        "m_InitPose",
        "m_SkelParents",
    ] {
        let row = arr(fe, k)?;
        ensure!(row.len() == 10);
        let mut out = row[..6].to_vec();
        for (i, name) in NAMES.iter().enumerate() {
            if i == 4 {
                out.extend_from_slice(&row[6..]);
            }
            let [x, y, z] = center(i);
            let mut item = row[if i < 4 { 4 } else { 8 }].clone();
            match k {
                "m_CtrlName" => item = V::String(name.to_string()),
                "m_CtrlHash" => item = u(attribute_token(name) as usize),
                "m_SkelParents" => item = V::Int(if i < 4 { -1 } else { i as i64 + 2 }),
                "m_InitPose" => item = a(&[x, y, z, 1., 0., 0., 0., 1.]),
                "m_NodeIntegrator" if i >= 4 => {
                    *field(&mut item, "flPointDamping")? = V::Double(0.125);
                    *field(&mut item, "flGravity")? = V::Double(if i < 6 { 260. } else { 100. });
                    for key in ["flAnimationForceAttraction", "flAnimationVertexAttraction"] {
                        *field(&mut item, key)? = V::Double(if i < 6 { 0.125 } else { 0.25 });
                    }
                }
                _ => {}
            }
            out.push(item);
        }
        *row = out;
    }
    let rods = arr(fe, "m_Rods")?;
    ensure!(rods.len() == 5);
    for rod in rods.iter_mut() {
        shift(field(rod, "nNode")?)?
    }
    for (i, length) in L.iter().enumerate() {
        let mut rod = rods[2].clone();
        *field(&mut rod, "nNode")? = V::Array(vec![u(6 + i), u(14 + i)]);
        for k in ["flMaxDist", "flMinDist"] {
            *field(&mut rod, k)? = V::Double(*length as f64);
        }
        rods.push(rod);
    }
    let simd = arr(fe, "m_SimdRods")?;
    for r in simd.iter_mut() {
        shift(field(r, "nNode")?)?
    }
    let mut r = simd[0].clone();
    *field(&mut r, "nNode")? = V::Array(vec![
        V::Array((6..10).map(u).collect()),
        V::Array((14..18).map(u).collect()),
    ]);
    for k in ["f4MinDist", "f4MaxDist"] {
        *field(&mut r, k)? = a(&L)
    }
    simd.push(r);
    let twists = arr(fe, "m_Twists")?;
    ensure!(twists.len() == 8);
    for t in twists.iter_mut() {
        for k in ["nNodeOrient", "nNodeEnd"] {
            shift(field(t, k)?)?
        }
    }
    for i in 0..4 {
        for rev in 0..2 {
            let mut t = twists[4 + rev].clone();
            *field(&mut t, "nNodeOrient")? = u(6 + i + 8 * rev);
            *field(&mut t, "nNodeEnd")? = u(14 + i - 8 * rev);
            twists.push(t);
        }
    }
    let wind = arr(fe, "m_DynNodeWindBases")?;
    for w in wind.iter_mut() {
        for k in ["nNodeX0", "nNodeX1", "nNodeY0", "nNodeY1"] {
            shift(field(w, k)?)?
        }
    }
    for i in 0..4 {
        let mut w = wind[2].clone();
        *field(&mut w, "nNodeX0")? = u(14 + i);
        *field(&mut w, "nNodeX1")? = u(6 + i);
        wind.push(w);
    }
    *arr(fe, "m_TreeParents")? = (0..15)
        .map(|i| u(if i == 14 { 65535 } else { 8 + i / 2 }))
        .collect();
    *arr(fe, "m_TreeCollisionMasks")? = vec![u(15); 15];
    let tree = arr(fe, "m_TreeChildren")?;
    for i in 0..7 {
        let mut pair = tree[0].clone();
        *field(&mut pair, "nChild")? = V::Array(vec![u(2 * i + 1), u(2 * i)]);
        if i < 3 {
            tree[i] = pair
        } else {
            tree.push(pair)
        }
    }
    *arr(fe, "m_SourceElems")? = vec![u(0); 8];
    Ok(())
}
fn root(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i]
    }
    i
}
pub(super) fn islands(pos: &[[f32; 3]], idx: &[u32]) -> Result<HashMap<usize, Vec<usize>>> {
    let mut parent: Vec<_> = (0..pos.len()).collect();
    let mut weld = HashMap::new();
    for (k, &i) in idx.iter().enumerate() {
        let i = i as usize;
        ensure!(i < pos.len());
        let key = pos[i].map(|x| (x * 1000.).round() as i32);
        let j = *weld.entry(key).or_insert(i);
        for v in [j, idx[k - k % 3] as usize] {
            let aa = root(&mut parent, i);
            let bb = root(&mut parent, v);
            parent[aa] = bb;
        }
    }
    let mut groups = HashMap::<usize, Vec<usize>>::new();
    for &i in idx {
        groups
            .entry(root(&mut parent, i as usize))
            .or_default()
            .push(i as usize)
    }
    Ok(groups)
}
fn skirt(pos: &[[f32; 3]], idx: &[u32]) -> Result<HashSet<usize>> {
    let groups = islands(pos, idx)?;
    let mut found = groups.values().filter(|g| g.len() == 4572 * 3);
    let ids = found.next().context("skirt topology")?;
    ensure!(
        found.next().is_none() && ids.iter().any(|&i| pos[i][1].abs() > 11.),
        "expected flared skirt"
    );
    Ok(ids.iter().copied().collect())
}
fn smooth(t: f32) -> f32 {
    let t = t.clamp(0., 1.);
    t * t * (3. - 2. * t)
}
// Clone the skinned cloth draw. The gun stream has no blend weights.
pub(super) fn jewel(
    bytes: &[u8],
    bone: u16,
    c: [f32; 3],
    size: f32,
    material: &str,
) -> Result<Vec<u8>> {
    let mut vb = VertexBuffer {
        texcoords: vec![vec![]],
        ..Default::default()
    };
    let mut indices = vec![];
    for side in [-1f32, 1.] {
        for i in 0..8 {
            let at = |j: usize| {
                let angle = j as f32 * std::f32::consts::FRAC_PI_4;
                [angle.cos(), angle.sin(), 0.]
            };
            let mut face = [at(i), at(i + 1), [0., 0., side * 1.6]];
            if side < 0. {
                face.swap(0, 1)
            }
            let mid = (i as f32 + 0.5) * std::f32::consts::FRAC_PI_4;
            for (k, point) in face.iter().enumerate() {
                indices.push(vb.positions.len() as u32);
                vb.positions
                    .push(std::array::from_fn(|axis| c[axis] + size * point[axis]));
                vb.normals
                    .push([mid.cos() * 0.866, mid.sin() * 0.866, side * 0.5]);
                vb.joints.push([bone, 0, 0, 0]);
                vb.weights.push([1., 0., 0., 0.]);
                vb.texcoords[0].push([[0.48, 0.48], [0.52, 0.48], [0.5, 0.52]][k]);
            }
        }
    }
    vb.element_count = vb.positions.len();
    let res = Resource::parse(bytes)?;
    let model = decode(bytes)?;
    let src = &model.meshes[0].vertex_buffers[0];
    let at = |key: &str| {
        src.layout
            .iter()
            .find(|x| x.semantic_name == key)
            .map(|x| x.offset)
            .context("attribute")
    };
    let (pos, ji, wi, uv) = (
        at("POSITION")?,
        at("BLENDINDICES")?,
        at("BLENDWEIGHT").or_else(|_| at("BLENDWEIGHTS"))?,
        at("TEXCOORD")?,
    );
    let count = src.positions.len();
    let mut verts =
        crate::vertex::decode_vertex_buffer(count, 28, res.get_block_by_index(0).context("vtx")?)?;
    let remap = remap_table(&kv3::decode(res.data_block()?)?, 0).context("remap")?;
    let slot = remap
        .iter()
        .position(|&j| j == bone as usize)
        .context("socket")?;
    ensure!(slot <= 255 && pos + 12 <= 28 && uv + 4 <= 28 && ji + 4 <= 28 && wi + 4 <= 28);
    for (i, n) in vb.normals.iter().enumerate() {
        let dot = |v: &[f32; 3]| v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
        let closest = src
            .normals
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| dot(a).total_cmp(&dot(b)))
            .context("normals")?
            .0;
        let mut v = verts[closest * 28..closest * 28 + 28].to_vec();
        for j in 0..3 {
            v[pos + 4 * j..pos + 4 * j + 4].copy_from_slice(&vb.positions[i][j].to_le_bytes());
        }
        v[ji..ji + 4].copy_from_slice(&[slot as u8, 0, 0, 0]);
        v[wi..wi + 4].copy_from_slice(&[255, 0, 0, 0]);
        v[uv..uv + 4].copy_from_slice(&[0, 0x38, 0, 0x38]);
        verts.extend(v);
    }
    let ctrl = res
        .blocks()
        .iter()
        .position(|b| b.kind == *b"CTRL")
        .context("CTRL")?;
    let mut old = 0;
    let n = count + vb.positions.len();
    let mut output = block(bytes, ctrl, |v| {
        let body = &mut arr(v, "embedded_meshes")?[0];
        for (key, num) in [("m_vertexBuffers", n), ("m_indexBuffers", 0)] {
            let desc = &mut arr(body, key)?[0];
            ensure!(field(desc, "m_bMeshoptCompressed")?.as_bool() == Some(true));
            *field(desc, "m_bMeshoptCompressed")? = V::Bool(false);
            let len = field(desc, "m_nElementCount")?;
            if num == 0 {
                old = len.as_int().context("count")? as usize;
            }
            let val = if num == 0 { old + indices.len() } else { num };
            *len = if matches!(len, V::UInt(_)) {
                u(val)
            } else {
                V::Int(val as i64)
            };
        }
        Ok(())
    })?;
    let mut ib =
        crate::index::decode_index_buffer(old, 2, res.get_block_by_index(1).context("idx")?)?;
    for i in indices {
        ib.extend(u16::try_from(count + i as usize)?.to_le_bytes());
    }
    output = Resource::parse(&output)?.rebuild_with_block(0, &verts)?;
    output = Resource::parse(&output)?.rebuild_with_block(1, &ib)?;
    let mdat = res
        .blocks()
        .iter()
        .position(|b| b.kind == *b"MDAT")
        .context("mesh")?;
    output = block(&output, mdat, |v| {
        let calls = arr(&mut arr(v, "m_sceneObjects")?[0], "m_drawCalls")?;
        for call in calls.iter_mut() {
            let vc = field(call, "m_nVertexCount")?;
            if vc.as_int() == Some(count as i64) {
                *vc = if matches!(vc, V::UInt(_)) {
                    u(n)
                } else {
                    V::Int(n as i64)
                }
            }
        }
        let mut extra = calls
            .iter()
            .find(|c| {
                c.get("m_material")
                    .or_else(|| c.get("m_pMaterial"))
                    .and_then(V::as_str)
                    == Some(material)
            })
            .context("material draw")?
            .clone();
        ensure!(
            extra
                .get("m_material")
                .or_else(|| extra.get("m_pMaterial"))
                .and_then(V::as_str)
                == Some(material)
        );
        for (key, val) in [
            ("m_nVertexCount", n),
            ("m_nStartIndex", old),
            ("m_nIndexCount", 48),
            ("m_nBaseVertex", 0),
            ("m_nAppliedIndexOffset", 0),
        ] {
            if let Some(x) = extra.get_mut(key) {
                *x = if val != 0 && matches!(x, V::UInt(_)) {
                    u(val)
                } else {
                    V::Int(val as i64)
                };
            }
        }
        calls.push(extra);
        // The extra draw inherits the encoder's numeric tag for zero offsets.
        // Match that one field before the full equality check, including all other draws.
        let raw = res.get_block_by_index(mdat).context("draw metadata")?;
        let packed = kv3::encode_v5_like(v, &kv3::decode_lossless(raw)?)?;
        let mut readback = kv3::decode(&packed)?;
        let offset = |tree: &mut V| -> Result<V> {
            let call = arr(&mut arr(tree, "m_sceneObjects")?[0], "m_drawCalls")?
                .last_mut()
                .context("draw")?;
            Ok(field(call, "m_nAppliedIndexOffset")?.clone())
        };
        if matches!(offset(&mut readback), Ok(V::UInt(0))) {
            let call = arr(&mut arr(v, "m_sceneObjects")?[0], "m_drawCalls")?
                .last_mut()
                .context("draw")?;
            *field(call, "m_nAppliedIndexOffset")? = V::UInt(0);
        }
        Ok(())
    })?;
    let result = decode(&output)?;
    let last = result.meshes[0].primitives.last().context("charm")?;
    let buf = &result.meshes[0].vertex_buffers[last.vertex_buffer];
    ensure!(
        last.indices.len() == 48
            && last
                .indices
                .iter()
                .all(|&i| buf.joints[i as usize][0] == bone && buf.weights[i as usize][0] > 0.99)
    );
    Ok(output)
}
pub fn run(args: &[String]) -> Result<()> {
    ensure!(
        (args.len() == 5 || args.len() == 6)
            && args[3] == "models/heroes_staging/astro/astro.vmdl_c"
    );
    let dest = std::path::Path::new(&args[4]);
    ensure!(!dest.exists());
    let bytes = vpkmerge_core::read_vpk_entry(&args[2], &args[3])?;
    let model = decode(&bytes)?;
    let bones = &model.skeleton.bones;
    ensure!(bones.len() == 105 && bones[7].name == "pelvis" && bones[43].name == "hair_2_L");
    let fe = decode_fe_model(&bytes).context("native solver")?;
    ensure!(fe.nodes.len() == 10 && fe.nodes[8].name == "hair_2_L");
    let m = model
        .meshes
        .iter()
        .find(|m| m.name == "body")
        .context("body")?;
    let cloth = m
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/cloth.vmat"))
        .context("cloth")?;
    let body = m
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/body.vmat"))
        .context("body surface")?;
    let t = vertex_targets(&bytes)?
        .into_iter()
        .next()
        .context("target")?;
    ensure!(
        t.block_index == 0
            && t.vertex_count == 16423
            && t.stride == 28
            && cloth.vertex_buffer == 0
            && body.vertex_buffer == 0
    );
    let vb = &m.vertex_buffers[0];
    let offset = |k: &str| {
        vb.layout
            .iter()
            .find(|f| f.semantic_name == k)
            .map(|f| f.offset)
            .context("layout")
    };
    let ji = offset("BLENDINDICES")?;
    let wi = offset("BLENDWEIGHT")?;
    let pos = read_vertex_positions(&bytes, 0)?;
    let hem = skirt(&pos, &cloth.indices)?;
    let torso: HashSet<_> = body
        .indices
        .iter()
        .chain(&cloth.indices)
        .map(|i| *i as usize)
        .collect();
    let resource = Resource::parse(&bytes)?;
    let mut raw = crate::vertex::decode_vertex_buffer(
        pos.len(),
        t.stride,
        resource.get_block_by_index(0).context("buffer")?,
    )?;
    let mut changed = HashMap::new();
    let mut counts = [0; 4];
    for (i, &[x, y, z]) in pos.iter().enumerate() {
        let start = i * t.stride;
        let orig = &raw[start..start + t.stride];
        ensure!(
            (0..4).all(|k| orig[wi + k] == 0 || orig[ji + k] < 105),
            "extended palette"
        );
        let (base, mix) = if hem.contains(&i) {
            (0, 0.28 * smooth((56. - z) / 11.))
        } else if torso.contains(&i) && x.abs() < 8. && y.abs() < 8. && (52.5..60.).contains(&z) {
            (
                2,
                0.075 * smooth(1. - ((z - 56.5) / 3.5).abs()) * smooth((y.abs() - 1.) / 3.),
            )
        } else {
            continue;
        };
        if mix < 0.008 {
            continue;
        }
        let side = smooth((y + 3.) / 6.);
        let mut weights: Vec<(u8, f32)> = (0..4)
            .filter(|&k| orig[wi + k] > 0)
            .map(|k| (orig[ji + k], orig[wi + k] as f32 / 255. * (1. - mix)))
            .collect();
        ensure!(!weights.is_empty());
        weights.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut additions = vec![(109 + base, mix * side), (110 + base, mix * (1. - side))];
        additions.retain(|p| p.1 >= 0.004);
        // Keep all significant original influences. Reduce the extra motion near complex bends.
        while weights.len() + additions.len() > 3 && weights.last().context("weight")?.1 < 0.025 {
            weights.pop();
        }
        while weights.len() + additions.len() > 3 && !additions.is_empty() {
            let k = usize::from(additions.len() == 2 && additions[1].1 < additions[0].1);
            additions.remove(k);
        }
        if additions.is_empty() {
            continue;
        }
        weights.extend(additions);
        weights.sort_by(|a, b| b.1.total_cmp(&a.1));
        let total = weights.iter().map(|w| w.1).sum::<f32>();
        let mut j = [0; 4];
        let mut w = [0; 4];
        for (k, (idx, weight)) in weights.into_iter().enumerate() {
            j[k] = idx;
            if k > 0 {
                w[k] = (weight * 255. / total).round() as u8;
            }
            if idx >= 109 {
                counts[(idx - 109) as usize] += 1;
            }
        }
        w[0] = 255 - w.iter().sum::<u8>();
        raw[start + ji..start + ji + 4].copy_from_slice(&j);
        raw[start + wi..start + wi + 4].copy_from_slice(&w);
        changed.insert(i, j);
    }
    ensure!(counts.iter().all(|&n| n > 10), "weights {counts:?}");
    let mut out = resource.rebuild_with_block(
        0,
        &crate::vertex::encode_vertex_buffer(pos.len(), t.stride, &raw)?,
    )?;
    for (kind, f) in [
        (*b"MDAT", mesh as fn(&mut V) -> Result<()>),
        (*b"PHYS", physics),
    ] {
        let idx = resource
            .blocks()
            .iter()
            .position(|b| b.kind == kind)
            .context("block")?;
        out = block(&out, idx, f)?;
    }
    let data = resource
        .blocks()
        .iter()
        .position(|b| b.kind == *b"DATA")
        .context("data")?;
    out = block(&out, data, |v| skeleton(v, &bones[7]))?;
    if let Some(socket) = args.get(5) {
        let (bone, center) = match socket.as_str() {
            "ear" => (13, [2.5, -6.2, 79.7]),
            "belt" => (7, [5.6, 0., 56.8]),
            _ => anyhow::bail!("unknown socket"),
        };
        out = jewel(&out, bone, center, 1.05, &cloth.material)?;
    }
    let check = decode(&out)?;
    let after = decode_fe_model(&out).context("physics readback")?;
    ensure!(
        check.skeleton.bones.len() == 113
            && after.nodes.len() == 18
            && after.static_node_count == 10
    );
    for (i, b) in bones.iter().enumerate() {
        ensure!(b.global_bind.m == check.skeleton.bones[i].global_bind.m);
    }
    for (i, name) in NAMES.iter().enumerate() {
        let b = &check.skeleton.bones[i + 105];
        let p = center(i);
        ensure!(
            b.name == *name
                && b.global_bind.m[12..15]
                    .iter()
                    .zip(p)
                    .all(|(a, b)| (a - b).abs() < 0.001)
                && b.global_bind.m[0] > 0.999
                && b.global_bind.m[5] > 0.999,
            "bind {} {:?}",
            name,
            b.global_bind.m
        );
        let node = &after.nodes[if i < 4 { i + 6 } else { i + 10 }];
        ensure!(node.name == *name && (node.inv_mass > 0.) == (i >= 4));
    }
    let result = &check.meshes[0].vertex_buffers[0];
    ensure!(result.positions.starts_with(&pos));
    for i in 0..pos.len() {
        if let Some(js) = changed.get(&i) {
            for (k, &j) in js.iter().enumerate() {
                if j >= 109 {
                    ensure!(result.joints[i][k] == j as u16 && result.weights[i][k] > 0.)
                }
            }
        } else {
            ensure!(vb.weights[i] == result.weights[i] && vb.joints[i] == result.joints[i]);
        }
    }
    vpkmerge_core::pack(&[(args[3].as_str(), out.as_slice())], dest)?;
    println!(
        "{} {} {} {} {}",
        changed.len(),
        counts[0],
        counts[1],
        counts[2],
        counts[3]
    );
    Ok(())
}
