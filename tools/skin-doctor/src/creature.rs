//! Rem helper only. The replacement retains the bind rig but drops its
//! simulation and weights. Only the two verified ear islands get new weights.
use anyhow::{ensure, Context, Result};
use morphic::{
    kv3::{self, Value},
    model::*,
    resource::Resource,
};
use std::collections::{HashMap, HashSet};
const ENTRY: &str = "models/abilities/familiar/familiar_helper_npc.vmdl_c";

fn root(p: &mut [usize], mut i: usize) -> usize {
    while p[i] != i {
        p[i] = p[p[i]];
        i = p[i];
    }
    i
}
fn merge(p: &mut [usize], i: usize, j: usize) {
    let a = root(p, i);
    let b = root(p, j);
    p[a] = b;
}
fn ears(positions: &[[f32; 3]], indices: &[u32]) -> Result<[Vec<usize>; 2]> {
    let mut p: Vec<_> = (0..positions.len()).collect();
    let mut seen = HashSet::new();
    let mut weld = HashMap::new();
    for (k, &id) in indices.iter().enumerate() {
        let i = id as usize;
        ensure!(i < positions.len());
        seen.insert(i);
        let key = positions[i].map(|x| (x * 1000.).round() as i32);
        if let Some(j) = weld.insert(key, i) {
            merge(&mut p, i, j);
        }
        merge(&mut p, i, indices[k - k % 3] as usize);
    }
    let mut groups = HashMap::<usize, Vec<usize>>::new();
    for i in seen {
        groups.entry(root(&mut p, i)).or_default().push(i);
    }
    let mut out = [vec![], vec![]];
    for g in groups.into_values().filter(|g| g.len() == 107) {
        let side = usize::from(positions[g[0]][1] < 0.);
        ensure!(
            out[side].is_empty()
                && g.iter().all(|&i| {
                    let [x, y, z] = positions[i];
                    (13.5..17.5).contains(&z)
                        && (1.4..4.3).contains(&y.abs())
                        && usize::from(y < 0.) == side
                        && x.abs() < 2.2
                })
        );
        out[side] = g;
    }
    ensure!(out.iter().all(|v| v.len() == 107), "Mismatched helper ears");
    Ok(out)
}

fn append_phys(bytes: &[u8], phys: &[u8]) -> Result<Vec<u8>> {
    let res = Resource::parse(bytes)?;
    let n = res.blocks().len();
    ensure!(n < 64 && res.find_block(*b"PHYS").is_none());
    let ctrl = res
        .blocks()
        .iter()
        .position(|b| b.kind == *b"CTRL")
        .context("CTRL")?;
    let source = res.find_block(*b"CTRL").context("CTRL")?;
    let mut tree = kv3::decode(source)?;
    ensure!(tree.get("embedded_physics").is_none());
    if let Value::Object(ref mut keys) = tree {
        keys.push((
            "embedded_physics".into(),
            Value::Object(vec![("phys_data_block".into(), Value::Int(n as i64))]),
        ));
    } else {
        anyhow::bail!("CTRL object");
    }
    let encoded = kv3::encode_v5_like(&tree, &kv3::decode_lossless(source)?)?;
    let mut out = vec![0u8; 16 + 12 * (n + 1)];
    out[..16].copy_from_slice(&bytes[..16]);
    out[8..12].copy_from_slice(&8u32.to_le_bytes());
    out[12..16].copy_from_slice(&((n + 1) as u32).to_le_bytes());
    for i in 0..=n {
        let (kind, data) = if i == n {
            (*b"PHYS", phys)
        } else if i == ctrl {
            (*b"CTRL", encoded.as_slice())
        } else {
            (
                res.blocks()[i].kind,
                res.get_block_by_index(i).context("block")?,
            )
        };
        let offset = out.len().next_multiple_of(16);
        out.resize(offset, 0);
        let pos = 16 + 12 * i;
        out[pos..pos + 4].copy_from_slice(&kind);
        out[pos + 4..pos + 8].copy_from_slice(&u32::try_from(offset - pos - 4)?.to_le_bytes());
        out[pos + 8..pos + 12].copy_from_slice(&u32::try_from(data.len())?.to_le_bytes());
        out.extend_from_slice(data);
    }
    let len = u32::try_from(out.len())?;
    out[..4].copy_from_slice(&len.to_le_bytes());
    let checked = Resource::parse(&out)?;
    ensure!(
        checked.find_block(*b"PHYS") == Some(phys)
            && kv3::decode(checked.find_block(*b"CTRL").context("ctrl")?)? == tree
    );
    Ok(out)
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!(args.len() == 5 && !std::path::Path::new(&args[4]).exists());
    let base = vpkmerge_core::read_vpk_entry(&args[2], ENTRY)?;
    let bytes = vpkmerge_core::read_vpk_entry(&args[3], ENTRY)?;
    let stock = decode(&base)?;
    let model = decode(&bytes)?;
    let sim = decode_fe_model(&base).context("physics")?;
    ensure!(sim.nodes.len() == 6 && model.skeleton.bones.len() == 39);
    for node in &sim.nodes {
        let get = |s: &Skeleton| s.find_bone(&node.name).map(|i| s.bones[i].global_bind.m);
        let a = get(&stock.skeleton).context("stock")?;
        let b = get(&model.skeleton).context("helper")?;
        ensure!(
            a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.002),
            "bind mismatch"
        );
    }
    let target = vertex_targets(&bytes)?
        .into_iter()
        .find(|v| v.vertex_count == 30032 && v.meshopt)
        .context("helper version")?;
    let mesh = &model.meshes[0];
    let hair = mesh
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/mhair.vmat") && p.vertex_buffer == 0)
        .context("hair")?;
    let vb = &mesh.vertex_buffers[0];
    ensure!(vb.element_count == target.vertex_count);
    let positions = read_vertex_positions(&bytes, target.block_index)?;
    let groups = ears(&positions, &hair.indices)?;
    let res = Resource::parse(&bytes)?;
    let palette = invert_remap(
        &remap_table(&kv3::decode(res.data_block()?)?, target.mesh_index).context("remap")?,
    );
    let mut data = crate::vertex::decode_vertex_buffer(
        target.vertex_count,
        target.stride,
        res.get_block_by_index(target.block_index)
            .context("block")?,
    )?;
    let field = |n: &str, f: &str| {
        vb.layout
            .iter()
            .find(|a| a.semantic_name == n && format!("{:?}", a.format) == f)
            .map(|a| a.offset)
    };
    let ji = field("BLENDINDICES", "R8G8B8A8Uint").context("indices")?;
    let wi = field("BLENDWEIGHT", "R8G8B8A8Unorm").context("weights")?;
    let center = model
        .skeleton
        .find_bone("inner_cog_scale")
        .context("root")?;
    let slot = |id| -> Result<u8> { Ok(u8::try_from(*palette.get(&id).context("slot")?)?) };
    let mut edited = vec![];
    for name in ["ear_0_L", "ear_0_R"] {
        let bone = model.skeleton.find_bone(name).context("ear")?;
        let side = usize::from(model.skeleton.bones[bone].global_bind.m[13] < 0.);
        for &i in &groups[side] {
            ensure!(
                vb.joints[i][0] as usize == center && vb.weights[i][0] > 0.99,
                "existing weights"
            );
            let mix = ((positions[i][2] - 13.9) / 3.2).clamp(0., 1.);
            let w = (mix * mix * (3. - 2. * mix) * 185.).round() as u8;
            if w == 0 {
                continue;
            }
            let start = i * target.stride;
            data[start + ji..start + ji + 4].copy_from_slice(&[slot(center)?, slot(bone)?, 0, 0]);
            data[start + wi..start + wi + 4].copy_from_slice(&[255 - w, w, 0, 0]);
            edited.push((i, bone));
        }
    }
    let compressed =
        crate::vertex::encode_vertex_buffer(target.vertex_count, target.stride, &data)?;
    let patched = res.rebuild_with_block(target.block_index, &compressed)?;
    let out = append_phys(
        &patched,
        Resource::parse(&base)?
            .find_block(*b"PHYS")
            .context("physics")?,
    )?;
    let check = decode(&out)?;
    ensure!(
        edited.len() > 100
            && edited
                .iter()
                .all(|&(i, b)| check.meshes[0].vertex_buffers[0].joints[i][1] as usize == b)
    );
    ensure!(decode_fe_model(&out).context("readback")?.nodes.len() == 6);
    ensure!(read_vertex_positions(&out, target.block_index)? == positions);
    vpkmerge_core::pack(&[(ENTRY, out.as_slice())], std::path::Path::new(&args[4]))?;
    println!("{}", edited.len());
    Ok(())
}
