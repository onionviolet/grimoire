//! Only scale gravity on existing mobile nodes, preserving pinned anchors and collisions.
use anyhow::{ensure, Context, Result};
use morphic::{
    kv3::{self, Value},
    model::decode_fe_model,
    resource::Resource,
};

fn field<'a>(v: &'a mut Value, key: &str) -> Option<&'a mut Value> {
    if let Value::Object(fields) = v {
        return fields.iter_mut().find(|(k, _)| k == key).map(|(_, v)| v);
    }
    None
}

fn solver(v: &mut Value) -> Option<&mut Value> {
    if v.get("m_feModel").is_some() {
        return field(v, "m_feModel");
    }
    if v.get("m_pFeModel").is_some() {
        return field(v, "m_pFeModel");
    }
    if let Some(Value::Array(parts)) = field(v, "m_parts") {
        return parts.iter_mut().find_map(solver);
    }
    None
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!(args.len() == 4 || args.len() == 6);
    let src = vpkmerge_core::read_vpk_entry(&args[2], &args[3])?;
    let fe = decode_fe_model(&src).context("no native solver")?;
    if args.len() == 4 {
        for node in fe.nodes.iter().filter(|n| n.inv_mass > 0.) {
            println!("{} {} {}", node.name, node.damping, node.gravity);
        }
        return Ok(());
    }
    let scale = match args[4].as_str() {
        "light" => 0.8f32,
        "heavy" => 1.2f32,
        _ => anyhow::bail!("profile"),
    };
    let output = std::path::Path::new(&args[5]);
    ensure!(!output.exists());
    let res = Resource::parse(&src)?;
    let block = res
        .blocks()
        .iter()
        .position(|b| b.kind == *b"PHYS")
        .context("block")?;
    let raw = res.get_block_by_index(block).context("data")?;
    let mut tree = kv3::decode(raw)?;
    let Some(Value::Array(rows)) = field(solver(&mut tree).context("solver")?, "m_NodeIntegrator")
    else {
        anyhow::bail!("integrators")
    };
    ensure!(rows.len() == fe.nodes.len());
    let mut count = 0;
    for (row, node) in rows.iter_mut().zip(&fe.nodes) {
        if node.inv_mass <= 0. || node.gravity == 0. {
            continue;
        }
        let Some(Value::Double(g)) = field(row, "flGravity") else {
            anyhow::bail!("gravity")
        };
        ensure!(*g as f32 == node.gravity);
        *g = (node.gravity * scale) as f64;
        count += 1;
    }
    ensure!(count > 0, "no mobile gravity");
    let data = kv3::encode_v5_like(&tree, &kv3::decode_lossless(raw)?)?;
    ensure!(kv3::decode(&data)? == tree, "roundtrip");
    let bytes = res.rebuild_with_block(block, &data)?;
    let checked = Resource::parse(&bytes)?;
    for i in 0..res.blocks().len() {
        if i != block {
            ensure!(res.get_block_by_index(i) == checked.get_block_by_index(i))
        }
    }
    let after = decode_fe_model(&bytes).context("readback")?;
    ensure!(after.nodes.len() == fe.nodes.len());
    for (a, b) in fe.nodes.iter().zip(after.nodes) {
        ensure!(
            a.name == b.name
                && b.gravity
                    == if a.inv_mass > 0. {
                        a.gravity * scale
                    } else {
                        a.gravity
                    }
        );
    }
    vpkmerge_core::pack(&[(&args[3][..], bytes.as_slice())], output)?;
    println!("{count}");
    Ok(())
}
