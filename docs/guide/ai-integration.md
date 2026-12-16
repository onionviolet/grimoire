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
3. Reload your client or start a new session. Keep Grimoire running. Try asking “Why aren't my enabled mods loading?” or “Look at the latest Deadlock crash and tell me whether it mentions any installed mods.”

| Tool | What it can inspect |
|---|---|
| `get_grimoire_status` | App version, game configuration, search path status and pending metadata recovery |
| `list_installed_mods` | Searchable local inventory with activation, mount order and recorded compatibility checks |
| `list_mod_conflicts` | Load-slot and file overlaps, with your existing conflict ignores applied |
| `list_recent_crashes` | Deadlock crash summaries and Grimoire's available mod attribution |
| `get_recent_app_errors` | First lines of recent warnings and errors from Grimoire's main log, with common private fields redacted |

The integration is read-only. It reads your live library and diagnostic summaries on request. The AI client may send tool results to its model provider depending on its own settings. Mod names and diagnostics can contain text from other sources, and crash attribution can be inconclusive.

Turn the feature off to close the connection immediately. The same setup works if you turn it back on. Keep copied configs out of shared projects, bug reports and screenshots.

[Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
