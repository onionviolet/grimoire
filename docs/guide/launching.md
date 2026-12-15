---
title: Launching modded or vanilla
description: Start Deadlock with your mods on, or start a clean session without uninstalling anything.
slug: launching
order: 5
updated: 2026-12-15
---

# Launching modded or vanilla

Use the two buttons at the bottom of the sidebar. **Launch Modded** uses the mod folders listed in gameinfo.gi. In Global-only mode, packages in addons and overflow folders stay dormant. In Installed, filter by **Dormant** to see them. Moving a package to Global leaves the other folders alone. To load all folders, review **Fix Configuration** in Game setup.

**Launch Vanilla** temporarily parks packages from Grimoire's mod folders, including Locker. Game settings, launch options, loose files and custom folders outside those roots can still affect the session.

Both launch through Steam, so Steam needs to be running.

If the buttons say to configure your Deadlock path first, go to [first-time setup](./first-run.md).

## Launch Vanilla

Use Vanilla to compare a problem with and without managed packages.

Here is what actually happens:

1. Grimoire records each package and its original folder, then moves the files out of the game search paths. An occupied parking slot stops the launch.
2. Deadlock launches.
3. Once the game is up, Grimoire moves them back automatically.

Your mods, your load order, and your profiles are untouched. Nothing is uninstalled and nothing is renumbered.

Because the restore happens after the game starts, the running session stays vanilla for its whole lifetime. You do not have to close the game to get your mods back.

## If a vanilla session gets stuck

If Grimoire closed or crashed between stashing and restoring, your mods are still stashed and the sidebar will say a vanilla session is already active.

Click **Launch Modded**. It restores the stashed mods first, then launches. You can also just switch back to modded to restore them without launching.

## Stop Game

**Stop Game** ends the running Deadlock process from inside Grimoire. Useful when the game has stopped responding.

## Mods are enabled, but the game is unmodded

That is almost always `gameinfo.gi` rather than anything about launching. See [fixing mods that do not load](./troubleshooting.md).
