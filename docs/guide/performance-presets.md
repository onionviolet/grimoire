---
title: Performance presets
description: Apply a community fps config to Deadlock without breaking your mods, and remove it cleanly when you want.
slug: performance-presets
order: 21
updated: 2026-12-24
---

# Performance presets

Open **Settings > Performance**. Start with **Balanced** if you want to compare frame rates against your usual settings. Test the same part of the map each time, including a busy fight if you can.

**Check your display settings before choosing an OptiLock preset.** These presets can change resolution, display mode and other video settings. If you use a custom resolution, note it down first.

## Apply a preset

1. Close Deadlock. With Performance off, select a preset and review **Advanced**.
2. Check **Gameplay settings from the author**. Visibility and camera settings start enabled. Turn off any changes you want to avoid, such as field of view or outlines. Developer and testing tools start disabled.
3. Turn Performance on and restart Deadlock.

With Performance on, selecting another preset or version applies it immediately. Changing the Shadows option also applies the selected video settings. The preset switch offers **Undo**.

## Choose a preset

| Tier | Preset | What to check |
|---|---|---|
| Light | Eskay's Config | Distant objects and draw distance |
| Balanced | Sqooky's Default | Frame rate and visual clarity in your usual fights |
| Preview | Sqooky's Testing | Experimental changes and detail at a distance |
| Competitive | OptiLock FPS | Display settings and visibility in fights |
| Aggressive | boot's Max FPS | Reduced model detail |
| Maximum | OptiLock Max FPS | Display settings and reduced effects |
| Potato | kaizuchanerus Minimum Spec | Distant objects on low-end hardware |
| Ultra Potato | OptiLock Ultra Potato | Display settings and the choice of shadows on supported versions |

## Troubleshoot one change at a time

- **Distant objects look wrong.** Under Advanced, try **Keep distant objects detailed** if available. This lets the game choose the detail level and may cost frames. Check the same objects from the same distance.
- **Damage cues are missing.** Check **Offscreen damage indicators** separately. That setting controls damage outside your view. It does not control how distant objects look.
- **The map is too dark.** If your preset offers **Shadows**, try turning it on. Otherwise try Medium or Low shadows in the game.
- **The game starts at the wrong resolution.** Check the in-game display settings after switching presets. **Put them back** reapplies the preset's video values and can overwrite in-game edits.
- **A patch broke the setup.** Turn Performance off and retry with the same mods. If the problem persists, use **Find a broken mod** in Recovery. Launch shuffle pauses during that test and resumes after you restore the original setup.

## Versions and recovery

Grimoire changes settings in `gameinfo.gi` and leaves the mod search paths intact. It saves a backup before the first apply. Some presets also change `video.txt`.

Under **Advanced**, choose a bundled version or enable **Always use the newest version** to check the author's GitHub repository. Grimoire holds back unreviewed settings. If a game update wipes the preset, **Reapply Config** restores it with saved overrides.

**Edit the file by hand** opens `gameinfo.gi` in your chosen editor. Reapplying saves supported manual changes as overrides. **Reset Overrides** clears those changes for the applied preset.

Turn Performance off to remove the preset. Grimoire restores marked entries and rolls back video settings it still recognizes as its own. An automatic resolution that the game replaced with a number can still count as a preset value. Check your display settings afterward.

If `gameinfo.gi` is empty or corrupt, use **Restore backup** when available. Otherwise verify the game files in Steam.
