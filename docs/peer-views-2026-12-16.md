# Views and ideas taken from HELLCAT and Tome

> **December 16, 2026.** Follows the [November peer scout](deadlock-manager-peer-scout-2026-11-24.md).
> Based on both GameBanana listings, their screenshots and Tome's public source. Neither app was run.
> No code or art was copied from either.

| Their view | Grimoire |
| --- | --- |
| Tome: dense sortable mod table | Added: Browse > View > Layout, and Installed > Options > Layout |
| HELLCAT: hero row under the 3D model | Added: every hero along the bottom of a Locker hero page, with a hide button |
| Tome: license and permissions on the mod page | Added: Permissions in mod details. Display only, by the maintainer's decision: no block, no warning |
| HELLCAT: loose config mods with backup | Added: see below |
| HELLCAT: graphics card choice | Added: Settings > Preferences. Uses Chromium's GPU switches, so it needs a restart |
| HELLCAT: details docked beside the grid | Already there: Browse > View > Details view > Sidebar |
| HELLCAT: Colors and Parts tabs | Already there: the skin editor |
| HELLCAT: cloth on or off per piece | Not built. The viewer has one Cloth toggle, and it only affects the preview |
| Tome: tick several mods, then Apply | Not built. Browse installs go straight to the download queue |

## Config mods

A download with no VPK that holds `.cfg` files is stored in `userData/config-mods` and stays off.
Turning it on from Config shows every line first.

- `autoexec.cfg` is merged as a marked section at the top, so the user's lines and Grimoire's sections win.
- Other `.cfg` files are copied into `game/citadel/cfg`. A replaced file is kept and put back when the mod is turned off.
- A file edited after the mod was turned on is left alone, and the app says so.
- `gameinfo.gi` and `video.txt` are skipped and named, because the performance presets own them.
- A download holding both a VPK and `.cfg` files installs the VPK only, as before.
