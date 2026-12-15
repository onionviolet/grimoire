# Windows launch safety and Mac reconciliation, December 15, 2026

Grimoire 1.35.2.0 is installed in the Windows per-user location. The product commit is `4e384b47`, following `aed9fb04`. Mac and Windows local main contain both. The original Mac checkout stays on `codex/absorb-upstream-1.33` with its pre-existing edits. The remote was unchanged. The [December 14 launch goal](https://github.com/onionviolet/grimoire/blob/8a9457b1/docs/launch-preflight-plan-2026-12-13.md) is to catch file-detectable failures before Deadlock starts across mod combinations and load orders.

## Current setup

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
