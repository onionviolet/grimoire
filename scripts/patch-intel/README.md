# Deadlock patch intelligence

Grimoire checks SteamTracking at startup and hourly by default. Open Installed > Issues > Patch intelligence to pause checks, refresh, inspect conflicts and restore existing mod backups. Stock snapshots in userData/patch-stock retain ability, hero, mode, layout and sound event resources by build. The previous local build is a comparison point, not proof of the author’s base. The main process writes `deadlock-patches.json` to Electron userData. Each report records the tracker and installed versions, changed resources, mounted winners, unreadable inputs and shared event files. A version mismatch is a preview. A failed fetch leaves the previous timestamp intact. A comparison with 300 files is partial. The first comparison starts from build 6938.

## Local review

Run from the Grimoire checkout with the bundled vpkmerge and installed JS dependencies. Set `VPKMERGE` to override the Windows binary path. Pass the directory containing steam.inf.

```powershell
$game = 'D:\Steam\steamapps\common\Deadlock\game\citadel'
./scripts/patch-intel/scan.ps1 -Citadel $game
```

The scan writes review.md and verified.json under a fresh .local/tmp/intel/review-* directory. It inspects managed pak directories, including masked copies. Use the app report for effective winners. Custom layouts can lack a stock counterpart. Differences alone do not establish a crash. For an older baseline use `pnpm exec tsx scripts/patch-intel/run.ts $game scan FULL_COMMIT OLD_STOCK_VPK`.

## Review candidates

The standalone codec requires a sibling vpkmerge checkout with morphic and a Rust compiler supporting its APIs. Build with `cargo build --manifest-path scripts/patch-intel/Cargo.toml --target-dir .local/tmp/intel`. Set INTEL_CODEC for another binary location. Use only trusted local manifest files and known base archives.

* `pnpm exec tsx scripts/patch-intel/run.ts $game melee MOD_VPK [FULL_COMMIT]` uses SOURCE2VIEWER pointing at Source2Viewer-CLI.exe. The default reference is 6938. Only isolated heavy impact particle additions are replayed. A changed target definition or unrelated authored change stops export.
* `pnpm exec tsx scripts/patch-intel/run.ts $game sound manifest.json` takes `{"key":"soundevents/hero/punkgoat.vsndevts_c","sources":[{"base":"old_dir.vpk","mod":"custom_dir.vpk"}],"choices":{}}`. Supply the original stock for each mod. Resolve conflicting events explicitly by mapping their exact names to zero-based source indices in choices. A peer archive used as base isolates relative differences only. Missing events preserve current stock. New event names need manual review.
* `pnpm exec tsx scripts/patch-intel/run.ts $game layout manifest.json` takes `{"key":"panorama/layout/hud.vxml_c","base":"old_dir.vpk","mod":"custom_dir.vpk"}`. It can replay unique single-line panel tag edits. Structural edits require manual work. Inspect drift.json and compile the resulting source separately.

Only trust a successful run with verified.json. The KV3 outputs are single-resource overlays. Keep the original assets available and review dependencies before any in-game trial. The exporter never installs or replaces a package.
