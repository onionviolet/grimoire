use anyhow::{ensure, Context, Result};
use morphic::{
    kv3::{
        self,
        Seg::{Index, Key},
    },
    model::*,
    resource::Resource,
    Image, ImageData,
};
use vpkmerge_core::read_vpk_entry;

// The fitted GLB is a Blender world-space export of the Source wrapper.
// Source X,Y,Z correspond to GLB Z,X,Y in metres, with one inch per unit.
fn source(v: [f32; 3]) -> [f32; 3] {
    [v[2], v[0], v[1]]
}

fn material(texture: &str, normal: &str) -> Result<Vec<u8>> {
    let donor =
        include_bytes!("../../../../vpkmerge/morphic/fixtures/soul/soul_material_donor.vmat_c");
    let doc = morphic::decode_kv3_resource(donor)?;
    let params = doc
        .get("m_textureParams")
        .and_then(|v| v.as_array())
        .context("texture params")?;
    let mut edits = vec![];
    for (slot, value) in [("g_tColor", texture), ("g_tNormalRoughness", normal)] {
        if let Some(i) = params
            .iter()
            .position(|p| p.get("m_name").and_then(|v| v.as_str()) == Some(slot))
        {
            edits.push((
                vec![
                    Key("m_textureParams".into()),
                    Index(i),
                    Key("m_pValue".into()),
                ],
                value.to_string(),
            ));
        } else {
            ensure!(slot != "g_tColor");
        }
    }
    Ok(morphic::patch_kv3_resource_strings_adding(donor, &edits)?)
}

// Keep distant draws on the replacement without changing the other parts.
fn lod(bytes: &[u8], part: &str) -> Result<Vec<u8>> {
    let res = Resource::parse(bytes)?;
    let ctrl = kv3::decode(res.find_block(*b"CTRL").context("CTRL")?)?;
    let meshes = ctrl
        .get("embedded_meshes")
        .and_then(|v| v.as_array())
        .context("meshes")?;
    let data = res.data_block()?;
    let doc = kv3::decode(data)?;
    let masks = doc
        .get("m_refLODGroupMasks")
        .and_then(|v| v.as_array())
        .context("lod masks")?;
    ensure!(meshes.len() == masks.len());
    let mut all = 0;
    let mut keep = None;
    let mut edits = vec![];
    for (i, m) in meshes.iter().enumerate() {
        let name = m
            .get("m_Name")
            .or_else(|| m.get("name"))
            .and_then(|v| v.as_str())
            .context("name")?;
        if name == part {
            keep = Some(i);
        } else if !name.starts_with(&format!("{part}_lod")) {
            continue;
        }
        all |= masks[i].as_uint().context("lod")?;
        edits.push((vec![Key("m_refLODGroupMasks".into()), Index(i)], 0i64));
    }
    let keep = keep.context("lod0")?;
    for (path, val) in &mut edits {
        if matches!(path[1],Index(i) if i==keep) {
            *val = i64::try_from(all)?;
        }
    }
    Ok(res.rebuild_with_data(&kv3::set_scalars(data, &edits)?)?)
}

fn paint(
    pixels: &mut [u8],
    surface: &mut [u8],
    size: usize,
    cell: usize,
    n: usize,
    mat: gltf::Material,
    images: &[gltf::image::Data],
) -> Result<()> {
    let pbr = mat.pbr_metallic_roughness();
    let tint = pbr.base_color_factor();
    let image = pbr
        .base_color_texture()
        .map(|t| &images[t.texture().source().index()]);
    let normals = mat
        .normal_texture()
        .map(|t| (&images[t.texture().source().index()], t.scale()));
    let roughness = pbr
        .metallic_roughness_texture()
        .map(|t| &images[t.texture().source().index()]);
    let cols = size / cell;
    for y in 0..cell {
        for x in 0..cell {
            let off = ((n / cols * cell + y) * size + n % cols * cell + x) * 4;
            let read = |img: &gltf::image::Data| -> Result<[u8; 3]> {
                let channels = match img.format {
                    gltf::image::Format::R8G8B8 => 3,
                    gltf::image::Format::R8G8B8A8 => 4,
                    _ => anyhow::bail!("unsupported base color format"),
                };
                let sample = |i: usize, span: u32| {
                    i.saturating_sub(2).min(cell - 5) * span as usize / (cell - 4)
                };
                let start =
                    channels * (sample(y, img.height) * img.width as usize + sample(x, img.width));
                Ok(img.pixels[start..start + 3].try_into()?)
            };
            let rgb = image.map(read).transpose()?.unwrap_or([255; 3]);
            let mut xy = [128, 128];
            if let Some((img, gain)) = normals {
                let n = read(img)?;
                for k in 0..2 {
                    xy[k] = ((n[k] as f32 - 127.5) * gain + 127.5).round() as u8;
                }
            }
            let r = roughness.map(read).transpose()?.map_or(255, |v| v[1]);
            surface[off..off + 4].copy_from_slice(&[
                xy[0],
                xy[1],
                (r as f32 * pbr.roughness_factor()).round() as u8,
                255,
            ]);
            for k in 0..3 {
                pixels[off + k] = (rgb[k] as f32 * tint[k].powf(1. / 2.2)).round() as u8;
            }
            pixels[off + 3] = 255;
        }
    }
    Ok(())
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!((7..=8).contains(&args.len()));
    let (pak, entry, part, input, out) = (&args[2], &args[3], args[4].as_str(), &args[5], &args[6]);
    ensure!(matches!(part, "body" | "gun" | "both") && !std::path::Path::new(out).exists());
    let mut stock = read_vpk_entry(pak, entry)?;
    let native = args
        .get(7)
        .map(|path| read_vpk_entry(path, entry))
        .transpose()?;
    let mut files = Vec::new();
    let mut triangles = 0;
    let mut groups = 0;
    let mut atlas = 0;
    let parts = if part == "both" {
        vec!["body", "gun"]
    } else {
        vec![part]
    };
    let bytes = std::fs::read(input)?;
    let (doc, buffers, images) = gltf::import_slice(&bytes)?;
    for name in parts {
        let result = swap(
            pak,
            entry,
            name,
            stock,
            &doc,
            &buffers,
            &images,
            native.as_deref(),
            &mut files,
        )?;
        stock = result.0;
        triangles += result.1;
        groups += result.2;
        atlas = atlas.max(result.3);
    }
    files.push((entry.to_string(), stock));
    let refs: Vec<_> = files
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_slice()))
        .collect();
    vpkmerge_core::pack(&refs, std::path::Path::new(out))?;
    println!("{triangles} {groups} {atlas}");
    Ok(())
}

fn swap(
    pak: &str,
    entry: &str,
    part: &str,
    stock: Vec<u8>,
    doc: &gltf::Document,
    buffers: &[gltf::buffer::Data],
    images: &[gltf::image::Data],
    native: Option<&[u8]>,
    files: &mut Vec<(String, Vec<u8>)>,
) -> Result<(Vec<u8>, usize, usize, usize)> {
    let model = decode(&stock)?;
    let targets: Vec<_> = draw_call_targets(&stock)?
        .into_iter()
        .filter(|d| d.mesh_name == part)
        .collect();
    ensure!(!targets.is_empty() && targets.len() <= 32);

    let node = doc
        .nodes()
        .find(|n| n.name() == Some(part) && n.mesh().is_some())
        .context("fitted part")?;
    let joints: Vec<_> = node
        .skin()
        .context("skin")?
        .joints()
        .map(|n| n.name().and_then(|s| model.skeleton.find_bone(s)))
        .collect();
    let mesh = node.mesh().unwrap();
    let count = mesh.primitives().len();
    ensure!((1..=64).contains(&count));
    let (size, base) = read_vpk_entry(
        pak,
        "models/dev/calibration_tool/materials/calibration_tool_color_psd_588eed2b.vtex_c",
    )
    .map(|v| (2048, v))
    .or_else(|_| {
        read_vpk_entry(pak, "dev/helper/testgrid_color_tga_2d6cc34.vtex_c").map(|v| (512, v))
    })?;
    let mut pixels = vec![0; size * size * 4];
    let mut surface = vec![0; pixels.len()];
    let cols = (count as f32).sqrt().ceil() as usize;
    let cell = size / cols;
    let mut donors: Vec<_> = (0..targets.len())
        .map(|_| EditedPrimitive {
            mesh_name: Some(part.into()),
            material_name: None,
            vertex_buffer: VertexBuffer {
                texcoords: vec![vec![]],
                ..Default::default()
            },
            indices: vec![],
        })
        .collect();
    let mut triangles = 0;
    let mut ranges = vec![];
    let native_calls = native
        .map(draw_call_targets)
        .transpose()?
        .unwrap_or_default();
    if native.is_some() {
        ensure!(count >= targets.len(), "insufficient native materials");
    }
    for (i, p) in mesh.primitives().enumerate() {
        ensure!(p.mode() == gltf::mesh::Mode::Triangles);
        if native.is_some() {
            let name = p.material().name().context("expected named material")?;
            let label = name.split(".vmat").next().unwrap();
            let dc = native_calls
                .iter()
                .find(|d| {
                    d.mesh_name == part
                        && d.material.rsplit('/').next() == Some(&format!("{label}.vmat"))
                })
                .context("material not present on selected skin")?;
            ranges.push((
                dc.material.clone(),
                triangles * 3,
                p.indices().context("indices")?.count(),
            ));
        } else {
            paint(
                &mut pixels,
                &mut surface,
                size,
                cell,
                i,
                p.material(),
                images,
            )?;
        }
        let reader = p.reader(|b| Some(&buffers[b.index()]));
        let target = &mut donors[i.min(targets.len() - 1)];
        let vb = &mut target.vertex_buffer;
        let first = vb.positions.len();
        let mut uv = reader.read_tex_coords(0).map(|t| t.into_f32());
        let mut normals = reader.read_normals().context("normals")?;
        let mut ids = reader.read_joints(0).context("joints")?.into_u16();
        let mut weights = reader.read_weights(0).context("weights")?.into_f32();
        for point in reader.read_positions().context("positions")? {
            ensure!(point.iter().all(|x| x.is_finite() && x.abs() < 20.));
            vb.positions.push(source(point).map(|x| x / 0.0254));
            vb.normals.push(source(normals.next().context("normal")?));
            let mut j = ids.next().context("joint")?;
            let w = weights.next().context("weight")?;
            ensure!((w.iter().sum::<f32>() - 1.).abs() < 0.003);
            for k in 0..4 {
                j[k] = if w[k] > 0. {
                    u16::try_from(
                        joints
                            .get(j[k] as usize)
                            .copied()
                            .flatten()
                            .context("unmapped joint")?,
                    )?
                } else {
                    0
                };
            }
            vb.joints.push(j);
            vb.weights.push(w);
            let t = uv.as_mut().and_then(|v| v.next()).unwrap_or([0.5; 2]);
            let coord = |offset: usize, x: f32| {
                ((offset * cell + 2) as f32 + x.clamp(0., 1.) * (cell - 4) as f32) / size as f32
            };
            vb.texcoords[0].push(if native.is_some() {
                t
            } else {
                [coord(i % cols, t[0]), coord(i / cols, t[1])]
            });
        }
        vb.element_count = vb.positions.len();
        let idx = reader.read_indices().context("indices")?.into_u32();
        ensure!(idx.len() % 3 == 0);
        triangles += idx.len() / 3;
        for k in idx {
            ensure!(first + (k as usize) < vb.element_count);
            target.indices.push(first as u32 + k);
        }
    }
    // A single-material input may fill several stock draw slots. Split off one real triangle per spare slot.
    for i in count..targets.len() {
        let (head, tail) = donors.split_at_mut(i);
        let src = head.iter_mut().max_by_key(|p| p.indices.len()).unwrap();
        ensure!(src.indices.len() >= 6);
        let dst = &mut tail[0];
        let a = &src.vertex_buffer;
        let b = &mut dst.vertex_buffer;
        for index in src.indices.split_off(src.indices.len() - 3) {
            let j = index as usize;
            b.positions.push(a.positions[j]);
            b.normals.push(a.normals[j]);
            b.joints.push(a.joints[j]);
            b.weights.push(a.weights[j]);
            b.texcoords[0].push(a.texcoords[0][j]);
        }
        b.element_count = 3;
        dst.indices = vec![0, 1, 2];
    }
    let selections: Vec<_> = targets
        .iter()
        .map(|d| PrimitiveSelection {
            mesh_index: d.mesh_index,
            primitive_index: d.primitive_index,
        })
        .collect();
    let (mut edited, _) = replace_mesh_group_uncompressed(&stock, &selections, &donors)?;
    let prefix = format!(
        "{}/materials/forge_{part}",
        entry.rsplit_once('/').context("entry")?.0
    );
    let mat = format!("{prefix}.vmat");
    let texture = format!("{prefix}.vtex");
    let block = targets[0].data_block;
    let res = Resource::parse(&edited)?;
    let mdat = res.get_block_by_index(block).context("MDAT")?;
    if native.is_some() {
        ensure!(targets.iter().enumerate().all(|(i, d)| d.draw_call == i
            && d.scene_object == targets[0].scene_object
            && d.data_block == block));
        let mut block_data = mdat.to_vec();
        let scene = targets[0].scene_object;
        let path = vec![
            Key("m_sceneObjects".into()),
            Index(scene),
            Key("m_drawCalls".into()),
        ];
        let tree = kv3::decode(mdat)?;
        let calls = tree
            .get("m_sceneObjects")
            .and_then(|v| v.as_array())
            .and_then(|a| a.get(scene))
            .and_then(|v| v.get("m_drawCalls"))
            .and_then(|v| v.as_array())
            .context("calls")?;
        ensure!(calls.len() == targets.len());
        for (i, (label, start, len)) in ranges.iter().enumerate() {
            let mut field = path.clone();
            field.push(Index(i));
            if i < calls.len() {
                let mut name = field.clone();
                name.push(Key("m_material".into()));
                block_data = kv3::set_strings_adding(&block_data, &[(name, label.clone())])?;
                if i + 1 == calls.len() && ranges.len() > calls.len() {
                    field.push(Key("m_nIndexCount".into()));
                    block_data = kv3::set_scalars(&block_data, &[(field, *len as i64)])?;
                }
            } else {
                let mut clone = calls[0].clone();
                *clone.get_mut("m_material").context("material")? =
                    kv3::Value::String(label.clone());
                for (key, n) in [("m_nStartIndex", start), ("m_nIndexCount", len)] {
                    let slot = clone.get_mut(key).context("range")?;
                    *slot = match slot {
                        kv3::Value::UInt(_) => kv3::Value::UInt(*n as u64),
                        _ => kv3::Value::Int(*n as i64),
                    };
                }
                block_data = kv3::insert_array_element_adding(&block_data, &path, i, &clone)?;
            }
        }
        edited = res.rebuild_with_block(block, &block_data)?;
    } else {
        let edits: Vec<_> = targets
            .iter()
            .map(|d| {
                (
                    vec![
                        Key("m_sceneObjects".into()),
                        Index(d.scene_object),
                        Key("m_drawCalls".into()),
                        Index(d.draw_call),
                        Key("m_material".into()),
                    ],
                    mat.clone(),
                )
            })
            .collect();
        edited = res.rebuild_with_block(block, &kv3::set_strings_adding(mdat, &edits)?)?;
    }
    edited = lod(&edited, part)?;
    let check = decode(&edited)?;
    let part_mesh = check
        .meshes
        .iter()
        .find(|m| m.name == part)
        .context("missing part")?;
    ensure!(
        check.skeleton.bones.len() == model.skeleton.bones.len()
            && (native.is_some() || part_mesh.primitives.iter().all(|p| p.material == mat))
    );
    ensure!(
        part_mesh
            .primitives
            .iter()
            .map(|p| p.indices.len())
            .sum::<usize>()
            == triangles * 3
    );
    if part == "body" {
        // Compare decoded Source-space feet and crown, including the wrapper transform.
        let height = |mesh: &MeshPart| {
            mesh.vertex_buffers
                .iter()
                .flat_map(|b| &b.positions)
                .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), p| {
                    (lo.min(p[2]), hi.max(p[2]))
                })
        };
        let (floor, top) = height(
            model
                .meshes
                .iter()
                .find(|m| m.name == part)
                .context("stock body")?,
        );
        let (low, high) = height(part_mesh);
        ensure!(
            (low - floor).abs() < 0.25 && (high - top).abs() < 0.25,
            "body does not fit stock height"
        );
    }
    if native.is_some() {
        ensure!(part_mesh.primitives.len() == ranges.len());
        for (p, (name, _, len)) in part_mesh.primitives.iter().zip(ranges) {
            ensure!(p.material == name && p.indices.len() == len);
        }
        return Ok((edited, triangles, count, 0));
    }
    let tex = morphic::replace_mip_chain(
        &base,
        &Image {
            width: size as u32,
            height: size as u32,
            data: ImageData::Rgba8(pixels),
        },
    )?;
    let normal = format!("{prefix}_surface.vtex");
    let tex_normal = morphic::replace_mip_chain(
        &base,
        &Image {
            width: size as u32,
            height: size as u32,
            data: ImageData::Rgba8(surface),
        },
    )?;
    files.push((format!("{normal}_c"), tex_normal));
    files.push((format!("{mat}_c"), material(&texture, &normal)?));
    files.push((format!("{texture}_c"), tex));
    Ok((edited, triangles, count, size))
}
