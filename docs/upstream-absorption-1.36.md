# Upstream v1.36 intake (slice 1: Global mods and reorder)

Source intake checked 2026-12-14 against upstream `a6bec1ae` (v1.36.0 is
`13194dbd`; fork base `6fec44a1`). This slice brings only upstream `1e81fd99`
(Global mods back on the Installed list, with a Global load-order reorder) into
the fork, applied by hand in nine steps because a straight cherry-pick
conflicted in 13 files. The rest of the 1.36 range is listed below as later
slices. This is source integration evidence, not a release or an engine
acceptance record.

## Decisions

| Surface | Decision | Reason |
|---|---|---|
| `services/mods.ts` | Merge | Upstream's `reorderPriorityMods`, metadata batch and recovery guard, and transactional slot move are taken. Kept from the fork: `ensureModUids`, the `folders` parameter on slot lookup, `confirmUnbound` on disable, and `migrateModMetadata` inside the slot move (it overwrites the destination row so a uid cannot be orphaned). `ensurePriorityMountConfigured` is a fork helper on `fixGameinfo`; upstream's `system.ts` changes are not merged. |
| `services/metadata.ts` | Take upstream | Needed for `applyModMetadataBatch` and `getMetadataPath`. |
| `ipc/mods.ts` | Merge | Fork `startStartupImpostorScan` runs first, then upstream `scanModsAfterMutations` and `assertActiveModInstallation`. New channel `reorder-priority-mods`. |
| Preload, electron types, `api.ts` | Union | `reorderPriorityMods` added beside the fork model-compatibility entries. |
| `lockerRandomizer.ts`, `appStore.ts` | Merge | Upstream's visible-mod filter feeds the shuffle planners; the fork's Foundry pool, card shuffle, sound and vanilla options stay. |
| `GlobalModPicker.tsx` | Keep fork | The fork picker moves mods into the priority root through `setModPriorityFolder`. |
| `Locker.tsx` | Keep fork | Only the Global tab's load-order strip is wired to `reorderPriorityMods`. |
| `Installed.tsx` | Merge | Upstream body, fork model-compatibility handlers kept. |
| i18n | Union | By key; `installed.priority.busy` kept. Manifest regenerated, never hand-merged. |

## Launch preflight guard

Upstream's Global reorder renumbers slots in `citadel/grimoire`, which mounts
ahead of `addons`. The preflight reads the real slot order, so a reorder,
disable or profile switch that exposes a broken Panorama import must block the
ordinary launch with zero starts and clear when reversed.
`launchDisposable.test.ts` ("upstream Global reorder, disable and profile
switch ...") pins all three on a disposable game with a fake launcher. Negative
controls: a no-op `reorderPriorityMods` fails the reorder case, and mounting the
priority folder last fails the masking and profile cases.

## Later slices (not taken)

| Upstream | Area | Note |
|---|---|---|
| `79cfbd8e` | False gameinfo warnings | Touches `mods.ts`, `system.ts`, `performanceConfig.ts`; check against the fork preflight. |
| `53b20b48` | Profile reorder by drag | |
| `3649b863` | Performance preset comments and order | Fork has `userConvars` plus `pinnedConvars`. |
| `d9348189`, `9ffe222b`, `2d822a59` | Discover | |
| `2e833115` | Spanish translations | |
| `d1ca843c`, `3e4a9499`, `f80c1ef8`, `5f445e7d` | Installed UI | `5f445e7d` mod-safety selector may interact with the fork double-load check. |
| `8750591b`, `9a32947c`, `f83e9d03`, `78e0c4f0`, `316703b4` | Dependencies and packaging | Engine pin and fork workflows stay. |
| `13194dbd`, `a6bec1ae`, `a31896fb` | Release | Likely skip. |

## Open gates

- **Not run:** the GUI reorder on a real profile, Source 2 behavior, and CI.
- `ensurePriorityMountConfigured` differs from upstream (no
  `requireGrimoireMount`) until upstream's `system.ts` is taken.
