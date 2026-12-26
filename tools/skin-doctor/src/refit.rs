use anyhow::{ensure, Context, Result};
use morphic::{kv3, model::*, resource::Resource};
pub fn run(args: &[String]) -> Result<()> {
    ensure!((4..=6).contains(&args.len()));
    let bytes = vpkmerge_core::read_vpk_entry(&args[2], &args[3])?;
    let model = decode(&bytes)?;
    let res = Resource::parse(&bytes)?;
    let bones = &model.skeleton.bones;
    let t = vertex_targets(&bytes)?
        .into_iter()
        .next()
        .context("no vertex buffers")?;
    let m = model.meshes.first().context("no mesh")?;
    let vb = m.vertex_buffers.first().context("no vertex buffer")?;
    let map = remap_table(&kv3::decode(res.data_block()?)?, 0).context("map")?;
    let fe = decode_fe_model(&bytes).context("no solver")?;
    let mobile: std::collections::HashSet<_> = fe
        .nodes
        .iter()
        .filter(|n| n.inv_mass > 0.)
        .map(|n| n.name.as_str())
        .collect();
    let mut candidates = vec![];
    for (i, b) in bones.iter().enumerate() {
        if !mobile.contains(b.name.as_str()) {
            continue;
        }
        let Some(slot) = map.iter().take(256).position(|&v| v == i) else {
            continue;
        };
        let kind = if b.name.starts_with("dress") || b.name.starts_with("skirt") {
            0
        } else if b.name.starts_with("cloak_tail") {
            1
        } else if b.name.starts_with("hip_chain") {
            2
        } else {
            continue;
        };
        let p = &b.global_bind.m[12..15];
        candidates.push((slot as u8, kind, [p[0], p[1], p[2]], i));
    }
    let pelvis = bones
        .iter()
        .position(|b| b.name == "pelvis")
        .context("pelvis")?;
    let [cx, cy, cz] = bones[pelvis].global_bind.m[12..15] else {
        unreachable!()
    };
    let scale = (cz / 65.).clamp(0.5, 2.);
    let pos = &vb.positions;
    if args.len() == 4 {
        println!("layout {:?}", vb.layout);
    }
    let weighted = vb.joints.len() == pos.len() && vb.weights.len() == pos.len();
    let socket = pos
        .iter()
        .enumerate()
        .filter(|(i, p)| {
            weighted
                && (p[2] - cz).abs() < 1.6 * scale
                && (p[1] - cy).abs() < 1.4 * scale
                && (0..4).any(|k| vb.joints[*i][k] as usize == pelvis && vb.weights[*i][k] > 0.45)
        })
        .map(|(_, p)| p[0])
        .max_by(f32::total_cmp);
    println!(
        "{} mobile, {} eligible, pelvis {cx}/{cy}/{cz}, front {socket:?}, {} vertices",
        mobile.len(),
        candidates.len(),
        pos.len()
    );
    for p in &m.primitives {
        if !weighted || p.vertex_buffer != 0 || p.indices.iter().any(|&i| i as usize >= pos.len()) {
            println!("{} skipped stream", p.material);
            continue;
        }
        let covered: std::collections::HashSet<_> = p
            .indices
            .iter()
            .filter(|&&i| {
                (0..4).any(|k| {
                    vb.weights[i as usize][k] > 0.001
                        && bones
                            .get(vb.joints[i as usize][k] as usize)
                            .is_some_and(|b| mobile.contains(b.name.as_str()))
                })
            })
            .collect();
        println!("{} {} already dynamic", p.material, covered.len());
    }
    if args.len() == 4 {
        return Ok(());
    }
    if args.len() == 6 && args[5] == "belt" {
        ensure!(
            weighted
                && t.stride == 28
                && t.block_index == 0
                && t.vertex_count == pos.len()
                && pos.len() < 65487
                && vb.normals.len() == pos.len()
        );
        let dest = std::path::Path::new(&args[4]);
        ensure!(!dest.exists());
        let front = socket.context("no weighted pelvis surface in first mesh")?;
        ensure!(front - cx > scale && front - cx < 10. * scale);
        let cloth = m
            .primitives
            .iter()
            .filter(|p| {
                p.vertex_buffer == 0
                    && !["face", "hair", "eye", "skin"]
                        .iter()
                        .any(|s| p.material.contains(s))
            })
            .max_by_key(|p| {
                p.indices
                    .iter()
                    .filter(|&&i| {
                        pos.get(i as usize)
                            .is_some_and(|v| (v[2] - cz).abs() < 3. * scale)
                    })
                    .count()
            })
            .context("no belt material")?;
        let out = crate::rig::jewel(
            &bytes,
            pelvis as u16,
            [front + 0.38 * scale, cy, cz],
            1.12 * scale,
            &cloth.material,
        )?;
        let verified = decode(&out)?;
        let v = &verified.meshes[0].vertex_buffers[0];
        ensure!(
            v.positions.starts_with(pos)
                && v.weights.starts_with(&vb.weights)
                && v.joints.starts_with(&vb.joints)
        );
        for (a, b) in m.primitives.iter().zip(&verified.meshes[0].primitives) {
            ensure!(a.indices == b.indices && a.material == b.material);
        }
        vpkmerge_core::pack(&[(&args[3][..], out.as_slice())], dest)?;
        return Ok(());
    }
    ensure!(
        weighted
            && args.len() == 5
            && t.stride == 28
            && t.block_index == 0
            && t.vertex_count == 28652
            && args[3] == "models/heroes_wip/nurse/nurse.vmdl_c"
    );
    let dest = std::path::Path::new(&args[4]);
    ensure!(!dest.exists());
    let cloth = m
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/firtho_body1.vmat"))
        .context("cloth")?;
    let torso = m
        .primitives
        .iter()
        .find(|p| p.material.ends_with("/firtho_body2.vmat"))
        .context("waist")?;
    ensure!(
        cloth.vertex_buffer == 0
            && torso.vertex_buffer == 0
            && vb
                .layout
                .iter()
                .any(|a| a.semantic_name == "BLENDINDICES" && a.offset == 20)
            && vb
                .layout
                .iter()
                .any(|a| a.semantic_name == "BLENDWEIGHT" && a.offset == 24)
    );
    let groups = crate::rig::islands(pos, &cloth.indices)?;
    let shell: std::collections::HashSet<_> = groups
        .values()
        .max_by_key(|g| g.len())
        .context("shell")?
        .iter()
        .copied()
        .collect();
    ensure!(
        shell.len() == 6829,
        "unexpected coat topology {}",
        shell.len()
    );
    let waist: std::collections::HashSet<_> = torso.indices.iter().map(|&v| v as usize).collect();
    let mut raw = crate::vertex::decode_vertex_buffer(
        pos.len(),
        28,
        res.get_block_by_index(0).context("vertices")?,
    )?;
    let mut counts = [0; 3];
    let mut changed = vec![];
    for (i, &[x, y, z]) in pos.iter().enumerate() {
        let belt =
            waist.contains(&i) && (z - cz).abs() < 5. * scale && (y - cy).abs() < 10. * scale;
        if !belt && !shell.contains(&i) {
            continue;
        }
        let mut closest = vec![];
        for &(slot, kind, [a, b, c], bone) in &candidates {
            if belt != (kind == 2) {
                continue;
            }
            let dist = ((x - a).powi(2) + (y - b).powi(2) + (z - c).powi(2)).sqrt() / scale;
            if dist < 12. {
                closest.push((dist, slot, kind, bone))
            }
        }
        closest.sort_by(|a, b| a.0.total_cmp(&b.0));
        let Some(&(dist, slot, kind, bone)) = closest.first() else {
            continue;
        };
        let strength = if belt {
            0.055 * (1. - (z - cz).abs() / (5. * scale))
        } else {
            0.23 * ((cz + 9. * scale - z) / (19. * scale)).clamp(0., 1.)
        };
        let mix = strength * (1. - dist / 12.);
        if mix < 0.006 {
            continue;
        }
        let v = &mut raw[i * 28..(i + 1) * 28];
        let mut w: Vec<_> = (0..4)
            .filter(|&k| v[24 + k] > 0)
            .map(|k| (v[20 + k], v[24 + k] as f32))
            .collect();
        if w.is_empty()
            || w.iter()
                .any(|&(s, _)| mobile.contains(bones[map[s as usize]].name.as_str()))
        {
            continue;
        }
        w.sort_by(|a, b| b.1.total_cmp(&a.1));
        if w.len() >= 3 && w[2].1 > 10. {
            continue;
        }
        w.truncate(2);
        let sum = w.iter().map(|a| a.1).sum::<f32>();
        for a in &mut w {
            a.1 *= (1. - mix) / sum
        }
        // Blend across adjacent control boundaries when the base skin has room.
        if w.len() == 1 && closest.len() > 1 {
            let (d2, s2, _, _) = closest[1];
            let second =
                mix * 0.5 * (1. - (d2 - dist) / 4.).clamp(0., 1.) * ((12. - d2) / 2.).clamp(0., 1.);
            if second >= 0.005 {
                w.push((s2, second));
                w.push((slot, mix - second))
            } else {
                w.push((slot, mix))
            }
        } else {
            w.push((slot, mix));
        }
        w.sort_by(|a, b| b.1.total_cmp(&a.1));
        v[20..28].fill(0);
        let mut rest = 255;
        for (k, (s, f)) in w.into_iter().enumerate() {
            v[20 + k] = s;
            if k > 0 {
                let weight = (255. * f).round() as u8;
                rest -= weight;
                v[24 + k] = weight;
            }
        }
        v[24] = rest;
        counts[kind] += 1;
        changed.push((i, bone));
    }
    println!("dress cloak waist {counts:?}");
    ensure!(counts.iter().all(|&n| n > 10));
    let out = res.rebuild_with_block(
        0,
        &crate::vertex::encode_vertex_buffer(pos.len(), 28, &raw)?,
    )?;
    let front = socket.context("no surface")?;
    ensure!((front - cx) > scale && front - cx < 10. * scale);
    let out = crate::rig::jewel(
        &out,
        pelvis as u16,
        [front + 0.38 * scale, cy, cz],
        1.12 * scale,
        &cloth.material,
    )?;
    let check = decode(&out)?;
    let result = &check.meshes[0].vertex_buffers[0];
    ensure!(result.positions.starts_with(pos));
    for (i, bone) in changed {
        ensure!((0..4).any(|k| result.joints[i][k] as usize == bone && result.weights[i][k] > 0.));
    }
    let rebuilt = Resource::parse(&out)?;
    for (i, b) in res.blocks().iter().enumerate() {
        if i > 2 && b.kind != *b"CTRL" {
            ensure!(res.get_block_by_index(i) == rebuilt.get_block_by_index(i));
        }
    }
    vpkmerge_core::pack(&[(&args[3][..], out.as_slice())], dest)?;
    Ok(())
}
