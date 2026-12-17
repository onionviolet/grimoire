import { BrowserWindow } from 'electron';
import { fetchModFileList } from './gamebanana';
import { initDatabase } from './modDatabase';
import type { RemovedCheckProgress, RemovedModsSummary } from '../../../src/types/electron';

/**
 * Every full sync re-stamps the mods GameBanana still lists, so a row the last
 * one skipped has probably been trashed, withheld or made private. Not always:
 * pages shift while a sync runs and a few public mods are missed. So each one is
 * confirmed with GameBanana, only when the player asks.
 */
const SYNC_MARGIN_SECONDS = 60 * 60;
const RECHECK_PUBLIC_SECONDS = 7 * 24 * 60 * 60;
const CONCURRENCY = 4;

/** A confirmed removal stops counting once a later sync lists the mod again. */
export const REMOVED_JOIN = `LEFT JOIN removed_mods ON removed_mods.section = mods.section AND removed_mods.mod_id = mods.id
    AND removed_mods.kind <> 'public' AND removed_mods.checked_at >= mods.cached_at`;

const UNLISTED = `FROM mods JOIN sync_state ON sync_state.section = mods.section
    LEFT JOIN removed_mods AS checked ON checked.section = mods.section AND checked.mod_id = mods.id AND checked.checked_at >= mods.cached_at
    WHERE sync_state.last_sync > 0 AND mods.cached_at < sync_state.last_sync - ${SYNC_MARGIN_SECONDS}
      AND (checked.mod_id IS NULL OR (checked.kind = 'public' AND checked.checked_at < @recheckBefore))`;

const now = () => Math.floor(Date.now() / 1000);

export function getRemovedModsSummary(): RemovedModsSummary {
    const database = initDatabase();
    const count = (sql: string, params: object = {}) => (database.prepare(sql).get(params) as { count: number }).count;
    return {
        removed: count(`SELECT COUNT(*) AS count FROM mods ${REMOVED_JOIN} WHERE removed_mods.mod_id IS NOT NULL`),
        unchecked: count(`SELECT COUNT(*) AS count ${UNLISTED}`, { recheckBefore: now() - RECHECK_PUBLIC_SECONDS }),
    };
}

let running: Promise<RemovedModsSummary> | null = null;

/** Ask GameBanana about every unlisted mod not confirmed yet. Failed ones stay unchecked. */
export function checkRemovedMods(): Promise<RemovedModsSummary> {
    running ??= run().finally(() => { running = null; });
    return running;
}

async function run(): Promise<RemovedModsSummary> {
    const database = initDatabase();
    const pending = database.prepare(`SELECT mods.id, mods.section ${UNLISTED} ORDER BY mods.cached_at DESC`)
        .all({ recheckBefore: now() - RECHECK_PUBLIC_SECONDS }) as { id: number; section: string }[];
    const total = pending.length;
    let done = 0;
    let failures = 0;
    const save = (id: number, section: string, kind: string, byOwner?: boolean, reason?: string) => initDatabase().prepare(`
        INSERT INTO removed_mods (mod_id, section, kind, by_owner, reason, checked_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(section, mod_id) DO UPDATE SET kind = excluded.kind, by_owner = excluded.by_owner,
            reason = excluded.reason, checked_at = excluded.checked_at
    `).run(id, section, kind, byOwner === undefined ? null : Number(byOwner), reason ?? null, now());
    const worker = async () => {
        for (let mod = pending.shift(); mod; mod = pending.shift()) {
            try {
                const { removal } = await fetchModFileList(mod.id, mod.section);
                save(mod.id, mod.section, removal?.kind ?? 'public', removal?.byOwner, removal?.reason);
                failures = 0;
            } catch (error) {
                console.warn(`[removedMods] ${mod.section} ${mod.id} could not be checked:`, error);
                // GameBanana is down or limiting requests. Keep what was learned.
                if (++failures >= 5) pending.length = 0;
            }
            emit({ done: ++done, total });
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    emit({ done: total, total });
    return getRemovedModsSummary();
}

function emit(progress: RemovedCheckProgress): void {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('removed-check-progress', progress);
}
