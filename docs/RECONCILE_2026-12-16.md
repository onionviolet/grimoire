# Grimoire v1.36.1 release intake

Base 688a55d4, upstream MIT e3d60e9a (v1.36.0 at 13194dbd). Compare git cherry and git merge-tree. Local fork policy permits selective adoption. A direct merge produced 38 conflicting paths.

| Input | Scope | Decision |
| --- | --- | --- |
| 5f445e7d, 8750591b | Stylesheet selector diagnostic and dependency pins | Adapt with the fork test timeout and frozen lockfile |
| f80c1ef8, 3e4a9499, 9e27b819, 1e81fd99 | Single-file variants, removed-source badge, Linux extraction and Global reorder | Keep fork equivalents |
| 79cfbd8e, 3649b863 | Configuration and presets | Retain tested Global-only configuration and fork presets. Defer alternate warning and ordering rules |
| d1ca843c, 53b20b48, 2e833115 | Locker layout, profile sorting, Spanish | Defer feature and translation changes to a separate integration |
| d9348189, 2d822a59, 9ffe222b | Discover, Discord and social types | Defer the linked account and service migration |
| 78e0c4f0, 9a32947c, 316703b4, a31896fb, f83e9d03, 13194dbd, a6bec1ae, e3d60e9a | Packaging, cleanup, release and nightly channels | Keep fork publishing, updater, engine pin and changelog. Use the latest upstream stable version for numbering |

The shipping base includes the Windows launch and recovery work through
688a55d4. The Windows installation record for v1.35.2 is historical evidence.
Only the tagged workflow can attest the new packages. The menu-exit crash
remains open. No other Deadlock mod is distributed by this release.
