# Skin Doctor local tools

Build with Node and Rust 1.98.1 using the sibling vpkmerge checkout (tested at 60c2718). Run from the Grimoire root after fetching the engine and before packaging.

    node tools/skin-doctor/build.mjs

The worker and Blender script ship in the existing vpkmerge resources directory. They are local build artifacts. A checkout without the worker can inspect poses but cannot produce correction VPKs. Blender 5.1 is needed for fitting only. Windows uses the Blender Foundation folder under Program Files.

In Door Stuck, select a hero, Appearance, Skin parts and Skin Doctor. Pick a peak frame, adjust the correction, compare Original and Edited, then export or install. The adjustment applies to one clip across all skins. Undo install restores the preceding version or disables a first installation. A competing enabled provider blocks replacement. The next visit to an installed clip checks its source fingerprint and rebuilds a stale recipe for review. Use Install patch to apply it. These checks cannot verify an in-game animation mask.

Export rig creates a stock GLB with named sockets and sample animations. Fit GLB expects a self-contained, upright mesh in a comparable rest pose. Name the mesh body or gun to select it from a larger file. Unnamed meshes are combined if no match exists. The worker matches the bounds, transfers weights from the nearest surface, normalizes four influences and samples the exported animation bounds. Choose a new output filename. Inspect fingers, shoulders, hair and held objects in Blender before packing a replacement. Geometry fitting does not generate a VPK.

The optional Windows integration test reads the local game and writes only to temporary directories. Set DOCTOR_GAME to the citadel directory with Holliday skins at addons slots 14 and 83. It also uses the local original trial and GLB fixture named in the test. Run pnpm exec vitest run electron/main/services/skinDoctor.test.ts.
