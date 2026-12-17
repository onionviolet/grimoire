# Browse search and removed mods

Search runs on the local catalog (`searchService.ts`, `searchQuery.ts`).

1. Words match the start of a word in the title, category or author. Title words count most, and likes settle close calls.
2. A hero's name or alias also finds mods filed under that hero, using the cached category trees.
3. If nothing matches, parts of words are tried, then a close spelling or two words typed as one. The page says which spelling was used.

Operators: `"phrase"`, `-word`, `by:`, `hero:`, `type:` (skin, sound, wip), `is:` (removed, nsfw, sfw), `likes:>100`, `after:`, `before:` and `added:` with `2026`, `2026-10` or `2026-10-05`. `type:` overrides the open tab. An operator that makes no sense stays an ordinary word.

## Removed mods

The catalog never deletes rows, and a full sync re-stamps every mod GameBanana still lists. A row more than an hour older than its section's last full sync is therefore missing from GameBanana's list. That alone is not proof: on 2026-12-17, 445 rows were unlisted and 268 of them were really trashed, withheld or private. The rest were public mods the sync missed.

**Filters > Only removed from GameBanana** shows confirmed ones. **Check with GameBanana** asks about each unlisted mod through the rate limiter, only on that click. The request is the one the Installed update check already makes, with mod ids from the public catalog. Answers are kept in `removed_mods`, a public answer is asked again after seven days, and a mark is dropped if a later sync lists the mod again. Wiping the catalog keeps confirmed rows, because they cannot be downloaded again.

## SQLite tests

After `electron-rebuild`, plain Node cannot load `better-sqlite3` and these suites skip. Run them in Electron's Node:

```bash
ELECTRON_RUN_AS_NODE=1 CI=1 "$(node -p "require('electron')")" node_modules/vitest/vitest.mjs run electron/main/services/search
```
