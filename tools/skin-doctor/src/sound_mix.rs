use anyhow::{ensure, Context, Result};
use vpkmerge_core::{pack, read_vpk_entry, SoundEvents};

// Read only replacements for this stock event. Keep the event's base, volume,
// timing and every sibling event intact. Give each distinct recording one slot.
pub fn run(args: &[String]) -> Result<()> {
    ensure!(
        (9..=23).contains(&args.len()),
        "Expected 2 to 16 sound mods"
    );
    let (base, entry, event, out, token) = (&args[2], &args[3], &args[4], &args[5], &args[6]);
    ensure!(
        token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid mix ID"
    );
    let mut events = SoundEvents::from_vpk(base, entry)?;
    let original = events.to_json();
    let field = original
        .get(event)
        .and_then(|e| e.get("vsnd_files"))
        .context("No direct sound pool on this event")?;
    let pool = field
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(field));
    ensure!(
        !pool.is_empty() && pool.len() <= 128,
        "Unsupported sound pool"
    );
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut paths = Vec::new();
    let mut total = 0;
    let mut looping = None;
    for source in &args[7..] {
        let mut matched = false;
        for path in pool {
            let name = path
                .as_str()
                .context("Invalid clip")?
                .replace('\\', "/")
                .to_lowercase();
            let clip = if name.ends_with(".vsnd_c") {
                name
            } else {
                format!("{name}_c")
            };
            let Ok(bytes) = read_vpk_entry(source, &clip) else {
                continue;
            };
            matched = true;
            if files.iter().any(|(_, data)| *data == bytes) {
                continue;
            }
            let repeat = morphic::sound::vsnd_looped(&bytes)?;
            ensure!(
                looping.get_or_insert(repeat) == &repeat,
                "Cannot mix loops and one-shots"
            );
            total += bytes.len();
            ensure!(
                total <= 128 * 1024 * 1024 && files.len() < 64,
                "Sound mix too large"
            );
            let dest = format!("sounds/grimoire/mix_{token}_{}.vsnd", files.len());
            files.push((format!("{dest}_c"), bytes));
            paths.push(dest);
        }
        ensure!(matched, "A selected mod has no replacement for this event");
    }
    ensure!(paths.len() >= 2, "Select at least two distinct sounds");
    ensure!(
        events.set_vsnd_files(event, &paths),
        "Event no longer available"
    );
    files.push((entry.to_owned(), events.encode()?));
    let refs: Vec<_> = files
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_slice()))
        .collect();
    pack(&refs, out)?;
    let check = SoundEvents::from_vpk(out, entry)?.to_json();
    let mut expected = original;
    expected[event]["vsnd_files"] = paths.into();
    ensure!(
        check == expected,
        "Sound event round trip changed unrelated metadata"
    );
    for (key, data) in &files {
        ensure!(&read_vpk_entry(out, key)? == data, "Packed clip changed");
    }
    Ok(())
}
