# Windows launch safety and Mac reconciliation, December 15, 2026

## Installed Windows update at 14:40 CST

The [player experience verification](windows-player-verification-2026-12-15.md) covers installed Grimoire `8d6d474c`. The current Global package hash begins `54C3A800EBCA`. The earlier pack hash and installer below describe the morning run. All 83 ordinary packages remain dormant. The latest pass used copied packages and did not repeat the live game launch or establish the cause of the shutdown crash.

## Earlier setup at 11:40 CST

The earlier pak11 assessment below predates the QOL-only mount. **Leave Fix Configuration alone to keep ordinary addons off.** The live Global slot is `citadel/grimoire/pak05_dir.vpk` (QOL Lock q15e, SHA-256 `18D6CC3F38A7B52BDE57219D35F5171667D0F55AFA80D6900ACECA521F946F4C`). Neither retired panel appears in that HUD. The obsolete August copy in addons/pak11 remains dormant, along with 82 other packages. No advisory was dismissed.

- V1. Windows Steam build 27334807 mounted pak05 at 11:29:35, completed dl_hideout sign-on at 11:29:43 and displayed Press any key. QOL registered 56 features. All 22 enabled features remained active in the last sample with zero feature errors. The prior q15d disabled self-parry after ten invalid Panorama x assignments. The fix separates the percentage anchor from the pixel margin. No gameplay or settings persistence tested.
- V2. Startup required an active display on this host. The headless attempt fell back to software rendering and crashed in D3D10Warp.dll. A temporary Parsec display used Intel UHD 770. After teardown the driver accepted removal and no PnP monitor remained, but Windows still reported a forced ParsecVDA target with no device path. No driver reset or restart attempted.
- V3. Both display-backed launches hit an access violation following HSR_QUIT on window close. The second dump points to client.dll+0x1eb94a0. The cause is unknown. Compare normal in-game Quit and a stock control on the same physical monitor before assigning blame. No Steam repair performed.
- V4. Grimoire product commit `2d720be5` scopes review and dependency providers to managed Game mounts in declared order. Missing, unparseable and stock-only lists retain the conservative all-enabled review. A disposable test re-enabled a dormant broken layout and the review caught it. Live read-only review with copied user data found 2,579 winning QOL files, zero broken dependencies, zero crash suspects, zero unknowns and one style warning. The banner and Settings explain that fixing configuration also mounts ordinary addons.
- V5. Windows passed 7,335 tests with 33 skipped. Type, lint (115 warnings), UI, encoding, reference and localization checks passed. Packaged smoke, restart and installed isolated-profile checks passed. Installed archive SHA-256 `01401F6B96B9B2F133CAB760028E3D7823065061A849939FC8C9560AC2BAA82A`. The profile JSON files, pak05, pak11 and gameinfo retained their hashes. Windows evidence under `.local/` includes `mount15-results`, `mount15-test.log`, `mount15.log`, `q15-launch/probe.txt`, `q15-launch/install.log`, `q15-launch/installed.log` and the three launch JSON reports. The new setup is in `coord-1214/pkgclone3/dist-mount15`. The previous installer in dist-final15 remains available for rollback.

## Earlier report before the QOL-only mount

Grimoire 1.35.2.0 is installed in the Windows per-user location. The product commit is `4e384b47`, following `aed9fb04`. Mac and Windows local main contain both. The original Mac checkout stays on `codex/absorb-upstream-1.33` with its pre-existing edits. The remote was unchanged. The [December 14 launch goal](https://github.com/onionviolet/grimoire/blob/8a9457b1/docs/launch-preflight-plan-2026-12-13.md) is to catch file-detectable failures before Deadlock starts across mod combinations and load orders.

### Earlier setup

The active August QOL Lock HUD in pak11 is incompatible with the installed game. On a read-only scan of the real set with copied profile data, Grimoire found one recorded suspect and two invalid panel types in `panorama/layout/hud.vxml_c`. They were `CitadelRadialAbilities` at line 124 and `CitadelChatWheel` at line 271. There were nine additional reviewable entries and zero unverified entries. These findings overlap and do not count distinct broken mods.

The installed executable repeated both findings in a fresh profile with only that mod and copied game resources. Removing the copied mod cleared both. Putting it back reproduced both, without a recorded crash. The live pack remains enabled. Before playing, disable that version or replace it with a compatible build, then review the full set again. Removing the mod in the isolated check does not prove the rest of the live setup will launch.

## What changed

| Area | Change and evidence |
|---|---|
| Load order | Reproduced the intermittent extra review with three same-size files sharing a timestamp. The original code failed in launchDisposable.test.ts after moving unrelated art ahead of two HUD mods. Successful renames now invalidate the source and destination VPK caches. Moving the art preserves the acknowledgement, while swapping the overlapping pair expires it. |
| Incomplete reads | Missing stock HUD output, failed Citadel and core reads, partial mod output, unreadable mod directories and unavailable panel binaries give an unverified review. Failed reads can be retried. The stock walk queries the pack that owns each path. A core retry test then exposes the broken mod import and prevents startup. |
| Recovery | Version 3 retains the active video.txt path, hash and contents. Older points remain readable. Preview detects edits and path changes. Restore authorization and rollback include video settings alongside the Windows Locker, Steam option and trial handling. Setup history now distinguishes different video paths and bytes. |
| Recipes and updates | Replacing a same-name recipe requires confirmation. Rename and delete use the mod mutation lock. Managed Linux and manual Mac installs retain platform-specific update behavior. The packaged Windows app also includes the earlier Steam state and stale Deadworks path fixes from a7a3b765. |
| Presentation | The first packaged check called two panel failures in one pack multiple mods. The final dialog counts distinct mods and reports each panel and line. |

The Mac integration was selective. The original working directory had 287 changed or untracked entries and a divergent branch. The Windows release workflow already pins a newer engine than the October Mac work. The final package uses fork vpkmerge 0.30.1 at c34fadf with its YCoCg marker. An earlier diagnostic package used the stock reader and was not installed.

## Verification

Windows logs below are relative to `C:/Users/wayba/dev/grimoire/.local/`.

- V1. The original equal-timestamp regression failed in `old15.log`. The expanded launch suite passed 114 tests including the copied gameinfo check. The recovery and recipe run passed 89 tests. See `focus15b.log` and `recovery15b.log`.
- V2. The full suite passed 7,333 tests with 33 skipped on the final product commit. See `ship15-results` and `ship15-test.log`. Type checking, upstream references, encoding, UI and localization checks passed. Lint passed with 115 warnings after excluding nested scratch checkouts that had supplied conflicting TypeScript roots.
- V3. The packaged smoke passed launch and restart with disposable data, SQLite and FTS5, the worker, renderer and asset protocols. No unresolved main imports. See `package15.log`. The installer is `coord-1214/pkgclone3/dist-final15/Grimoire-Setup-1.35.2.exe` with SHA-256 `6DD8092C2B82C225C75175AA2862EF6358089E6665454717025DF6E484E931D7`.
- V4. Setup exited 0. The installed executable, app.asar, SQLite binding and fork engine matched the tested package. The archive SHA-256 is `F2FC7E20405A156F768383C4EEA3D326513CE369C2ED70C9594696AFC45BCEFD`. All six live profile JSON files and the active pak11 retained their hashes. See `install15.log`.
- V5. The installed executable used an isolated profile. The dark dialog reported missing panel binaries. Restoring them in the same session revealed both invalid types in the light dialog. Neither offered Launch anyway. Cancel reached zero game starts with the launch IPC replaced by a counting stub. Setup history changed with the set, and recipe rename and delete passed via preload. See `installed15.log` and `coord-1214/livepf15.json`.

No live game launch, Steam repair, live profile restore, Mac installation or publication was performed. A file review cannot establish runtime script or native behavior. A successful live game session after resolving the obsolete HUD remains unverified.
