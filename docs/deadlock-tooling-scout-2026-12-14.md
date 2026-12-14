# Deadlock tooling and community scout, 2026-12-14

*Type: CURRENT-STATE snapshot. Sources: Deadlock Modding, QOL LOCK, Grimoire Mod Manager and Deadlock Mod Manager Discord servers, 2026-11-20 to 2026-12-14, read-only; forum channels on all three main servers were not readable. Claims marked "verified" were checked against this repo or the PC on 2026-12-14; the rest is what the messages say.*

Earlier scout (DMM broken-mod flow, S2ModKit package check, profile duplication, VFX overlay): [deadlock-manager-peer-scout-2026-11-24.md](deadlock-manager-peer-scout-2026-11-24.md).

## What happened in the window

- **Dec 10 "Christmas" game update** broke Panorama HUD mods broadly (QOL Lock, top bar mods, "recent purchases", Toasted HUD icons), changed shader names and materials, and broke CSDK13 compiles with an `events.proto` / event schema error. Community diagnosis for startup crashes is still "probably a HUD mod", applied by hand. [Deadlock Modding](https://discord.com/channels/1255127939989766184/1255127939989766187/1580712796398813335) · [CSDK13](https://discord.com/channels/1255127939989766184/1255138061021351977/1580846888330993715)
- **QOL Lock** shipped 4.1.0 hotfix (Nov 26), 4.1.1 (Nov 29: Customize tab, Better Builds and Top Bar Plus merged in, Statlocker back) and a Dec 10 crash hotfix zip, standalone and first in load order. 4.1.2 (caching fix, better 1% lows) is unreleased. Public repo `civo7/QOLLOCK` takes PRs. [4.1.1](https://discord.com/channels/1476630968478466068/1476631176654356652/1576609069127434431) · [Dec 10 hotfix](https://discord.com/channels/1476630968478466068/1476631176654356652/1580697175938179193)
- **Upstream Grimoire v1.36.0** (Dec 13) is the only stable release; vpkmerge pin moved to 0.30.2. Maintainer on school break. [v1.36.0](https://discord.com/channels/1504216474812944534/1504233543096602634/1581906707150544988)
- Users in all three servers call Grimoire more reliable than DMM; no Grimoire-specific crash report found.

## Recommendations, ranked

| ID | Project | Recommendation | Evidence |
|---|---|---|---|
| R1 | Grimoire | **Flag search paths that point at folders that do not exist**, starting with leftover `citadel/deadworks_mods` and `citadel/deadworks_addons` lines, and offer to remove them in Fix Configuration. Users fixed Dec 10 startup errors by deleting exactly those two lines with QOL disabled. | Verified gap: `installationHealth.ts` flags a missing Deadworks path when the folder exists, never a stale path when it does not. [QOL report](https://discord.com/channels/1476630968478466068/1476630973092335710/1581441118275371141) |
| R2 | Grimoire | **Read Steam's install state before a modded launch** (`appmanifest_1422450.acf` `StateFlags`). After a crash Steam marks content corrupt and users fall into a verify, unmodded launch, modded launch loop. Say so before launch and explain the next step, instead of a silent failure. | Verified: Grimoire never reads StateFlags; the Dec 14 crash set it to 132, now 4. [Loop reports](https://discord.com/channels/1476630968478466068/1476630973092335710/1581541007114248214) |
| R3 | Grimoire | **Calibrate the preflight on the real Dec 10 break.** Run the launch review on QOL Lock 4.1.1 (pre-hotfix) and the Dec 10 hotfix against the current build: the first should block, the second pass. This is the best available positive control that the file checks catch a real post-update break. Needs the two public zips (download needs Weibao's yes). | Inference from the timeline above. |
| R4 | QOL fork | **Rebase the private fork.** It tracks main-405 (Oct 16); public is 4.1.1 plus the Dec 10 hotfix, so it predates the update fixes. Fix the known crosshair double import (`ql_feat_crosshair_stats.vcss:1`) in the same pass, then run R3's review on the rebuilt pack before it goes live. | Verified: `qol-lock-private/versions` ends at main-405-16october-2026. |
| R5 | Mod dev | **Pin a working CSDK.** CSDK13 fails on the current build; the reported workaround is an older depot plus a re-extracted CSDK copy, and packing through Source2Viewer rather than the CSDK12 exporter. For HUD debugging, launch with `-dev` and press F6 (Panorama debugger) to find which CSS file controls an element. | [CSDK](https://discord.com/channels/1255127939989766184/1255138061021351977/1582087442578542683) · [packing](https://discord.com/channels/1255127939989766184/1255138061021351977/1575099251865104405) · [debugger](https://discord.com/channels/1255127939989766184/1270469868059361300/1575661965164937297) |

## Smaller items

- **vpkmerge 0.30.2:** the fork bundles 0.30.1 (c34fadf, verified). Read the 0.30.2 notes before the next absorb slice.
- **Upstream #618 (false gameinfo warnings)** is already in the 1.36 later-slices list; the Dec 10 reports make it more useful.
- **"Test in game" label** reads ambiguously to users (it means launch with only this mod); the fork's one-launch trial copy should say what it does.
- **xmas2026progresstoast fatal error** hits even with no mods (Dec 13 and 14 reports); treat it as a game bug, not a mod check. Grimoire's crash attribution should not blame a mod for it.
- **Gameinfo parser:** a community member (laund) offered upstream a CLI with formatter and structural diff (Dec 12). Worth watching for R1.
- **DMM:** stopped packing native hero portraits because hero-card swaps crashed mid-session; fixed a stale profile lock startup crash. No pre-launch crash check seen.
- **Deadlock Mod Builder** (model-swap installer), `gifToVtex.bat`, `deadlockrigs` Blender rigs: released, outside current scope.
