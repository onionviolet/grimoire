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
| R1 | Grimoire | **Done (fix/stale-paths-steam-state).** **Flag search paths that point at folders that do not exist**, starting with leftover `citadel/deadworks_mods` and `citadel/deadworks_addons` lines, and offer to remove them in Fix Configuration. Users fixed Dec 10 startup errors by deleting exactly those two lines with QOL disabled. | Verified gap: `installationHealth.ts` flags a missing Deadworks path when the folder exists, never a stale path when it does not. [QOL report](https://discord.com/channels/1476630968478466068/1476630973092335710/1581441118275371141) |
| R2 | Grimoire | **Done (same change).** **Read Steam's install state before a modded launch** (`appmanifest_1422450.acf` `StateFlags`). After a crash Steam marks content corrupt and users fall into a verify, unmodded launch, modded launch loop. Say so before launch and explain the next step, instead of a silent failure. | Verified: Grimoire never reads StateFlags; the Dec 14 crash set it to 132, now 4. [Loop reports](https://discord.com/channels/1476630968478466068/1476630973092335710/1581541007114248214) |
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

## DMM absorb: dispositions (2026-12-14)

Source: [deadlock-mod-manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager), GPL-3.0. Grimoire is MIT, so ideas may be reimplemented; no code is copied.

| DMM feature | Disposition | Reason |
|---|---|---|
| Mod requirements from GameBanana `_aRequirements` (v2.3.0) | Already in Grimoire | `gamebanana.ts` requirements, requirements panel and requirement load order. |
| Conflicts tab (v2.0.0) | Already in Grimoire | The Overlap page. |
| Block mod changes while Deadlock runs | Already in Grimoire | `assertCanMoveLoadedGameMod`. |
| gameinfo.gi drift re-apply (v2.0.0) | Partly in Grimoire | Fix Configuration and install health; upstream #618 (later slice) removes false warnings. |
| HUD check against current layouts (2.4.0 nightly, advisory) | Grimoire is ahead | Grimoire blocks confirmed Panorama breaks from files; DMM reads console lines after the fact. |
| Per-mod health after patches with overlay-VPK repairs | Park | Large; same mechanism as the logged VFX overlay idea (peer scout F1). Grimoire reports these as reviewable patch risks today. |
| "Find a broken mod" result "these break together" and launch-count estimate | Park, small | Grimoire's isolation already retains an interacting group; copy the wording and estimate when that UI is next touched. |
| Profile sharing by reference ID, cloud backup | Park | Needs an account backend Grimoire does not run. |
| Squads, Wardrobe hero-card swaps, plugins, mod sources | Skip | Social or platform features outside the fork's direction. |

## Mod interoperability: options (proposal, not decided)

No Deadlock standard for how mods fit together exists today. DMM's `.dmodpkg` / `mod.config.json` packaging RFC (variants, layered priority, game version) was withdrawn on 2026-12-06 before it shipped; that is probably the "standard" remembered from GameBanana days. What does exist: GameBanana `_aRequirements` (free text, author-filled), `_aModManagerIntegrations` (1-click install routes only), the Grimoire and DMM `mod-interchange.json` (a library export, not compatibility), and QOL Lock's prose rule "QOL first, announcers above it".

| Option | What it is | For | Against |
|---|---|---|---|
| O1 GameBanana metadata, read harder | Use `_aRequirements` plus version and changelog fields already fetched; add load-order hints parsed from known conventions (QOL first). | No author work; Grimoire already reads it. | Free text; no order or conflict field. |
| O2 Sidecar manifest | A small JSON beside the VPK (or the interchange `extensions` slot) declaring requires, conflicts, loadAfter, gameBuild, provides. | Precise; works for local mods. | Needs authors and both managers to adopt; RFC 000 stalled on exactly this. |
| O3 HUD hook points | A shared HUD loader owns hud.xml and each HUD mod adds one include, instead of every HUD mod replacing hud.vxml_c (two HUD mods conflict by construction today). Upstream vpkmerge has a related `grimhud` design. | Removes the main HUD conflict class, which is the main crash class. | Needs an authoring tool and mod authors' buy-in; long tail. |
| O4 (unusual) Manager-side HUD composition | Grimoire composes one hud.xml at install time from the live stock layout plus each HUD mod's own additions, then runs the launch review on the result. No author changes. | Works with existing mods; the preflight already reads every piece it needs. | Hard: needs a reliable diff of each mod against the stock it was built from; a wrong merge is a startup crash, so it must stay behind the same block rules. |

Recommendation (agent, 2026-12-14): O1 now (cheap, extends what exists), prototype O4 against QOL Lock plus one other HUD mod before investing in O2 or O3. Direction is Weibao's call.
