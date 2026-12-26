use anyhow::{Context, Result};
use morphic::model::*;

fn side(s: &Skeleton, c: &Clip, f: usize) -> Vec3 {
    let head = s.find_bone("head").unwrap();
    let mut rot = s.bones[head].inverse_bind;
    let mut i = Some(head);
    let mut depth = 0usize;
    while let Some(k) = i {
        depth += 1;
        assert!(depth <= s.bones.len(), "Cyclic rig");
        let q = c
            .tracks
            .iter()
            .find(|t| t.bone == k)
            .and_then(|t| t.rotations.as_ref())
            .map_or(s.bones[k].rotation, |rs| rs[f]);
        rot = rot.mul(&Mat4::from_quaternion(q));
        i = s.bones[k].parent;
    }
    rot.transform_vector(Vec3 {
        x: 0.,
        y: 1.,
        z: 0.,
    })
}
fn roll(s: &Skeleton, c: &Clip, f: usize) -> f32 {
    side(s, c, f).z.clamp(-1., 1.).asin().to_degrees()
}
fn mul(a: Quat, b: Quat) -> Quat {
    Quat {
        x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        y: a.w * b.y + a.y * b.w + a.z * b.x - a.x * b.z,
        z: a.w * b.z + a.z * b.w + a.x * b.y - a.y * b.x,
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    }
}
fn inv(q: Quat) -> Quat {
    Quat {
        x: -q.x,
        y: -q.y,
        z: -q.z,
        w: q.w,
    }
}
fn q(c: &Clip, k: usize, f: usize) -> Quat {
    c.tracks
        .iter()
        .find(|t| t.bone == k)
        .unwrap()
        .rotations
        .as_ref()
        .unwrap()[f]
}
fn offset(s: &Skeleton, c: &Clip, k: usize, f: usize, deg: f32) -> Quat {
    let mut i = s.bones[k].parent;
    let mut parent = Quat {
        x: 0.,
        y: 0.,
        z: 0.,
        w: 1.,
    };
    while let Some(j) = i {
        parent = mul(q(c, j, f), parent);
        i = s.bones[j].parent;
    }
    let v = side(s, c, f);
    let length = v.x.hypot(v.y);
    let a = deg.to_radians() * 0.5;
    mul(
        inv(parent),
        mul(
            Quat {
                x: a.sin() * v.y / length,
                y: -a.sin() * v.x / length,
                z: 0.,
                w: a.cos(),
            },
            parent,
        ),
    )
}
fn fix(s: &Skeleton, c: &mut Clip, f: usize, deg: f32) {
    for (name, part) in [("neck_0", 0.4), ("head", 0.6)] {
        let k = s.find_bone(name).unwrap();
        let v = mul(offset(s, c, k, f, deg * part), q(c, k, f));
        c.tracks
            .iter_mut()
            .find(|t| t.bone == k)
            .unwrap()
            .rotations
            .as_mut()
            .unwrap()[f] = v;
    }
}
// Scale a local rotation along its shortest arc to bind. A constant fraction
// across the clip preserves the timing and avoids snapping at small angles.
fn relative(rest: Quat, value: Quat) -> Quat {
    let r = mul(inv(rest), value);
    let n = r.w.hypot(r.x).hypot(r.y).hypot(r.z).copysign(r.w);
    Quat {
        x: r.x / n,
        y: r.y / n,
        z: r.z / n,
        w: r.w / n,
    }
}
fn angle(r: Quat) -> f32 {
    2. * r.x.hypot(r.y).hypot(r.z).atan2(r.w).to_degrees()
}
fn relax(rest: Quat, value: Quat, scale: f32) -> Quat {
    let d = relative(rest, value);
    let a = angle(d).to_radians() * 0.5;
    if a < 0.000001 {
        return value;
    }
    let k = (a * scale).sin() / a.sin();
    mul(
        rest,
        Quat {
            x: d.x * k,
            y: d.y * k,
            z: d.z * k,
            w: (a * scale).cos(),
        },
    )
}
mod replacement;
mod wardrobe;
mod creature;
mod response;
mod sound_mix;
mod rig;
mod refit;
mod error { pub use morphic::DecodeError; }
#[path = "../../../../vpkmerge/morphic/src/meshopt/vertex.rs"]
mod vertex;
#[allow(dead_code)]
#[path = "../../../../vpkmerge/morphic/src/meshopt/index.rs"]
mod index;
fn main() -> Result<()> {
    use anyhow::ensure;
    use morphic::kv3::Seg::{Index, Key};
    let args: Vec<_> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("sound-mix") {
        return sound_mix::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("refit") {
        return refit::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("rig") {
        return rig::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("response") {
        return response::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("creature") {
        return creature::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("wardrobe") {
        return wardrobe::run(&args);
    }
    if args.get(1).map(String::as_str) == Some("replace") {
        return replacement::run(&args);
    }
    ensure!(
        (7..=9).contains(&args.len()),
        "Expected stock, skin, model, clip, degrees and destination"
    );
    let (stock, skin, entry, path, dest) = (&args[1], &args[2], &args[3], &args[4], &args[6]);
    let degrees = args[5].parse::<f32>()?;
    ensure!((0.0..=15.).contains(&degrees) && !std::path::Path::new(dest).exists());
    let pak = valve_pak::open(std::path::Path::new(stock))?;
    let get = |n: &str| -> Result<Vec<u8>> {
        Ok(pak
            .get_file(n)
            .context("Missing stock resource")?
            .read_all()?)
    };
    let data = get(path)?;
    let add = decode_nm_clip(&data)?;
    let abs = if add.additive {
        decode_nm_clip(&get(
            &path.replace(".vnmclip_c", ".vnmclip+non_additive.vnmclip_c")
        )?)?
    } else {
        add.clone()
    };
    ensure!(
        !abs.additive
            && add.frame_count == abs.frame_count
            && add.skeleton_ref == abs.skeleton_ref
            && (1..=4096).contains(&abs.frame_count)
    );
    let sk = decode_nm_skeleton(&get(&format!("{}_c", abs.skeleton_ref))?)?;
    let source = valve_pak::open(std::path::Path::new(skin))?;
    let bytes = match source.get_file(entry) {
        Ok(mut file) => file.read_all()?,
        Err(_) => get(entry)?,
    };
    let hero = decode(&bytes)?;
    let s = &hero.skeleton;
    ensure!(s.find_bone("head").is_some(), "Missing head bone");
    let original = nm_clip_to_clip(&abs, &sk, s, "reference");
    let joint = args.get(7).map(String::as_str).filter(|n| *n != "head");
    let measure = |rig: &Skeleton, clip: &Clip, f: usize| -> Result<f32> {
        if let Some(name) = joint {
            let k = rig.find_bone(name).context("missing target")?;
            let value = clip
                .tracks
                .iter()
                .find(|t| t.bone == k)
                .and_then(|t| t.rotations.as_ref())
                .and_then(|v| v.get(f))
                .context("missing target rotation")?;
            Ok(angle(relative(rig.bones[k].rotation, *value)))
        } else {
            Ok(roll(rig, clip, f))
        }
    };
    // Compare the same named channels on the two bind poses, before any edits.
    if degrees == 0. {
        let stock = decode(&get(entry)?)?;
        ensure!(stock.skeleton.find_bone("head").is_some());
        let reference = nm_clip_to_clip(&abs, &sk, &stock.skeleton, "stock");
        let mut difference = 0f32;
        let mut peak = 0f32;
        for f in 0..original.frame_count {
            let stock_angle = measure(&stock.skeleton, &reference, f)?;
            let skin_angle = measure(s, &original, f)?;
            ensure!(stock_angle.is_finite() && skin_angle.is_finite());
            peak = peak.max(stock_angle.abs());
            difference = difference.max((stock_angle - skin_angle).abs());
        }
        let writable = !add.additive
            || !joint
                .map_or_else(|| vec!["neck_0", "head"], |n| vec![n])
                .iter()
                .any(|name| {
                    sk.bone_names
                        .iter()
                        .position(|n| n == name)
                        .and_then(|i| add.tracks.get(i))
                        .is_none_or(|t| t.rotations.is_some())
                });
        println!("{} {} {}", peak, difference, u8::from(writable));
        return Ok(());
    }
    let mut target = original.clone();
    let mut corrections = vec![(joint.unwrap_or("head"), degrees)];
    if let Some(extra) = args.get(8) {
        for pair in extra.split(',') {
            let (name, value) = pair.split_once(':').context("joint amount")?;
            let amount = value.parse::<f32>()?;
            ensure!(
                amount > 0.
                    && amount <= 15.
                    && name != "neck_0"
                    && !corrections.iter().any(|(n, _)| *n == name)
            );
            corrections.push((name, amount));
        }
    }
    // Local joint deltas commute. Resolve the world-space head roll last.
    corrections.sort_by_key(|(name, _)| *name == "head");
    let mut targets = vec![];
    for &(name, _) in &corrections {
        if name == "head" {
            targets.push("neck_0");
        }
        targets.push(name);
    }
    let mut before = 0f32;
    let mut peaks = Vec::new();
    for &name in &targets {
        let mut bone = Some(s.find_bone(name).context("Missing head or neck")?);
        let mut depth = 0usize;
        while let Some(k) = bone {
            depth += 1;
            ensure!(depth <= s.bones.len(), "Cyclic rig");
            ensure!(
                original
                    .tracks
                    .iter()
                    .any(|t| t.bone == k && t.rotations.is_some()),
                "Missing ancestor track"
            );
            bone = s.bones[k].parent;
        }
    }
    for &(name, amount) in &corrections {
        let k = s.find_bone(name).context("joint")?;
        let mut peak = 0f32;
        for f in 0..original.frame_count {
            let v = if name == "head" {
                roll(s, &target, f).abs()
            } else {
                angle(relative(s.bones[k].rotation, q(&target, k, f)))
            };
            ensure!(v.is_finite() && v < if name == "head" { 89.99 } else { 179.95 });
            peak = peak.max(v);
        }
        ensure!(peak > 0.05, "Already neutral");
        if name == joint.unwrap_or("head") {
            before = peak;
        }
        peaks.push((name, peak, amount));
        if name != "head" {
            let rest = s.bones[k].rotation;
            let values = target
                .tracks
                .iter_mut()
                .find(|t| t.bone == k)
                .and_then(|t| t.rotations.as_mut())
                .context("rotation")?;
            let scale = (1. - amount / peak).max(0.);
            let mut previous = None;
            for v in values {
                let d = relative(rest, *v);
                if let Some(old) = previous {
                    let old: Quat = old;
                    ensure!(
                        d.x * old.x + d.y * old.y + d.z * old.z + d.w * old.w >= 0.,
                        "rotation crosses 180 degrees"
                    );
                }
                previous = Some(d);
                *v = relax(rest, *v, scale);
            }
        } else {
            for f in 0..original.frame_count {
                let delta = -roll(s, &target, f).clamp(-amount, amount);
                fix(s, &mut target, f, delta);
            }
        }
    }
    let mut changed = add.clone();
    let mut edits = vec![];
    let mut joints = vec![];
    for &name in &targets {
        let k = s.find_bone(name).context("Missing joint")?;
        let i = sk
            .bone_names
            .iter()
            .position(|n| n == name)
            .context("Missing clip bone")?;
        joints.push((i, k));
        let t = &mut changed.tracks[i];
        if let Some(rotations) = &mut t.rotations {
            ensure!(
                !add.additive,
                "Animated additive tracks need an explicit graph mask"
            );
            for (f, r) in rotations.iter_mut().enumerate() {
                *r = q(&target, k, f);
            }
        } else {
            let delta = mul(q(&target, k, 0), inv(q(&original, k, 0)));
            let r = mul(delta, t.settings.constant_rotation);
            for (axis, value) in [r.x, r.y, r.z, r.w].into_iter().enumerate() {
                edits.push((
                    vec![
                        Key("m_trackCompressionSettings".into()),
                        Index(i),
                        Key("m_constantRotation".into()),
                        Index(axis),
                    ],
                    value as f64,
                ));
            }
        }
    }
    let mut patched = data.clone();
    if !edits.is_empty() {
        patched = morphic::patch_kv3_resource_doubles(&patched, &edits)?;
    }
    if joints
        .iter()
        .any(|(i, _)| changed.tracks[*i].rotations.is_some())
    {
        patched = reencode_nm_clip(&patched, &changed)?;
    }
    let check = decode_nm_clip(&patched)?;
    ensure!(
        check.frame_count == add.frame_count
            && check.additive == add.additive
            && check.tracks.len() == add.tracks.len()
    );
    for (i, t) in check.tracks.iter().enumerate() {
        if !joints.iter().any(|(j, _)| *j == i) {
            ensure!(
                format!("{t:?}") == format!("{:?}", add.tracks[i]),
                "Unrelated track changed"
            );
        }
    }
    let mut actual = original.clone();
    for &(i, k) in &joints {
        let t = &check.tracks[i];
        let diff = mul(
            t.settings.constant_rotation,
            inv(add.tracks[i].settings.constant_rotation),
        );
        let rs = actual
            .tracks
            .iter_mut()
            .find(|t| t.bone == k)
            .unwrap()
            .rotations
            .as_mut()
            .unwrap();
        for (f, r) in rs.iter_mut().enumerate() {
            *r = if add.additive {
                mul(diff, *r)
            } else {
                t.rotations
                    .as_ref()
                    .map_or(t.settings.constant_rotation, |v| v[f])
            };
            let d = mul(*r, inv(q(&target, k, f)));
            ensure!(
                d.x.hypot(d.y).hypot(d.z) < 0.002,
                "Pose cannot be represented by this track"
            );
        }
    }
    let mut after = 0f32;
    for f in 0..actual.frame_count {
        let a = measure(s, &actual, f)?;
        ensure!(
            (a - measure(s, &target, f)?).abs() < 0.12,
            "Readback tilt mismatch"
        );
        after = after.max(a.abs());
    }
    ensure!((after - (before - degrees).max(0.)).abs() < 0.12);
    for &(name, peak, amount) in &peaks {
        let k = s.find_bone(name).context("joint")?;
        let mut verified = 0f32;
        for f in 0..actual.frame_count {
            let v = if name == "head" {
                roll(s, &actual, f).abs()
            } else {
                angle(relative(s.bones[k].rotation, q(&actual, k, f)))
            };
            ensure!(v.is_finite());
            verified = verified.max(v);
        }
        ensure!(
            (verified - (peak - amount).max(0.)).abs() < 0.12,
            "joint peak mismatch"
        );
        eprintln!("verified {name} {peak} {verified}");
    }
    vpkmerge_core::pack(&[(path.as_str(), patched.as_slice())], dest)?;
    ensure!(vpkmerge_core::read_vpk_entry(dest, path)? == patched);
    println!("{} {} {}", before, after, actual.frame_count);
    Ok(())
}
