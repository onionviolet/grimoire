---
title: AI integration (MCP)
description: Connect a local AI client to inspect your mods and troubleshoot Grimoire.
slug: ai-integration
order: 25
---

# AI integration (MCP)

Turn on **Settings > Experimental Features > AI integration (MCP)**. Grimoire opens a token-protected Streamable HTTP connection on this computer while the app is running. It calls no AI service itself.

1. In Grimoire, choose **Copy Codex config** or **Copy MCP JSON**. The copied config contains the access key. Treat it like a password.
2. For Codex, paste the TOML into your user-level `~/.codex/config.toml`. For a client that accepts an `mcpServers` JSON object, add the `grimoire` entry to its user-level MCP settings. The connection requires a client that supports local Streamable HTTP with custom headers.
3. Reload your client or start a new session. Keep Grimoire running. Try asking “Is my setup ready to play?”, “Why aren't my enabled mods loading?” or “Look at the latest Deadlock crash and tell me whether it mentions any installed mods.”

If the client stops connecting after a restart, copy the config again. Windows sometimes reserves the saved port for itself, and Grimoire then moves to a new one. The access key stays the same.

| Tool | What it can inspect |
|---|---|
| `get_grimoire_status` | App version, game configuration, search path status and pending metadata recovery |
| `check_launch_readiness` | The launch review for your enabled mods: whether a modded launch is blocked, needs your review or has no known problem, and which files caused it. It never launches the game or accepts a warning for you |
| `list_installed_mods` | Searchable local inventory with activation, mount order and recorded compatibility checks |
| `list_mod_conflicts` | Load-slot and file overlaps, with your existing conflict ignores applied |
| `list_recent_crashes` | Deadlock crash summaries and Grimoire's available mod attribution |
| `get_recent_app_errors` | First lines of recent warnings and errors from Grimoire's main log, with common private fields redacted |
| `inspect_mod_files` | Archive entries, sizes and the mod expected to win each path |
| `prepare_mod_repair` | Build a temporary compatibility or sound repair and request your review |
| `get_repair_status` | Check whether you applied, declined or let a proposal expire |

## Review a repair

Try asking “Check this mod for missing localization or animation bindings and prepare a fix for me to review.” Grimoire runs its compatibility tool against your installed game. It can also restore supported game data and missing footstep or movement sound bindings. Unsupported changes stay untouched.

For audio, try “Find the menu sounds in this mod and prepare a 6 dB cut for the select sound.” Your client can choose an existing sound and a gain from -24 to +6 dB. In Grimoire, compare the installed and proposed audio. The review identifies any higher-priority mod. It does not change the load order. For a custom edit, choose **Installed > ⋯ > Play local audio**, export an MP3, edit it, open the edited file and choose **Preview MP3 replacement**.

Close Deadlock. Review the changed paths and choose **Back up and apply** or **Discard**. Only the app can accept a proposal. Each review is for one self-contained VPK and expires after ten minutes. Switching installations or changing the mod, load order or game files can invalidate it. Use **Show original backup** on the success message to find the original archive in `mod-repair-backups` under Grimoire’s data folder. You can reimport that copy.

## Privacy

The AI client may send tool results to its model provider depending on its own settings. Mod names and diagnostics can contain text from other sources, and crash attribution can be inconclusive.

Turn the feature off to close the connection and discard pending AI proposals. The same setup works if you turn it back on. Keep copied configs out of shared projects, bug reports and screenshots.

[Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
