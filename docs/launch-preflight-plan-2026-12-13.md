# Catch a broken mod setup before Deadlock starts

Proposal by Codex, December 13, 2026. Weibao wants to avoid a failed launch, restarts and Steam file repair. The stop conditions below are proposed. No release or install change.

## Start with the current Windows fork

Main 2fee9576, package 1.35.2. The installed executable reports 1.35.1. Check those paths separately. Read [launchPreflight](../electron/main/services/launchPreflight.ts), [launch IPC](../electron/main/ipc/launch.ts), [review UI](../src/components/launch/LaunchPreflightHost.tsx) and [review state](../src/stores/launchPreflightStore.ts). The older [advisories](crash-advisories.md) describe passive warnings. Ordinary modded launch already reviews enabled user mods, excluding reserved Locker entries. It can flag prior crashes and changed Panorama or vdata resources. It offers disable or proceed. A flag alone cannot identify the cause of a prior crash.

**G1. An old acknowledgement suppressed a new finding.** In a temporary Windows Vitest probe using the [service test harness](../electron/main/services/launchPreflight.test.ts), flag layout A, acknowledge it, reset the service caches and substitute flagged layout B in the mocked package directory. Keep the game build, ID and size fixed. Zero warnings returned and assertLaunchPreflightClear resolved. Change size alone from 100 to 101 and the service reports B and rejects launch. The read-only scanner can reuse a stable mod UID or metadata key. Repeat with real package files in a disposable folder to test the entire scanner path. Use the new finding as a regression case when updating the key.

**G2. Missing evidence looked clear.** With one enabled mod, no known crash and a rejected build fingerprint lookup, the main-process assertion resolved. The two December 13 service probes demonstrated current behavior with mocks. Neither called the game. Check the 3-second crash refresh and 15-second vdata waits, failed reads and missing baseline separately. A clean first install should have a way to establish a baseline.

**G3. Trials have a different path.** The IPC handler explicitly skips the ordinary preflight for trials and isolation. Inspect the effective set after trial staging and before process creation. Preserve the diagnostic use of isolation for uncertain cases. A confirmed broken dependency and an unconfirmed suspect need different outcomes.

## What the scanner can know before launch

Codex proposal, December 13. Classify the consequence separately from confidence. The goal is to prevent an unusable setup and explain it without making a guaranteed crash prediction.

| Evidence | Classification and next check |
|---|---|
| A required active archive segment is missing, or the selected mount cannot load the requested profile | Demonstrable configuration defect. Stop that route and show the exact repair. A missing mount can simply mean no mods load. |
| Winning HUD layout imports a missing required stylesheet or script | Identify the dependency chain and prove no provider supplies it, including stock and generated files. Stop a confirmed unusable configuration. A generic HUD error can originate in a nested include. |
| Stock changed under a layout, style or script override | Compare old stock, new stock and the final override, including panel names, snippet contracts, classes and events. Explain possible missing UI or behavior. A changed file alone warrants review. |
| Old full-file vdata, outdated model attachment or incompatible rig | Reuse [data checks](../electron/main/services/vdataCheck.ts) and [rig comparisons](../electron/main/services/heroRigCompatibility.ts) where applicable. Report omitted fields, broken camera or animation separately from startup failure. |
| Newer compiler or reader available | Record versions, test a known-good current resource of that type and re-read the packaged output. Unknown parser support is a tool limitation. A version mismatch alone says little about the game. |
| Same crash signature recorded after a specific load | Compare the recorded build, effective order, content digests and the resource actually named. Exclude masked providers. A vanilla occurrence weakens attribution. Avoid inducing a real crash. |

Use [the patch comparison](../electron/main/services/compatibility.ts) and [launch records](../electron/main/services/crashAdvisories.ts) before adding another index. Compare A alone, B alone, A+B and reversed order in fixtures. Measure both false blocks and known misses. A successful startup still leaves map, hero, shop and reconnect behavior untested. On patch day invalidate only evidence whose dependencies changed when dependency coverage is complete. Otherwise mark the affected scope unknown.

## Proposed sequence

1. **Know what will load.** Check game build, root and search paths before attributing faults to a mod. Reproduce the missing add-on path on a disposable Windows configuration. Preview Fix Configuration, repeat it, inspect the result and restore the original. Enumerate installed mods and show which are disabled, shadowed, active or unresolved. Resolve the real winning files across profile order, loose resources, generated packs and [Locker](locker-global-mods.md). Include external files that can affect that launch. Explain unscanned coverage.
2. **Check each item and the combination.** Verify readability, structure, required resources and version constraints. Compare changed dependencies with a known baseline. Test two individually valid mods that break together, and a harmless override. Identify the winning path and affected pair. Bind findings to file digests, build, mount order, dependencies and scanner version. Cache stable work on import or update. Invalidate on changes, including a Steam patch or reorder.
3. **Decide before process creation.** Put one check in the main process for every Grimoire route that can start a modded game, including trials. Recheck the final staged set after review. A change during review must trigger another check. Prove a vanilla route actually excludes the failing files. Direct launches outside Grimoire are outside this protection.
4. **Recover without damaging the library.** Show the reason, evidence and smallest affected set. Offer a temporary clean profile or disable the suspect group in a copy, rescan and launch once. Journal the original order, active profile and touched files. Restore on cancel, failed staging, exit or next start after interruption. Detect external edits before restoring. Never silently delete mods, verify Steam files or reinstall the game.

| Finding | Proposed result |
|---|---|
| Confirmed incompatible combination on this build, structurally broken active package or invalid required mount | Stop the affected route. Show the precise fix and rescan. No generic proceed button for a confirmed blocker. |
| Suspected regression, prior crash association or changed base file | Show the evidence and uncertainty. Offer temporary isolation or explicit review tied to this exact setup. |
| Missing build, unavailable baseline, timeout, scanner error or unreadable evidence | Show incomplete coverage, retry, cancel or use a verified clean route. Never silently convert unknown to clear. |
| No detected issue | Launch once. State what was checked. Runtime failures remain possible. |

## How to prove it

Use a fake launcher and disposable files first. Assert zero starts on blocked, incomplete pending review, cancelled or changed-after-review runs. Expect exactly one on an accepted setup. Include modded, trial, repeated clicks, restart mid-recovery, valid older profiles, same-size replacements, a harmless collision and a broken pair. Compare original bytes and order after recovery. Measure cold and warm review latency, false blocks on known working profiles and missed known failures separately.

Then use a packaged Windows candidate and a known-good setup under install and launch authority. Check that the right content loads in practice, return to vanilla and restore the prior profile. Use fixtures for known bad inputs. The earlier 75 focused checks covered current source, not this proposed behavior or the installed build.


## December 13 Windows verification

Source baseline 2fee9576. Typecheck passed. Default lint stopped in the untracked .local/relsim/grimoire checkout on missing @babel/core. ESLint excluding .local and .reasonix reported zero errors and 115 warnings. The full default Vitest run reported 7,156 passes, 28 failures and 33 skipped. Several failures timed out. Rerunning all eight affected files with --maxWorkers=1 and unchanged timeouts passed 128/128. This leaves parallel reliability open. Logs on this PC are under %TEMP% with prefix grimoire-dec13-plan. Before trusting recovery with a large mod collection, repeat the profile order cases with interrupted staging and verify the original order and active files after restart.

## December 13 disposable-file run (W-GRIM, A11)

Everything below used real files in temp folders and a counting stub for the Steam URL handler. No Deadlock or Steam start, and no real install, gameinfo.gi, settings or profile was touched. The test is `electron/main/services/launchDisposable.test.ts`. Logs are under `.local/coord-1214/` on this PC: red run `run2.log`, gate runs `gate-*.log`, full suite `full-test.log` and `full-eslint.log`. Stand-ins that are not the subject: the install-time safety scan (`assertActiveModsSafety`, `assertVpkSafety`), the vpkmerge vdata check (returns no findings, so no vdata finding came from real files), Steam launch options and Steam's config, crash-dump scanning (except the one case that injects a recorded crash), and the tasklist query (game never running).

**Prior failure, reproduced with real VPK files.** Acknowledge a flagged HUD layout, then replace the mod file with a different layout at the same slot, size and mtime, same game build: zero findings and the gate resolved. One extra byte restored the warning. A same-size swap between the review dialog and the acknowledgement was also covered by the old acknowledgement. A rejected build lookup returned no finding and let the gate pass. This is G1 and G2 above on the real scanner path.

**Fixed in 88c8dada and the follow-up commit.**
- The acknowledgement key binds the build, mod id, size, the flagged paths, the path, CRC and size of every Panorama and game-data entry the mod ships (read from the VPK directory itself), and the load order among enabled mods that ship any of the same paths. A same-size swap, a new flagged entry, or a swap of two mods that share a file asks again. Adding unrelated art ahead of the mod, or moving it, does not. An unchanged file keeps its acknowledgement. Old stored keys ask once.
- A failed build lookup with at least one enabled mod returns an `unverified` finding. The main-process gate rejects it. The dialog shows it with Cancel and isolation only; the store test shows an unverified-only review opens the dialog and does not resolve to launch. The pak01 path is the same on every platform, so this fires only when the game's own base pack cannot be read.

**Fake launcher start counts.**
- Patch risk (reviewable): clean set 1, flagged set 0 over two attempts, 1 after disabling the flagged mod. Same-size swap after review 0. Unchanged acknowledged file 1, size change 0.
- Recorded crash suspect (confirmed block): 0 over two attempts, 1 after disabling the suspect.
- Failed build lookup: 0.
- Missing add-on path, ordinary Launch Modded: 1 (current behavior, see below).
- One-launch trial with a flagged mod enabled: 1 (the gate is skipped by design). Vanilla launch: 1, then stash restore and startup recovery return every file to its original bytes and place.
- Cancel in the review dialog never reaches main, so 0 by construction. The renderer half is covered by the store test.

**Fix Configuration on a disposable gameinfo.gi.** A byte copy of the live gameinfo.gi (stock: no add-on, Mod or Write paths) and the committed stock fixture both repair to the order grimoire, addons, addons1, addons2, addons10, language mounts, citadel, core. The test runs the handler's two steps, `fixGameinfo` then `healLockerVpks`, with a Locker-managed VPK waiting in addons: it moves to the grimoire folder, other mod files are untouched, a second pass is byte identical, the one-time backup equals the original and restores it. The seeded profile file and active profile id are unchanged after the repair, after vanilla launch plus restore, and after a trial plus recovery. Only declared mount order is proven. Whether the engine loads those folders in that order is not tested.

**Who writes gameinfo.gi (traced).** The Settings button (`fix-gameinfo`); `ensureGrimoireConfigured`, called from Locker applies for hero cards, colors and sounds (a repair with no preview, on a deliberate user action); the overflow-folder paths in mods.ts (journaled, so recovery can undo them); and performanceConfig. Launch, a plain mod toggle (asserted by bytes) and startup healing do not write it. performanceConfig was not traced further.

**Observed, not changed (policy or out of scope).**
- Ordinary Launch Modded does not consult the game configuration. With the add-on path missing it starts the game with no mod folder mounted. Stopping that route and offering Fix Configuration is proposed policy and needs Weibao's decision.
- The scanner judges each mod on its own files. For A (layout) and B (script), A alone, B alone and A+B flag the same mods. It does not know B supplies what A pairs with.
- An innocent override (art the update changed, a layout it did not change) is not flagged. An unreadable mod directory is not flagged by this check; the install-time safety scan is the backstop.
- No build baseline is written while no mod is enabled, so a mod enabled after an update meets a silent first build.
- The 3 s crash refresh and 15 s data-check waits swallow timeouts and errors, and a missing patch index is cached for the session. Not fixed.
- Trials and isolation skip the gate by design. Whether a trial of a confirmed unusable setup should stop is a policy question.

**Awaiting Weibao's yes.** The unverified dialog has no Launch anyway or Disable action. That adopts the proposed rule "never silently convert unknown to clear, offer retry, cancel or a clean route". The defect fix is the stop; the missing override is the policy part, as is the new English copy (`launchPreflight.unverifiedTitle`, `unverifiedExplanation`, and the reworded `verifyNote`).

**Still unproven.** The installed 1.35.1 executable and the packaged GUI path (Settings, Game Configuration, Fix Configuration, the review dialog, the unverified dialog and its hidden buttons). Engine mount order and a real Deadlock start. Real vdata findings. Parallel full-suite reliability: the default parallel `pnpm test` passed this time (606 files, 7,202 passes, 34 skipped, 0 failures), and the eight earlier failing files pass single-worker, so one green parallel run does not settle the earlier timeouts. ESLint on electron and src reported 0 errors and 115 warnings.

**Next check.** Package a candidate from this source, install it per current authority, and drive Fix Configuration, the review dialog and the unverified dialog against a disposable game folder and profile on the PC.

## December 13 dependency review and isolation run (W-GRIM, D5)

Change records, in the order the work happened. Everything used disposable files, a decoder stand-in and the counting launcher. Real packages were read as data only, never modified.

### 1. Missing Panorama dependencies, classified

- **User goal.** Know before launch that a mod's menu files load something that does not exist, and say so plainly with a way back.
- **What prior work got wrong.** The scanner only compared which Panorama files the update changed. It never followed what a mod's layouts load, so a layout including a style that no mod or game build supplies passed as clear. It also had no notion of confidence: everything flagged was one tier.
- **Reference examined.** Read-only on this PC: the live pak01 directory (159,099 entries, 914 Panorama code entries) and the 94 mod packages in the live addons folder, plus `vpkmerge panorama dump` output written to `.local/coord-1214/dumps/`. Findings: compiled Panorama keeps its includes in a compressed block, so a raw string scan of stock found nothing; `vpkmerge panorama dump` rebuilds readable layout source with `<include src="s2r://...">` lines. On the current build all 1,102 stock layout and script includes resolve inside the base pack, but one stock style `@import` (citadel_base_styles to split_label) points at a file the base pack no longer ships. So a missing include is strong evidence and a missing `@import` is weak, and the QOL Lock layout pack (pak11, 262 Panorama entries, 87 of them replacing base files, 175 new) carries that same dangling import. pak37 ships uncompiled `.css`, `.js` and `.xml` files beside its compiled ones; the engine reads only compiled files, so those are inert.
- **Alternative considered.** Scanning compiled bytes for path strings (fails on stock, only works on uncompressed mod builds), and trusting a missing `@import` as a block (rejected by the stock calibration above).
- **Observable improvement.** `panoramaDependencies.ts` decodes via vpkmerge and lists loads. `launchPreflight.ts` classifies:
  - confirmed: an include or script load, in a file that replaces a base file, that neither the build nor any enabled mod (Locker artifacts included) supplies, and no other mod ships the same path. The gate stops ordinary launch with no acknowledgement route, names the file and any disabled mod that supplies it, and offers Disable (reversible: re-enabling returns the same bytes).
  - probable: a missing style import, a file the base game never loads, or a path another mod also ships (winner unknown). Reviewable, acknowledgement bound to content.
  - incomplete: a mod's Panorama files could not be decoded. Blocks until the mod is disabled; never read as clear.
  A needs B tests: A alone blocked, B alone clear, A+B clear in either order. A game update that removes a style a mod includes is confirmed. No decode runs when no enabled mod ships Panorama code. One-launch trials keep skipping the probable-risk review but now stop before process creation on a confirmed missing file in the staged set and restore the original files (0 starts).
- **Still unsatisfactory.** Confirmed means the evidence is as strong as the base game's own record, not that a crash was observed; a missing layout may only break a screen. Only `src` includes and `@import` are followed, not script `$.CreatePanel` loads, image references, vdata or sound paths. Load order is not used to pick a winner, so shared paths stay probable. The vpkmerge dump has not been tried against a packaged install or a failing binary on a real run. Stock layouts are not decoded on the pre-update build, so a file the update removed that a mod used is caught only when the mod still includes it.

### 2. Isolation of a bad combination

- **User goal.** Find which mods break only together, without losing the setup.
- **What prior work got wrong.** Nothing had shown the bisect handles a pair that fails only together, or that each trial stays behind the gate.
- **Reference examined.** `modIsolation.ts`, `profileRecovery.ts` and `isolationTrials.ts` in this checkout, driven end to end with the fake launcher and a fake game that crashes only when two named mods are enabled.
- **Alternative considered.** A new bisect; not needed, the delta strategy works.
- **Observable improvement.** Four mods, one crashing pair: baseline plus 15 staged trials (16 launches, each through the same gate) isolate both members and ignore the two innocent mods, then restore the original files byte for byte. A 12-trial cap was too small, so trial count is the cost to report to users.
- **Still unsatisfactory.** Feedback is manual, so the fake game answers for the player. No real crash was induced. 16 launches is a lot of restarts for four mods; a dependency or overlap hint could cut it.

### State at handoff

Commits so far: 88c8dada, c2a31514, plus the dependency slice commit. Not pushed. Gates: `.local/coord-1214/gate.ps1` (typecheck, eslint on changed files, ui:check, encoding, i18n, 10 focused files, 8 previously failing files single worker), logs `gate-195142-*.log`. The full parallel `pnpm test` was last run before this slice (7,202 pass) and is not rerun. Awaiting Weibao: no acknowledgement for confirmed or unreadable findings, the new English strings, and blocking on unreadable mods.

## December 13 real-set run and detection fixes (W-GRIM2)

Read-only runs against the live install on the PC (build 6913, Steam 27334807, 83 enabled addon VPKs) with a temp copy of the real Grimoire userData and the bundled vpkmerge 0.30.1, plus disposable tests. Logs and outputs under `.local/coord-1214/` on the PC (`probe-out/`, `live-checks/`).

### 1. The base game includes core

- **User goal.** A confirmed block must mean the file is really missing, or users learn to ignore it.
- **What prior work got wrong.** The base set was citadel's `pak01_dir.vpk` only. The game also mounts `Game core`, and `core/pak01_dir.vpk` ships 62 Panorama files, including `panorama_base`, `popups_shared`, `tooltip_base` and `split_label`. The earlier calibration read stock's `@import` of `split_label` as dangling and treated missing imports as weak for that reason; the file was in core all along. A mod layout that `<include>`s a core style would have been a confirmed block.
- **Reference examined.** Directory listings of `game/core/pak01_dir.vpk` (2,423 entries) and `game/citadel/pak01_dir.vpk` on the live install; the real QOL Lock pack's probable finding on `split_label`.
- **Alternative considered.** Keeping a list of known-dangling stock imports. Rejected: it hides the cause and goes stale with the next update.
- **Observable improvement.** Base set = citadel pak01 + core pak01, plus loose files under `citadel/` and `core/`. The live QOL Lock finding on `split_label` is gone. Test: core and loose files count as provided.
- **Still unsatisfactory.** Other packs a future build adds to the stock search paths are not discovered from gameinfo.gi; the two packs are named in code.

### 2. Load order picks the copy that loads

- **User goal.** Know which of two mods shipping the same file actually matters.
- **What prior work got wrong.** Any path shipped by two enabled mods stayed "probable", for both mods, whatever the order. A broken copy that loses never loads, and a broken copy that wins is as bad as an unshared one.
- **Reference examined.** The live set has 19 contested review-relevant paths. Example: `vampirebat.vmdl_c` ships in pak08 (current), pak10, pak27, pak43 (stale attachments); pak08 wins. Haze ships in pak05 (current) and pak30 (stale). Grimoire's own rule is in `src/lib/assetClaims.ts` ("lowest enabled priority wins"), and `scanModsReadOnly` returns enabled mods in search order (priority root, addons, overflow folders, then pakNN).
- **Alternative considered.** A third copy of the ordering rule in the preflight. Rejected in favor of `buildAssetClaimsIndex` with scan position as priority.
- **Observable improvement.** Dependency, Panorama-change, vdata and model findings consider only files the mod wins. A winning layout that replaces a base file and includes a missing file is confirmed and names the mods it outranks (`outranks`). Tests: winner confirmed with `outranks`, reversed order reports nothing. On the live set, 4 of 8 stale-model mods drop out as masked.
- **Still unsatisfactory.** The order is Grimoire's model of the engine. Engine mount order has not been observed in game on this build.

### 3. A broken reader is one unknown, never a pass

- **User goal.** If Grimoire's own tool breaks, say so once; never blame every mod, and never pass silently.
- **What prior work got wrong.** A missing or broken vpkmerge made every Panorama mod "unreadable" (blaming the mods). For game data, each mod was marked checked before the spawn ran, so a failed spawn or a result that arrived after the 15 s wait read as "no stale data" for that file version.
- **Reference examined.** `modMerger.ts` binary resolution (env override, settings override, bundled path), `vdataCheck.ts` snapshot flow.
- **Alternative considered.** Retrying failed checks on every background scan. Rejected: the existing test keeps a broken tool from respawning on each library scan. Only the launch review retries.
- **Observable improvement.** A `--version` probe separates the tool from the mods: `reader-unavailable` with the tool's error, one finding. vdata results carry a state (pending, done, failed); a mod that ships vdata or models without a finished check is `data-check-incomplete`, named, and can be disabled. Tests: broken reader gives one finding and zero starts, recovery after the reader works; a silent data check blocks, then the retry clears and launches once.
- **Still unsatisfactory.** Both unknowns block the modded route with no launch-anyway, which is the pending policy decision.

### 4. References: what was added and what was not

- Added: tooltip layouts (`file://{resources}/layout/...xml`) and particle panels (`particleName`), both probable. Stock resolves all of them (2 and 21).
- Fixed: a path can no longer span quotes, `+` or whitespace. The live QOL Lock candidate produced `panorama/scripts/features/' + featureid + '/manifest.vjs_c` from a JavaScript string concatenation.
- Not added: images. Stock references 1,250 of 3,134 images that neither base pack ships, so a missing image says nothing. Script panel creation: every `$.CreatePanel` in the real mods passes an engine panel type, and none calls `BLoadLayout`, so there is no file to follow. Sound: `PlaySoundEffect` takes event names; following them needs `vpkmerge soundevents` decoding and was not done.
- Stale hero models (camera and aim attachments) now appear as a probable, reviewable reason (`modelPaths`) when the stale copy wins.

### Real-set result after the fixes

The live set with the private December QOL Lock candidate: no crash suspects, no confirmed breaks, no unknowns, four probable entries, all stale hero models that win load order (familiar_wip in pak17, yamato in pak25, unicorn in pak41, chrono in pak46). vdata-check found 0 of 83 mods with stale game data. Cold review 3.3 s, warm 0.14 s.

**Awaiting Weibao.** New English copy: `readerUnavailableExplanation`, `dataIncompleteExplanation`, `brokenOutranks`, `modelReason`. Blocking on `reader-unavailable` and `data-check-incomplete` follows the existing unknown rule, which is itself undecided.

## December 14, 2026 · Weibao's launch safety goal

Catch the startup error before launch across mods, combinations, and load orders. The December 14 crash is a regression case, not a list of filenames to ban. For each candidate, use the effective providers in the current build, report the failing dependency and mod, and verify zero process starts on a confirmed error. An unreadable build, missing reader or failed decode remains explicitly unverified. Recheck after changing order or disabling an override. A static pass cannot guarantee runtime safety.

Codex checked the single-pack blind spot in a disposable game. The new three-provider test failed on 6fa2fe4e, then passed after joining winning references. It covers a layout, root style and nested style split across packs, a safe earlier override containing a commented import and recurrence after disabling it. The installed build still lacks this change. Next compare shipped and loose styles absent from mod dumps, missing or partial decode, conflicting providers after staging, and every launcher path with fake process starts. Preserve known valid direct reuses and test ambiguous order separately. Do not launch the live game for a negative control.

## December 14, 2026 · Crash classes from the engine's own error list

Goal (Weibao): catch every crash a file check can see, before any crash, instead of learning each one from a recorded crash.

Method: the Panorama errors are compiled into the game, so the printable strings of `panorama.dll`, `panoramauiclient.dll` and `client.dll` (build 6913) list everything the engine can reject in a layout or style. Each was sorted by whether it depends on the current game and whether it can stop the game, then calibrated on decoded real packs (stock citadel and core, 82 installed addons, the August pak11, r2).

| Engine error | Fatal? | Grimoire |
|---|---|---|
| `Unrecognized panel type: %s` (layout) | yes in hud.xml (Dec 12) | Block since a3d5d968: a type below a layout's top panel that no binary names and no layout defines at its top. Stock HUD 0, 81 addons 0, August pak11 flags `CitadelChatWheel` line 271 (the engine's line). |
| `Unable to load layout file`, `Failed to add include`, `Unable to @import style file` | yes in the HUD chain (Dec 14) | Missing include or script in a replaced file: block. Now any failed include or import in the HUD's style chain (followed through the winning copy of each file, base files read entry by entry) blocks too. Stock chain resolves fully. |
| `... already been included ... from a different @import` | yes (Dec 14) | Block since 5ae968da (include-first order). |
| `A style file cannot import itself` | in the HUD chain | Block in the chain, otherwise reviewable. |
| `Invalid property name`, `Unknown panel type in style selector` | no | Not checked. Stock ships the misspelled property `visibliltiy` and selectors naming types no binary has, and loads; pak37 uses `pointer-events` and loads. |
| `Addons cannot add layouts`, `Addons cannot add ui scripts` | no for citadel/addons | Not checked. The August pak11 adds 85 scripts and a layout stock lacks, and ran; these limits apply to untrusted (custom game) addons. |
| XML, `@define`, `@keyframes`, selector syntax, duplicate `<styles>` or root tags | no | Rejected when the mod is compiled; a shipped `_c` file already passed them. |
| Script errors, missing child panels, events | runtime | Not file-checkable. |

Limits: only hud.xml is known to be required; a failure in another layout is reviewable, not a block. Native crashes (models, particles, game data) are outside Panorama; their checks stay reviewable. The recorded-crash block remains the backstop for anything a file cannot show.
