# Skin Doctor local tools

Build with Node and Rust 1.98.1 using the sibling vpkmerge checkout (tested at 60c2718). Run from the Grimoire root after fetching the engine and before packaging.

    node tools/skin-doctor/build.mjs

The worker and Blender script ship in the existing vpkmerge resources directory. They are local build artifacts. A checkout without the worker can inspect poses but cannot produce correction VPKs. Blender 5.1 is needed to fit or pack a GLB. Windows uses the Blender Foundation folder under Program Files.

In Door Stuck, select a hero, Appearance, Skin parts and Skin Doctor. Pick a peak frame, adjust the correction, compare Original and Edited, then export or install. The adjustment applies to one clip across all skins. Undo install restores the preceding version or disables a first installation. A competing enabled provider blocks replacement. The next visit to an installed clip checks its source fingerprint and rebuilds a stale recipe for review. Use Install patch to apply it. These checks cannot verify an in-game animation mask.

Export rig creates a stock GLB with named sockets and sample animations. Fit GLB expects a self-contained, upright mesh in a comparable rest pose. Name the mesh body or gun to select it from a larger file. Unnamed meshes are combined if no match exists. The worker matches the bounds, transfers weights from the nearest surface, normalizes four influences and samples the exported animation bounds. Choose a new output filename. Inspect fingers, shoulders, hair and held objects in Blender before packing a replacement.

Under Replace hero model, choose Body or Weapon and pick GLB to VPK for a standalone addon or Install GLB for a managed installation. Both take the original self-contained GLB and fit it automatically. An active third-party model blocks installation. Disable it first or export separately. Replacing a managed model starts from stock, so only the most recently installed part changes. Undo model restores the prior managed file or disables the first installation. Keep Deadlock closed during installation and undo.

The worker targets embedded body or gun meshes with one vertex and one index buffer per part. It remaps weighted joints by bone name, combines up to 64 primitives into an opaque base-color atlas and reuses the new mesh at all distances. Tiled UVs outside the unit square are clamped. Transparency, custom shading, facial morphs, cloth behavior and optimized distance meshes do not transfer. Check fit and materials in game. Use an upright rest pose and a simple UV layout.

Joint rotation and skin weights lists peak local angles relative to the bind pose in the selected clip. Click a joint to seek its peak. Vertex counts refer to the loaded preview geometry, which may share or split vertices differently from the source. The scan checks invalid references and weight sums outside a 2% tolerance. A valid sum does not guarantee a natural skin deformation. Only head roll currently has a correction slider.

The optional Windows integration test reads the local game and writes only to temporary directories. Set DOCTOR_GAME to the citadel directory with Holliday skins at addons slots 14 and 83. It also uses the local original trial and GLB fixture named in the test. Run pnpm exec vitest run electron/main/services/skinDoctor.test.ts.
