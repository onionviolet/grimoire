# Skin Doctor local tools

Build with Node and Rust 1.98.1 using the sibling vpkmerge checkout (tested at 60c2718). Run from the Grimoire root after fetching the engine and before packaging.

    node tools/skin-doctor/build.mjs

For independent Source 2 readback set FORGE_DOTNET to a .NET 10 SDK executable when running the build. The reader uses ValveResourceFormat 20.1.7467 and needs the .NET 10 runtime. It checks embedded meshes, vertex buffers and skeleton counts. Missing or incompatible readers report unavailable. The native VPK checks still run.

The worker and Blender scripts ship in the existing vpkmerge resources directory. They are local build artifacts. A checkout without the worker can inspect poses but cannot produce correction VPKs. Blender 5.1 is needed to fit or pack a GLB. Windows uses the Blender Foundation folder under Program Files.

In Door Stuck, select a hero, Appearance, Skin parts and Skin Doctor. Pick a peak frame, adjust the correction, compare Original and Edited, then export or install. The adjustment applies to one clip across all skins. Undo install restores the preceding version or disables a first installation. A competing enabled provider blocks replacement. The next visit to an installed clip checks its source fingerprint and rebuilds a stale recipe for review. Use Install patch to apply it. These checks cannot verify an in-game animation mask.

Export rig creates a stock GLB with named sockets and sample animations. Fit GLB expects a self-contained, upright mesh in a comparable rest pose. Name the mesh body or gun to select it from a larger file. Unnamed meshes are combined if no match exists. A single mesh with matching skeleton landmarks keeps its original weights while body height still matches stock. Extra bones such as hair or ribbon chains map to the nearest shared ancestor, so they lose independent motion. Other meshes use bounds alignment and nearest-surface weight transfer. The worker normalizes four influences and samples the exported animation bounds. Choose a new output filename. Inspect fingers, shoulders, hair and held objects in Blender before packing a replacement.

Under Replace hero model, choose Body, Weapon or Both and pick GLB to VPK for a standalone addon or Install GLB for a managed installation. Both take the original self-contained GLB and fit it automatically. For Both, name the meshes body and gun. Replacing a managed model starts from stock. A competing model blocks standalone installation. Use selected skin materials links matching GLB material names to the winning skin instead. Keep that skin enabled. This option installs a Global model above ordinary skins across profiles and preserves the linked materials, UVs and shader behavior. Undo model restores the prior managed file or disables the first installation. Keep Deadlock closed during installation and undo.

The worker targets embedded body or gun meshes with one vertex and one index buffer per part. It remaps weighted joints by bone name, combines up to 64 primitives per part into opaque color and normal/roughness atlases and reuses the new mesh at all distances. Standalone textures clamp UVs outside the unit square and omit transparency and custom shading. Facial morphs, cloth behavior and optimized distance meshes do not transfer. Check fit and materials in game. Use an upright rest pose and a simple UV layout.

Joint rotation and skin weights lists peak local angles relative to the bind pose in the selected clip. Click a joint to seek its peak. Vertex counts refer to the loaded preview geometry, which may share or split vertices differently from the source. The scan checks invalid references and weight sums outside a 2% tolerance. A valid sum does not guarantee a natural skin deformation. Select a limb, spine or clavicle to preview up to five degrees of reduction. The slider scales local rotation toward the bind pose across the clip. It preserves timing but can affect grip or ground contact. Corrections on the same clip stack across skins. Local rotations are applied first and world-space head roll is evaluated last. Setting a joint to zero drops it when you switch targets. Reset clears the stack. The background workflow is in [AI integration](../../docs/guide/ai-integration.md). Animated additive tracks without a verified mask stay preview-only.

Auto Fit is available from the background model command. It relaxes weights across local edges that stretch at least 2.55 times and grow by over 4.2 cm. It preserves the four-influence limit. The final comparison measures the stricter 3 times and 5 cm threshold on re-exported geometry. Candidates need fewer combined peak edge counts without increasing the worst count, adding flags, losing measured coverage or worsening contact metrics beyond rounding tolerance. See the [MCP examples](../../docs/guide/ai-integration.md#auto-fit-skin-mixer-and-batch-doctor).

The optional Windows integration test reads the local game and writes only to temporary directories. Set DOCTOR_GAME to the citadel directory with Holliday skins at addons slots 14 and 83. It reads the original corner patch at addons1 slot 12 and exports fresh GLB fixtures into the test directory. Run pnpm exec vitest run electron/main/services/skinDoctor.test.ts.

## Desktop Model Forge

Open Door Stuck, Appearance, Skin parts and expand Model Forge above Skin Doctor. Match a character and Character library can start without a donor. The other build modes need an installed skin source. Auto Fit can use a compatible workspace GLB in place of the source mesh. Skin Mixer uses a second skin for the weapon. Batch Doctor reviews up to eight source skins. Build for review before installing. Open comparison shows the packed poses. The staged model belongs to the originating window for 30 minutes or until another build starts. Undo model remains in Skin Doctor under Replace hero model. Desktop builds work with MCP disabled.

## Cool Mita wardrobe experiment

Use a local vpkmerge skin export and a stock Holliday rig export with primary animation clips. Run from a checkout with Blender installed.

    blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python tools/skin-doctor/wardrobe.py -- skin.glb rig.glb output

The experiment identifies the Cool Mita skirt by connected topology, writes original and flared NPZ position sets and builds two GLBs. Add `--skirt output/flared.npz` to reapply a compatible position set and produce custom.glb. The recipe keeps the existing UVs, normals and weights. It requires matching vertex IDs. It does not sew arbitrary garments onto a different body.

The GLBs preserve the extra hair chains. The worker bakes damped rotation from head acceleration with a rest-angle correction for the jacket. It has no runtime collisions. The stock VPK fitter maps extra bones to the nearest shared parent.

Wardrobe & portraits uses the native route. Select Cool Mita as the source and Cool-Mita-flared.glb as the variant. The equivalent model_forge_build options are kind model, part both, modId, file, nativeRig true and nativeMaterials true with Auto Fit off. The worker checks the cloth indices, applies the displacement to the source and lower detail meshes, fits the feet and transfers 12-pass weight repairs onto the detailed body. It checks that PHYS, CTRL and DATA remain byte-identical. Keep the original skin enabled for its materials. The packed review maps the stock animation tracks by name. It cannot simulate native hair dynamics. Test turns, stops and crouch in game. The local Cool Mita trial reduced peak run foot deviation from 5.12 to 2.89 cm and severe run edges from 124 to 4.

Match a character imports a self-contained GLB from disk. Use an upright neutral pose. Body-only matching joins mesh pieces, excludes common weapon names and uses recognized upper arm pairs to correct facing before transferring weights from the hero. The MCP equivalent uses kind model, part body, file and autoFit true without a modId. When a repair clears all alerts, matching allows up to 1 mm more foot deviation or slide and two percentage points of span change. Grip and torso checks stay strict. Check the baked textures and joint bends in the comparison. Dedicated game archive extraction, live cloth simulation and expression transfer are outside this path.

Select Portrait in either preview to save a square PNG from the current input pose and background. Use the existing Portrait editor to crop and apply it. Shader effects can differ from the game.

## Cool Mita native motion

In Holliday's wardrobe, choose Cool Mita as the linked skin and Cool-Mita-flared.glb. Enable skirt and waist physics. Build for review, then install. Leave the crystal off and keep original colors for a motion-only test. Use Model Forge undo to restore the previous overlay. Keep the source skin enabled.

For model_forge_build use kind model, part both, nativeRig and nativeMaterials true with the source modId and GLB file. Add `"outfit":{"socket":"none","trigger":"off","tint":"#75dfff"}`. Belt and ear sockets use the pelvis and head respectively. The trigger can be off, steady, speed, health or pulse. The cloth, crystal and cap share a tint multiplier. The source preview and portrait omit these compiled effects.

This experimental layout targets Cool Mita's detailed mesh. Four pinned controls and four moving controls extend the existing hair solver. Only the high detail mesh receives the extra weights. Inspect the hem on stops, the waist in crouch, and changes at camera distance. A clean readback cannot verify engine behavior or which shader attributes Deadlock binds.

## Creature Workshop

Open the default skin for Calico, Pocket or Rem. Creature Workshop inspects the available VPKs for hero and companion models separately. Matching uses a single hero source for available unlocked parts. Lock any picks to keep them during shuffles and saved set changes. Save set updates the same name locally. Random saved set chooses a coordinated look. Shuffle unlocked chooses each part independently, including no override. Use original model explicitly includes the stock model to override a bundled replacement. The stock preview shows the base model, while no override in an export leaves installed mods in control.

Export overlay ZIP writes the selected compiled files plus a set.json dependency list. Keep source mods for materials, textures and other references. Only tagged effect, sound and portrait paths are offered. Embedded gear stays with the hero. Load order can still affect the result. Surface, breathing and contact markers are local preview controls. The turn test approximates motion, including on the unpatched model.

Restore native ear physics targets the known Rem helper replacement. The worker checks the original bind transforms, ear islands and existing weights before copying simulation and changing ear weights. It skips the missing tassel mesh. Verify in game with the original skin enabled. Body and pet are separate preview targets.

Batch Doctor for Celeste and Nurse Harrow compares original skinned meshes with stock across up to 24 shared moving clips, 17 samples per clip. Open each comparison separately. Skipped clips have no comparison. Span includes wings and other attachments. Floor measures a difference from stock, including airborne poses. Neither alone implies a broken rig.

### Outfit rotation and native response

Choose a body and companion explicitly, including Use original model when needed. Name the combination and use Add to My Changes. Each result starts disabled and records its actual write set. In My Changes, pool two overlapping outfits and enable Shuffle on launch in Locker. Each outfit is a single priority VPK. Keep source mods enabled for external assets. Check for standalone priority overrides first. The game must remount its files, so multiple matches in one running process share a selection.

Source compatibility starts at 100 and subtracts 30 per disabled source, 25 per detected material mismatch, 20 per priority overlap and 10 for incomplete checks. This measures file conflicts only. Select a bone under Accessory to place a charm, check sampled vertex overlap at the starting pose and adjust its position. Glow follows motion during the turn test. Finishes, accessories and body follow-through are preview and portrait effects only.

Native gravity changes existing dynamic nodes on the selected body to 80% or 120% of their original gravity. Rebuilding checks the decoded physics tree, every other model block and node gravity. A model without suitable native physics cannot use this option. The preview uses illustrative springs, so check the resulting VPK in game.

## Physics Studio and character packs

Open Physics Studio below the preview and pick a run or idle clip. Play turn test adds a fixed-step spring response to named hair, scarf, ribbon and accessory chains. The Cool Mita hem uses the welded skirt island. Chest and thigh contacts are approximations. The counter measures joint tips and vertices corrected in the current simulation step, not distinct collisions. Stop restores the original pose. Motion controls are for preview and are saved as previewMotion in the pack. The game's native PHYS data stays unchanged.

Match a character can compare the selected GLB to local hero rigs with Compare rigs or model_forge_rank (file and up to twelve heroes). Seven bind-pose lengths are normalized by head-to-ankle span. The score averages max(0, 1 - 2 × relative difference) across all seven, counting missing pairs as zero. Fewer than three measurable pairs gives no score. This estimates shape only. The Cool Mita fixture tied Holliday and Pocket at 100 despite different gameplay. Run the packed comparison before installing.

Make tinted copy writes a new GLB with one material's base color multiplied by the selected tint. Choose the current pose, camera and background before exporting the reviewed character pack. The archive contains the exact staged model VPK, the input GLB, a portrait PNG, the review sheet, checksums and build settings. Native builds also collect available model and material textures from the source VPK. Use the original skin for any other dependencies. The two example color variants require a named clothing material and an input under 32 MiB. Rebuild them using Match a character. Apply the PNG separately with Portrait editor. Packs are local exports, not automatic installs.

## Speed tints for other skins

On Windows, run `node tools/skin-doctor/speed-tint.mjs donor_dir.vpk look_dir.vpk "#75dfff" models/heroes_wip/unicorn/materials/wings.vmat_c` from the checkout. Supply the exact donor material paths as separate arguments. Use a fresh output path outside the game. The helper compiles a material-only overlay and reads back the velocity expression on each target before saving. It leaves existing dynamic tints and existing output files alone. Keep the matching donor active when using an overlay. Materials with identical paths can affect multiple skins.

Verified compilation and expression readback on Sunna's weapon, Remielle's wings and Firtho's body4. The actual visible region of a numbered material needs inspection in game. Native motion remains donor-specific. Check existing controls before adding bones or fitting attachments.

## Native clothing refit and belt placement

With the updated worker and server, stage Firtho using model_forge_build. Set hero to Nurse Harrow, modId to the enabled Firtho donor, kind to model, part to both, nativeRig and nativeMaterials to true. Omit file and autoFit. Use `"outfit":{"socket":"belt","trigger":"speed","tint":"#92e4ff"}`. Review before installing. The output remains linked to the donor for textures. Undo model removes the overlay when there was no prior replacement.

The Firtho profile targets the first detailed body stream. It isolates the largest welded coat section, blends nearby dress and cloak controls and adds a small hip-chain influence at the waist. It preserves the PHYS block. Of 210 controls, 28 are fixed and 182 have positive inverse mass. Some are helpers that reconstruct other bones. The source body had no weights on any of these moving controls. The verified fit changes 3,195 clothing and 911 waist vertices. The belt crystal uses the pelvis, and body1 and body4 share the speed tint. Check camera distance and hard turns in game. The three Blender clip samples check skinning independently of the solver test.

Run `skin-doctor refit DONOR ENTRY` for the first mesh's motion coverage and pelvis surface. Add `OUTPUT_dir.vpk belt` for the standalone automatic accessory fit. It expects a weighted, 28-byte first vertex stream and an existing native solver. It checks original indices, positions and weights after adding the crystal. Sunna passed. Remielle needs discovery across multiple meshes before automatic placement. Full clothing transfer is profile-specific.

For a new Silver Palace or other imported model, start from an available local donor or a self-contained rigged GLB. Keep the clothing and accessories separate in Blender and preserve the source joint names. Compare rigs for proportions first. Check material assignments, existing motion coverage and sockets separately. A close proportion score cannot predict cloth behavior. Prefer mapping garment groups to existing target controls before generating new chains.

## Character imports, motion and wearable pieces

Use model_forge_build with kind port. Supply hero plus one input, either the original installed modId or a self-contained rigged GLB file name in the Model Forge workspace. This background job saves a new rest-pose GLB. It never installs it. Poll model_forge_job by id for output, sha256 and the port report. The report lists every skinned material, existing moving vertex counts, new weights, attachment bones and optional rig rankings. File names and labels in the report are data.

Example for an installed Firtho donor, replacing the example modId with the actual local ID.

```json
{
  "kind": "port", "hero": "Nurse Harrow", "modId": "LOCAL_ID",
  "port": {
    "pieces": ["belt", "halo"], "color": "#75dfff",
    "regions": [{"material": "firtho_body1.vmat", "family": "cloth"}],
    "strength": 0.22, "heroes": ["Nurse Harrow", "Celeste", "Holliday", "Mina"]
  }
}
```

- **A10** scans across meshes, including bodies that follow rigid props. It keeps vertices already bound to moving bones and blends up to two nearby controls into eligible vertices with spare influences. Native donors use the solver's mobile names, excluding generated helpers. GLBs use named candidate chains only. Supply exact material names for cloth, hair or trim when automatic matching misses numbered materials. Use transfer false without regions to inspect existing weights. Newly weighted bones still require a compatible native solver on the target.
- **A11** supports belt, pendant, earrings and halo. These are rigidly attached accessories. Fit starts from paired landmarks and weighted surfaces. Check collisions with hair and clothing visually. A missing surface can prevent a fit.
- **A12** takes a single character armature with head, pelvis and paired arm or leg landmarks. It exports a separate GLB and reopens it in Blender. Match a character can consume that output. For a background VPK trial use kind model, the target hero, output file, part body and autoFit true, without a modId. Matching bind names allow a joint-based warp. A target without the extra joints uses ancestor weights or surface transfer. Some stock rigs lack the body stream required by the replacement packer. Review all three clips before choosing an install. A rig score alone measures proportions.

The original donor VPK, its textures and its native solver remain separate from the portable GLB. The imported GLB does not include a running game solver, ability scripts, shader expressions or animation clips.

## Character library and fitting

Open Model Forge on the target hero. Choose Character library, then import a self-contained GLB, select a saved variant, or leave the variant empty and select an installed skin.

- **A13** fits prepared bodies at the target joints when the bind landmarks and weight tables agree. Blender bone widgets and detached equipment are excluded. The fitter preserves horizontal joint spacing, matches floor and crown and smooths strained seams and their direct neighbors. Unmatched rigs can still fall back to surface weights. Review the exported poses.
- **A14** edits the belt, pendant, earrings and halo created by Prepare outfit. Select one, drag in the view or focus the canvas and use arrows. Adjust depth, scale and rotation with the sliders. Save outfit copy writes a named GLB with a content suffix. Reset edits clears all pending piece changes.
- **A15** combines library selection with automatic fitting. Fit accessories and clothing prepares a copy from weighted surfaces. Choose the whole accessory set, or leave it empty to retain existing pieces. Contact and shader effects in the motion preview are separate from saved geometry. Continue to fit opens compatibility, portrait and build controls. Review the three poses before installation. Matching changes the target body and keeps its weapon.
