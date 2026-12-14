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
