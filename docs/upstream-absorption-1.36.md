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

## Slice 2, taken 2026-12-21

Source intake checked against upstream `e3d60e9a`.

| Upstream | Decision | Note |
|---|---|---|
| `79cfbd8e` | Merge | Performance half only. The fork already ensures the priority mount. The fork's standing control choices also count when deciding whether the saved settings are still live. |
| `53b20b48` | Take upstream | Fork card layout and busy hints kept. |
| `d9348189`, `9ffe222b` | Merge | Fork availability badge and offline/busy notices re-added to the new page. |
| `2d822a59` | Adapt | Recorded as fork ADR-020. |
| Open PR 631, head as of 2026-12-21 | Adapt | Throttle reconnect ported onto the fork's durable checkpoint transfer. It never reconnects once the whole body has arrived. |

Already present: `3e4a9499`, `5f445e7d`, `f80c1ef8`, `9e27b819`, `9a32947c` and
the dependency versions from `8750591b`.

## Not taken

| Upstream | Area | Note |
|---|---|---|
| `3649b863` | Performance preset comments and order | Fork has `userConvars` plus `pinnedConvars`. |
| `2e833115` | Spanish translations | |
| `d1ca843c` | Locker hero layout | Fork Locker differs. Not compared in detail. |
| `e3d60e9a`, `f83e9d03`, `78e0c4f0`, `316703b4` | Nightly channel, packaging | Fork has no nightly workflow. |
| `13194dbd`, `a6bec1ae`, `a31896fb` | Release | Skip. |
| Open PRs 630 and 632 | Download server choice, large-library speed | Wait for upstream to merge. |

## Open gates

- **Not run:** the GUI reorder on a real profile, Source 2 behavior, and CI.
- `ensurePriorityMountConfigured` differs from upstream (no
  `requireGrimoireMount`) until upstream's `system.ts` is taken.

## Slice 3, 2026-12-24

Fork base d1d3c59a includes the three local Foundry commits after ec8d8880.
Upstream main and nightly v1.36.1-nightly.20261215112843.213.ge3d60e9 both
resolve to e3d60e9ae40d741bc3f7048a072f8e9780e426ca. The December 24 nightly
run 51682268553 used the same revision. Keep the fork release feed.
The 22 commits outside the fork's ancestry include prior manual ports.
Earlier dispositions stand except where updated below.

| Source | Decision | Rationale |
|---|---|---|
| 2e8331159bf88b75e3b0dd22f0fb18a8d6119809 | Take Spanish | Original MIT catalog, fork manifest regenerated. 3,452 of 5,718 English keys match. Missing text falls back to English. |
| PR 630 at 5d9dbec898acfb4fed872aa96dfc831b9c1617b6 | Wait | Manual mirror selection bypasses the probe and keeps fallbacks. Revisit after upstream merge. |
| PR 631 at 3d180b1f5a3703391bad60f585671430136e0d40 | Already adapted | 099c5e39 preserves checkpoint resume and skips reconnect on a complete body. |
| PR 632 at 8746c3f83db5e27ce69ea305b604a3490a74ead6 | Wait | 78 files, including conflict cache invalidation and Installed state. Verify a priority reorder during an in-flight scan before adopting. |
| PR 633 at 242d42290c5b093f69300f56f8368710a6f874fa | Adapt | Vite 8.3.7. Resolve against the fork's dependencies and retain its test environment. |

The two other ahead default branches offered a partial Russian edit
(VladikDroid 70890af6) and a Nix hash for a different lockfile
(Doloro1978 cc8011e7). Skip both. Neither fork listed pull requests.

Local Windows checks on the combined changes passed. Vitest reported 7,541
passed and 35 skipped. All three nightly version tests passed. Typecheck,
build, UI, locale, encoding, private notes, references, artwork and engine
checks passed. Lint had 122 warnings and zero errors. Headless Edge loaded
the built locale module, switched es to en and back, kept es on reload and
used English for a missing entry. No packaged app or game launch was tested.

## Follow-up intake, 2026-12-24

The following decisions supersede the two waits in slice 3. Both upstream
heads still matched the pinned MIT revisions above.

| Source | Integrated | Scope |
|---|---|---|
| PR 630 | 8d3269c0 | Optional GameBanana mirror, diagnostics and queue label. Automatic stays the default. Retained checkpoint resume, job identity and fallback routing. Wait for the saved preference before measuring it. |
| PR 632 | 8f3f71aa, 69589fee | Bounded parallel directory reads, truncation tests and the Installed grid. Retained the fork entry index existence check. Kept the fork's conflict, catalog, IPC and card state. No broad store replacement. |

The initial parser port broke two fork entry-index tests by dropping the
existsSync import. After restoring it all 189 parser, worker and conflict
checks passed. An alternating Windows comparison returned identical paths
on 86 VPKs. First usable card time improved on the Installed component with
a 151-entry snapshot and simulated IPC. Placeholder grid scrolling showed
no timing improvement. These checks do not measure game launch time.

Other local changes include localization history hints (f544a25e) and
disabled single-file reinstall preservation (1612c7b6). Integrated local
main through d1904048 in fd022c7f. The only conflict was the generated
locale manifest. Regenerated from the combined catalogs.

Final combined Windows run passed 7,563 Vitest tests with 36 skipped and
all three nightly version tests. One earlier profile-history timeout passed
in isolation and on both subsequent full runs. Typecheck, build, UI,
locale, encoding, reference, private-notes, engine and artwork checks passed.
Lint reported 122 warnings and no errors. Headless Edge exercised the
localization picker, manual mirror selection and automatic reset with
simulated IPC. No live download, app installation or game launch.
