//! Same-topology clothing edits. Retain the donor's skeleton, hair weights, physics and materials.
use anyhow::{ensure, Context, Result};
use morphic::{model::*, resource::Resource};
use std::collections::HashMap;

fn key(p: [f32; 3]) -> [i32; 3] {
    p.map(|x| (x * 1000.).round() as i32)
}

fn distance(a: [f32; 3], b: [f32; 3]) -> f32 {
    (0..3).map(|i| (a[i] - b[i]).powi(2)).sum()
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!((6..=7).contains(&args.len()));
    let entry = &args[3];
    let original = vpkmerge_core::read_vpk_entry(&args[2], entry)?;
    let output = std::path::Path::new(&args[5]);
    ensure!(!output.exists());
    let model = decode(&original)?;
    let fe = decode_fe_model(&original).context("missing native physics")?;
    let dynamic = fe
        .nodes
        .iter()
        .filter(|n| n.inv_mass > 0. && n.name.starts_with("hair_"))
        .count();
    ensure!(dynamic > 0, "no dynamic hair nodes");
    let targets = vertex_targets(&original)?;
    let body = model
        .meshes
        .iter()
        .find(|m| m.name == "body")
        .context("body")?;
    let cloth = body
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/cloth.vmat"))
        .context("cloth")?;
    let block = targets
        .iter()
        .filter(|t| t.mesh_name == "body")
        .nth(cloth.vertex_buffer)
        .context("body block")?;
    let positions = read_vertex_positions(&original, block.block_index)?;
    ensure!(positions.len() <= 100000);
    let (doc, buffers, _) = gltf::import_slice(&std::fs::read(&args[4])?)?;
    let mesh = doc
        .meshes()
        .find(|m| m.name() == Some("body"))
        .context("GLB body")?;
    let part = mesh
        .primitives()
        .find(|p| p.material().name() == Some("cloth.vmat"))
        .context("GLB cloth")?;
    let reader = part.reader(|b| Some(&buffers[b.index()]));
    let indices: Vec<_> = reader
        .read_indices()
        .context("indices")?
        .into_u32()
        .collect();
    ensure!(indices == cloth.indices, "cloth topology mismatch");
    let mut updated: Vec<_> = reader.read_positions().context("positions")?.collect();
    ensure!(updated.len() == positions.len(), "vertex mismatch");
    let mut allowed = vec![false; positions.len()];
    for &i in &indices {
        allowed[i as usize] = true;
    }
    let mut by_position = HashMap::new();
    let mut moved = 0;
    for (i, (&a, &b)) in positions.iter().zip(&updated).enumerate() {
        let d = distance(a, b);
        ensure!(
            d.is_finite() && d <= 64. && (allowed[i] || d < 0.000001),
            "unexpected displacement at {i}: {a:?} to {b:?}"
        );
        if d > 0.000001 {
            moved += 1;
        }
        by_position.insert(key(a), i);
    }
    let bind = updated.clone();
    let repair = if args.len() == 7 {
        std::fs::read_to_string(&args[6])?
    } else {
        String::new()
    };
    let mut lines = repair.lines();
    if let Some(header) = lines.next() {
        let values = header
            .split_whitespace()
            .map(str::parse::<f32>)
            .collect::<Result<Vec<_>, _>>()?;
        ensure!(values.len() == 4 && (0.9..1.1).contains(&values[0]));
        let shift = [-values[2] / 0.0254, values[1] / 0.0254, values[3] / 0.0254];
        for p in &mut updated {
            let factor = ((22. - p[2]) / 12.).clamp(0., 1.);
            for i in 0..3 {
                let delta = factor * (p[i] * (values[0] - 1.) + shift[i]);
                ensure!(delta.abs() < 3.);
                p[i] += delta;
            }
        }
    }
    let mut edited = replace_vertex_positions(&original, block.block_index, &updated)?;
    let mut lod_changes = 0;
    for target in targets
        .iter()
        .filter(|t| t.mesh_name.starts_with("body_lod") && t.vertex_count > 1000)
    {
        let mut lower = read_vertex_positions(&original, target.block_index)?;
        let mut changes = 0;
        for p in &mut lower {
            // Source LODs usually reuse bind positions. Interpolate simplified vertices
            // from the nearest high-detail point, retaining their own skin weights.
            let i = by_position.get(&key(*p)).copied().or_else(|| {
                let mut nearest = None;
                let mut best = 1.0;
                for (j, &v) in positions.iter().enumerate() {
                    let d = distance(*p, v);
                    if d < best {
                        best = d;
                        nearest = Some(j);
                    }
                }
                nearest
            });
            if let Some(j) = i {
                if distance(positions[j], updated[j]) > 0.000001 {
                    for axis in 0..3 {
                        p[axis] += updated[j][axis] - positions[j][axis];
                    }
                    changes += 1;
                }
            }
        }
        if changes > 0 {
            edited = replace_vertex_positions(&edited, target.block_index, &lower)?;
        }
        lod_changes += changes;
    }
    if args.len() == 7 {
        let vb = &body.vertex_buffers[cloth.vertex_buffer];
        let offset = |name: &str, fmt: &str| {
            vb.layout
                .iter()
                .find(|f| f.semantic_name == name && format!("{:?}", f.format) == fmt)
                .map(|f| f.offset)
        };
        let ji =
            offset("BLENDINDICES", "R8G8B8A8Uint").with_context(|| format!("{:?}", vb.layout))?;
        let wi = offset("BLENDWEIGHT", "R8G8B8A8Unorm").context("weight layout")?;
        let res = Resource::parse(&edited)?;
        let palette = invert_remap(
            &remap_table(&morphic::kv3::decode(res.data_block()?)?, block.mesh_index)
                .context("palette")?,
        );
        let mut data = crate::vertex::decode_vertex_buffer(
            updated.len(),
            block.stride,
            res.get_block_by_index(block.block_index)
                .context("buffer")?,
        )?;
        let mut repairs = HashMap::new();
        for line in lines {
            let mut fields = line.split_whitespace();
            let mut point = [0.; 3];
            for p in &mut point {
                *p = fields.next().context("coordinate")?.parse()?;
            }
            let mut row = Vec::new();
            for pair in fields {
                let (name, value) = pair.split_once(':').context("weight")?;
                let bone = model.skeleton.find_bone(name).context("bone")?;
                let slot = u8::try_from(*palette.get(&bone).context("slot")?)?;
                row.push((slot, value.parse::<f32>()?));
            }
            ensure!(
                (1..=4).contains(&row.len())
                    && (row.iter().map(|x| x.1).sum::<f32>() - 1.).abs() < 0.002
            );
            row.sort_by(|a, b| b.1.total_cmp(&a.1));
            let mut joints = [0; 4];
            let mut weights = [0; 4];
            for (k, (slot, w)) in row.into_iter().enumerate() {
                joints[k] = slot;
                if k > 0 {
                    weights[k] = (255. * w).round() as u8;
                }
            }
            weights[0] = 255 - weights.iter().sum::<u8>();
            repairs.insert(key(point), (joints, weights));
        }
        let mut count = 0;
        for (i, p) in bind.iter().enumerate() {
            if let Some((j, w)) = repairs.get(&key(*p)) {
                if vb.joints[i]
                    .iter()
                    .any(|&k| model.skeleton.bones[k as usize].name.starts_with("hair_"))
                {
                    continue;
                }
                let start = i * block.stride;
                data[start + ji..start + ji + 4].copy_from_slice(j);
                data[start + wi..start + wi + 4].copy_from_slice(w);
                count += 1;
            }
        }
        eprintln!("Repaired {count} vertices from {} positions", repairs.len());
        ensure!(repairs.is_empty() || count > 0);
        edited = res.rebuild_with_block(
            block.block_index,
            &crate::vertex::encode_vertex_buffer(updated.len(), block.stride, &data)?,
        )?;
    }
    let before = Resource::parse(&original)?;
    let after = Resource::parse(&edited)?;
    for tag in [*b"PHYS", *b"DATA", *b"CTRL"] {
        ensure!(
            before.find_block(tag).is_some() && before.find_block(tag) == after.find_block(tag),
            "native block changed"
        );
    }
    ensure!(read_vertex_positions(&edited, block.block_index)? == updated);
    let check = decode(&edited)?;
    ensure!(check.skeleton.bones.len() == model.skeleton.bones.len());
    let groups: Vec<_> = check.meshes.iter().flat_map(|m| &m.primitives).collect();
    let triangles = groups.iter().map(|p| p.indices.len() / 3).sum::<usize>();
    vpkmerge_core::pack(&[(entry.as_str(), edited.as_slice())], output)?;
    println!(
        "{} {} 0 {} {} {}",
        triangles,
        groups.len(),
        dynamic,
        moved,
        lod_changes
    );
    Ok(())
}
