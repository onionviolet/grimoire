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

## Model Forge in the background

This local build adds six commands when Grimoire starts with `GRIMOIRE_MODEL_FORGE_MCP=1` and AI integration enabled. On Windows, quit Grimoire and run `tools/skin-doctor/Start-ModelForge.ps1` from a checkout with the local build. Opening Grimoire again brings the hidden window back. A normal restart without the environment flag removes the extra commands. Refresh the client tool list after changing modes.

**Every client holding the configured MCP key can install or undo managed Model Forge edits during this session.** Only use this mode with trusted clients. Compatibility and audio repairs still require in-app approval. Turn AI integration off to disconnect and invalidate staged jobs. Exported files stay on disk.

| Tool | Purpose |
|---|---|
| `model_forge_workspace` | List GLBs in the Model Forge folder under app data. On Windows this is `%APPDATA%/Grimoire/Model Forge`. |
| `model_forge_inspect` | Supply a hero and optionally an installed skin ID, clip and joint. Save the current patch hash for install or undo. Omit clip for the model. |
| `model_forge_build` | Stage a rig, selected skin, fitted GLB, replacement model or pose. A model can use a workspace GLB or the installed source skin. |
| `model_forge_job` | Poll the returned ID for the filename, hash, readback and job state. One build runs at a time. |
| `model_forge_install` | Install the exact staged VPK with its ID, SHA-256 and expected active hash or null. The job expires after 30 minutes. Close Deadlock first. |
| `model_forge_undo` | Use the current installed hash as expected to undo a managed change. |

Model builds automatically re-export the packed model and use Blender to compare 17 samples per clip with stock. Open the PNG named by `report.review.image` in the workspace. Each row shows the highest scoring sample in Blender frames. White is stock, teal is the replacement and orange is the weapon. `independent` reports ValveResourceFormat counts or unavailable. If `failedAt` is present the visual check is incomplete.

Each row lists peak differences across the clip. Review flags cover extra palm distance to the gun (3 cm), additional weapon triangles intersecting the torso or head (1 percentage point), vertical foot offset (5 cm), additional horizontal drift between low foot samples (3 cm), body span change (40%) and additional severely stretched edges (0.1 percentage points). An edge must triple in length and grow by over 5 cm. Missing metrics lack comparable samples. These are review hints. Clothing shape, in-game animation blending, floor contact and materials still need a visual check.

### Auto Fit, Skin Mixer and Batch Doctor

Use `model_forge_build` and poll `model_forge_job` for each workflow. Get IDs from `list_installed_mods`. These commands run in the background. Installing remains a separate step.

- **Auto Fit** uses `kind: "model"`, `autoFit: true` and `part: "both"` or `"body"`. Supply a skin ID in `modId` or a workspace GLB in `file`. Use `nativeMaterials: true` to keep the winning source skin's materials. The fitter compares the original fit with up to 3 and 12 passes over strained edges. It stops early on a clean result. Each pass samples nine poses per clip. Readback also checks the midpoints. In `report.autoFit.trials`, worst is the largest severe edge count in a sample and total sums the per-clip peaks. Only the selected VPK is staged.
- **Skin Mixer** uses `kind: "model"`, `part: "both"`, the body source in `modId` and a second skin of the same hero in `weaponModId`. Leave native materials off. The generated atlas combines materials for each part. You can use `kind: "fit"` for a GLB preview instead.
- **Batch Doctor** uses `kind: "batch"`, one hero and an array of up to eight unique `modIds`. Use `part: "body"` for skins without guns. This compares standard replacement builds from the selected sources, independent of the currently installed overlay. The job returns `batch` sorted by warning count with individual errors last. It saves comparison sheets and stages no installable VPK.

For a first check, ask the client to stage a pose with this input and show the verified angles. This creates a local file without changing the game.

```json
{"hero":"Holliday","kind":"pose","clip":"movement_cornerLean","corrections":[{"joint":"head","degrees":10},{"joint":"hand_R","degrees":4}]}
```

An install replaces the full clip across skins. Include all desired corrections in one build. Animated additive tracks with unknown masks cannot be combined safely. The whole build fails if a joint cannot be verified. Model builds using `nativeMaterials` depend on the selected winning skin and install as Global overrides. Leave the source enabled. Blender runs locally for fitting. The client cannot supply executable paths or Blender scripts.

## Review a repair

Try asking “Check this mod for missing localization or animation bindings and prepare a fix for me to review.” Grimoire runs its compatibility tool against your installed game. It can also restore supported game data and missing footstep or movement sound bindings. Unsupported changes stay untouched.

For audio, try “Find the menu sounds in this mod and prepare a 6 dB cut for the select sound.” Your client can choose an existing sound and a gain from -24 to +6 dB. In Grimoire, compare the installed and proposed audio. The review identifies any higher-priority mod. It does not change the load order. For a custom edit, choose **Installed > ⋯ > Play local audio**, export an MP3, edit it, open the edited file and choose **Preview MP3 replacement**.

Close Deadlock. Review the changed paths and choose **Back up and apply** or **Discard**. Only the app can accept a proposal. Each review is for one self-contained VPK and expires after ten minutes. Switching installations or changing the mod, load order or game files can invalidate it. Use **Show original backup** on the success message to find the original archive in `mod-repair-backups` under Grimoire’s data folder. You can reimport that copy.

## Privacy

The AI client may send tool results to its model provider depending on its own settings. Mod names and diagnostics can contain text from other sources, and crash attribution can be inconclusive.

Turn the feature off to close the connection and discard pending AI proposals. The same setup works if you turn it back on. Keep copied configs out of shared projects, bug reports and screenshots.

[Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
