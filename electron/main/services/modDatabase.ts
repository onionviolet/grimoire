import type { GameBananaRemoval } from '../../../src/types/gamebanana';
import { checkpointCatalog } from './catalogCheckpoint';
import Database from 'better-sqlite3';
import { app } from 'electron';
import path from 'path';
import fs from 'fs';
// CachedMod is single-sourced in src/types/electron.ts; re-exported because
// syncService and searchService import it from this module.
import type { CachedMod, HiddenContentPreviews, HiddenPreviewMod } from '../../../src/types/electron';
import { nameMentionsHero } from '../../../src/lib/heroFilter';
export type { CachedMod };

export interface SyncState {
    section: string;
    lastSync: number;
    totalCount: number;
    pagesSynced: number;
}

export interface FavoriteMod {
    modId: number;
    section: string;
    savedAt: number;
}

export interface SavedMod {
    modId: number;
    section: string;
    fileId: number | null;
    fileName: string | null;
    savedAt: number;
    titleSnapshot: string | null;
    profileUrlSnapshot: string | null;
    notes: string;
    tags: string[];
    whySaved: string;
    watchUpdates: boolean;
    lastCheckedAt: number | null;
    latestFileId: number | null;
}

let db: Database.Database | null = null;

const MOD_COLUMNS_SQL = `
    row_id INTEGER PRIMARY KEY,
    id INTEGER NOT NULL,
    name TEXT NOT NULL,
    section TEXT NOT NULL,
    category_id INTEGER,
    category_name TEXT,
    sub_category_id INTEGER,
    submitter_name TEXT,
    submitter_id INTEGER,
    like_count INTEGER DEFAULT 0,
    view_count INTEGER DEFAULT 0,
    download_count INTEGER,
    date_added INTEGER,
    date_modified INTEGER,
    date_updated INTEGER,
    has_files INTEGER DEFAULT 1,
    is_nsfw INTEGER DEFAULT 0,
    thumbnail_url TEXT,
    audio_url TEXT,
    profile_url TEXT,
    cached_at INTEGER DEFAULT (strftime('%s', 'now')),
    UNIQUE(section, id)
`;

const MOD_INDEXES_SQL = `
    -- Create indexes for common queries
    CREATE INDEX IF NOT EXISTS idx_mods_section ON mods(section);
    CREATE INDEX IF NOT EXISTS idx_mods_category_id ON mods(category_id);
    -- Category filtering matches on the root category NAME: the list API
    -- omits _aRootCategory._idRow, so every cached category_id is null
    -- (idx_mods_category_id is dead weight until that changes, kept
    -- because the id comparison is still the last-resort path). The
    -- collation has to be declared here or the NOCASE comparison in
    -- searchService cannot use the index at all.
    CREATE INDEX IF NOT EXISTS idx_mods_category_name ON mods(category_name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_mods_date_modified ON mods(date_modified);
    CREATE INDEX IF NOT EXISTS idx_mods_like_count ON mods(like_count);
`;

const SEARCH_SCHEMA_SQL = `
    CREATE VIRTUAL TABLE IF NOT EXISTS mods_fts USING fts5(
        name,
        category_name,
        submitter_name,
        content='mods',
        content_rowid='row_id',
        tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS mods_ai AFTER INSERT ON mods BEGIN
        INSERT INTO mods_fts(rowid, name, category_name, submitter_name)
        VALUES (new.row_id, new.name, new.category_name, new.submitter_name);
    END;

    CREATE TRIGGER IF NOT EXISTS mods_ad AFTER DELETE ON mods BEGIN
        INSERT INTO mods_fts(mods_fts, rowid, name, category_name, submitter_name)
        VALUES ('delete', old.row_id, old.name, old.category_name, old.submitter_name);
    END;

    -- A catalog refresh updates every row, mostly for new like and view counts.
    -- Reindex only when searchable text changed. Dropped first so databases
    -- made before this condition get it too.
    DROP TRIGGER IF EXISTS mods_au;
    CREATE TRIGGER mods_au AFTER UPDATE ON mods
    WHEN old.row_id IS NOT new.row_id OR old.name IS NOT new.name
        OR old.category_name IS NOT new.category_name OR old.submitter_name IS NOT new.submitter_name
    BEGIN
        INSERT INTO mods_fts(mods_fts, rowid, name, category_name, submitter_name)
        VALUES ('delete', old.row_id, old.name, old.category_name, old.submitter_name);
        INSERT INTO mods_fts(rowid, name, category_name, submitter_name)
        VALUES (new.row_id, new.name, new.category_name, new.submitter_name);
    END;
`;

/**
 * Get the database file path
 */
function getDbPath(): string {
    const userDataPath = app.getPath('userData');
    return path.join(userDataPath, 'mods-cache.db');
}

/**
 * Initialize the database connection and create tables
 * Includes error handling to prevent app crashes (P1 fix #7)
 */
export function initDatabase(): Database.Database {
    if (db) return db;

    const dbPath = getDbPath();
    console.log('[ModDatabase] Initializing database at:', dbPath);

    try {
        // Ensure directory exists
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        db = new Database(dbPath);
        db.pragma('journal_mode = WAL');
        // FULL waits for the disk after every catalog page, on the main thread.
        // In WAL mode NORMAL cannot corrupt the file. A power cut can only lose
        // the newest commits.
        db.pragma('synchronous = NORMAL');
        // mergeCatalogJournal does this in a worker. The limit is a backstop.
        db.pragma('wal_autocheckpoint = 16000');
        db.pragma('foreign_keys = ON');
        db.function('hero_name_match', { deterministic: true }, (name, hero) =>
            nameMentionsHero(String(name), String(hero)) ? 1 : 0
        );

        // Create tables
        db.exec(`
            -- Core mod data
            CREATE TABLE IF NOT EXISTS mods (${MOD_COLUMNS_SQL});

            -- Sync state tracking
            CREATE TABLE IF NOT EXISTS sync_state (
                section TEXT PRIMARY KEY,
                last_sync INTEGER,
                total_count INTEGER,
                pages_synced INTEGER
            );

            -- GameBanana category trees (JSON), keyed by category model name
            -- (ModCategory, SoundCategory, ...). Served offline-first so the
            -- Locker hero grid doesn't hang on a GameBanana outage.
            CREATE TABLE IF NOT EXISTS category_cache (
                model TEXT PRIMARY KEY,
                fetched_at INTEGER NOT NULL,
                payload TEXT NOT NULL
            );

            -- User intent is separate from the downloaded/install state. A
            -- favorite survives catalog refreshes and does not create a VPK.
            CREATE TABLE IF NOT EXISTS favorite_mods (
                mod_id INTEGER NOT NULL,
                section TEXT NOT NULL,
                saved_at INTEGER NOT NULL,
                PRIMARY KEY (mod_id, section)
            );
            CREATE INDEX IF NOT EXISTS idx_favorite_mods_saved_at
                ON favorite_mods(saved_at DESC);

            -- Saved state is separate from the legacy favorite table so a
            -- parent bookmark and multiple exact file bookmarks can coexist.
            CREATE TABLE IF NOT EXISTS saved_mods (
                mod_id INTEGER NOT NULL,
                section TEXT NOT NULL,
                file_id INTEGER NOT NULL DEFAULT 0,
                file_name TEXT,
                saved_at INTEGER NOT NULL,
                title_snapshot TEXT,
                profile_url_snapshot TEXT,
                notes TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '[]',
                why_saved TEXT NOT NULL DEFAULT '',
                watch_updates INTEGER NOT NULL DEFAULT 0,
                last_checked_at INTEGER,
                latest_file_id INTEGER,
                PRIMARY KEY (mod_id, section, file_id)
            );
            CREATE INDEX IF NOT EXISTS idx_saved_mods_saved_at
                ON saved_mods(saved_at DESC);
            -- What GameBanana said about mods the catalog no longer lists.
            -- 'public' means it answered that the mod is still there.
            CREATE TABLE IF NOT EXISTS removed_mods (
                mod_id INTEGER NOT NULL,
                section TEXT NOT NULL,
                kind TEXT NOT NULL,
                by_owner INTEGER,
                reason TEXT,
                checked_at INTEGER NOT NULL,
                PRIMARY KEY (section, mod_id)
            );
            INSERT OR IGNORE INTO saved_mods (mod_id, section, file_id, saved_at)
                SELECT mod_id, section, 0, saved_at FROM favorite_mods;

            ${SEARCH_SCHEMA_SQL}
        `);

        // Run migrations for existing databases
        db.transaction(() => runMigrations(db!))();

        console.log('[ModDatabase] Database initialized successfully');
        return db;
    } catch (error) {
        console.error('[ModDatabase] Failed to initialize database:', error);

        // If database is corrupted, try to recover by deleting and recreating
        if (error instanceof Error && (
            error.message.includes('database disk image is malformed') ||
            error.message.includes('SQLITE_CORRUPT') ||
            error.message.includes('file is not a database')
        )) {
            console.warn('[ModDatabase] Database appears corrupted, attempting recovery...');
            try {
                // Close any existing connection
                if (db) {
                    try { db.close(); } catch { /* ignore */ }
                    db = null;
                }

                // Delete corrupted database files
                const filesToRemove = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`];
                for (const file of filesToRemove) {
                    if (fs.existsSync(file)) {
                        fs.unlinkSync(file);
                    }
                }

                // Retry initialization
                console.log('[ModDatabase] Retrying database initialization...');
                return initDatabase();
            } catch (recoveryError) {
                console.error('[ModDatabase] Recovery failed:', recoveryError);
                throw new Error(`Database initialization failed and recovery was unsuccessful: ${error.message}`, { cause: recoveryError });
            }
        }

        if (db) {
            db.close();
            db = null;
        }
        throw new Error(`Failed to initialize mod database: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}

/**
 * Close the database connection
 */
export async function mergeCatalogJournal(): Promise<void> {
    if (!db || await checkpointCatalog(getDbPath())) return;
    db?.pragma('wal_autocheckpoint = 1000');
}

export function closeDatabase(): void {
    if (db) {
        db.close();
        db = null;
    }
}

/**
 * Wipe the local cache database (mods + FTS + sync state).
 */
export function wipeDatabase(): void {
    const dbPath = getDbPath();
    // Favorites are user intent, not disposable catalog cache. Snapshot them
    // before replacing the database so "refresh local cache" cannot erase a
    // reading list the user deliberately saved.
    const saved = getSavedMods();
    // A removed mod cannot be downloaded again, so its catalog row is kept too.
    const gone = initDatabase().prepare(`SELECT mods.*, removed_mods.kind, removed_mods.by_owner, removed_mods.reason, removed_mods.checked_at
        FROM mods JOIN removed_mods ON removed_mods.section = mods.section AND removed_mods.mod_id = mods.id
        WHERE removed_mods.kind <> 'public' AND removed_mods.checked_at >= mods.cached_at`).all() as Record<string, unknown>[];
    closeDatabase();

    const filesToRemove = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`];
    for (const file of filesToRemove) {
        if (fs.existsSync(file)) {
            fs.unlinkSync(file);
        }
    }

    const database = initDatabase();
    const restore = database.prepare(`
        INSERT INTO saved_mods (
            mod_id, section, file_id, file_name, saved_at, title_snapshot,
            profile_url_snapshot, notes, tags, why_saved, watch_updates,
            last_checked_at, latest_file_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mod_id, section, file_id) DO UPDATE SET
            file_name = excluded.file_name,
            saved_at = excluded.saved_at,
            title_snapshot = excluded.title_snapshot,
            profile_url_snapshot = excluded.profile_url_snapshot,
            notes = excluded.notes,
            tags = excluded.tags,
            why_saved = excluded.why_saved,
            watch_updates = excluded.watch_updates,
            last_checked_at = excluded.last_checked_at,
            latest_file_id = excluded.latest_file_id
    `);
    const restoreAll = database.transaction(() => {
        for (const item of saved) {
            restore.run(
                item.modId, item.section, item.fileId ?? 0, item.fileName,
                item.savedAt, item.titleSnapshot, item.profileUrlSnapshot,
                item.notes, JSON.stringify(item.tags), item.whySaved,
                item.watchUpdates ? 1 : 0, item.lastCheckedAt, item.latestFileId
            );
        }
    });
    restoreAll();
    upsertMods(gone.map(mapRowToMod));
    const restoreRemoved = database.prepare(`INSERT INTO removed_mods (mod_id, section, kind, by_owner, reason, checked_at)
        VALUES (@id, @section, @kind, @by_owner, @reason, @checked_at)`);
    database.transaction(() => {
        for (const { id, section, kind, by_owner, reason, checked_at } of gone) restoreRemoved.run({ id, section, kind, by_owner, reason, checked_at });
    })();
}

/**
 * Upsert a mod into the database
 */
export function upsertMod(mod: CachedMod): void {
    const database = initDatabase();
    const stmt = database.prepare(`
        INSERT INTO mods (
            id, name, section, category_id, category_name, sub_category_id,
            submitter_name, submitter_id, like_count, view_count,
            date_added, date_modified, date_updated, has_files, is_nsfw,
            thumbnail_url, audio_url, profile_url, cached_at
        ) VALUES (
            @id, @name, @section, @categoryId, @categoryName, @subCategoryId,
            @submitterName, @submitterId, @likeCount, @viewCount,
            @dateAdded, @dateModified, @dateUpdated, @hasFiles, @isNsfw,
            @thumbnailUrl, @audioUrl, @profileUrl, @cachedAt
        )
        ON CONFLICT(section, id) DO UPDATE SET
            name = excluded.name,
            section = excluded.section,
            category_id = excluded.category_id,
            category_name = excluded.category_name,
            sub_category_id = excluded.sub_category_id,
            submitter_name = excluded.submitter_name,
            submitter_id = excluded.submitter_id,
            like_count = excluded.like_count,
            view_count = excluded.view_count,
            date_added = excluded.date_added,
            date_modified = excluded.date_modified,
            date_updated = excluded.date_updated,
            has_files = excluded.has_files,
            is_nsfw = excluded.is_nsfw,
            thumbnail_url = excluded.thumbnail_url,
            audio_url = excluded.audio_url,
            profile_url = excluded.profile_url,
            cached_at = excluded.cached_at
    `);
    stmt.run({
        ...mod,
        dateUpdated: mod.dateUpdated ?? null,
        hasFiles: mod.hasFiles ? 1 : 0,
        isNsfw: mod.isNsfw ? 1 : 0,
    });
}

/**
 * Batch upsert mods
 */
export function upsertMods(mods: CachedMod[]): void {
    const database = initDatabase();
    const upsertStmt = database.prepare(`
        INSERT INTO mods (
            id, name, section, category_id, category_name, sub_category_id,
            submitter_name, submitter_id, like_count, view_count,
            date_added, date_modified, date_updated, has_files, is_nsfw,
            thumbnail_url, audio_url, profile_url, cached_at
        ) VALUES (
            @id, @name, @section, @categoryId, @categoryName, @subCategoryId,
            @submitterName, @submitterId, @likeCount, @viewCount,
            @dateAdded, @dateModified, @dateUpdated, @hasFiles, @isNsfw,
            @thumbnailUrl, @audioUrl, @profileUrl, @cachedAt
        )
        ON CONFLICT(section, id) DO UPDATE SET
            name = excluded.name,
            section = excluded.section,
            category_id = excluded.category_id,
            category_name = excluded.category_name,
            sub_category_id = excluded.sub_category_id,
            submitter_name = excluded.submitter_name,
            submitter_id = excluded.submitter_id,
            like_count = excluded.like_count,
            view_count = excluded.view_count,
            date_added = excluded.date_added,
            date_modified = excluded.date_modified,
            date_updated = excluded.date_updated,
            has_files = excluded.has_files,
            is_nsfw = excluded.is_nsfw,
            thumbnail_url = excluded.thumbnail_url,
            audio_url = excluded.audio_url,
            profile_url = excluded.profile_url,
            cached_at = excluded.cached_at
    `);

    const insertMany = database.transaction((items: CachedMod[]) => {
        for (const mod of items) {
            upsertStmt.run({
                ...mod,
                dateUpdated: mod.dateUpdated ?? null,
                hasFiles: mod.hasFiles ? 1 : 0,
                isNsfw: mod.isNsfw ? 1 : 0,
            });
        }
    });

    insertMany(mods);
}

export interface CachedCategoryTree {
    fetchedAt: number;
    /** JSON-serialized GameBananaCategoryNode[]. Stored opaque: the GameBanana
     *  service owns (de)serialization and shape validation. */
    payload: string;
}

/** Get the locally cached category tree for a category model, or null. */
export function getCachedCategoryTree(model: string): CachedCategoryTree | null {
    const database = initDatabase();
    const stmt = database.prepare('SELECT fetched_at, payload FROM category_cache WHERE model = ?');
    const row = stmt.get(model) as { fetched_at: number; payload: string } | undefined;
    if (!row) return null;
    return { fetchedAt: row.fetched_at, payload: row.payload };
}

/** Store (or replace) the cached category tree for a category model. */
export function saveCachedCategoryTree(model: string, payload: string): void {
    const database = initDatabase();
    const stmt = database.prepare(`
        INSERT INTO category_cache (model, fetched_at, payload)
        VALUES (?, ?, ?)
        ON CONFLICT(model) DO UPDATE SET
            fetched_at = excluded.fetched_at,
            payload = excluded.payload
    `);
    stmt.run(model, Date.now(), payload);
}

/**
 * Get sync state for a section
 */
export function getSyncState(section: string): SyncState | null {
    const database = initDatabase();
    const stmt = database.prepare('SELECT * FROM sync_state WHERE section = ?');
    const row = stmt.get(section) as { section: string; last_sync: number; total_count: number; pages_synced: number } | undefined;
    if (!row) return null;
    return {
        section: row.section,
        lastSync: row.last_sync,
        totalCount: row.total_count,
        pagesSynced: row.pages_synced,
    };
}

/**
 * Update sync state for a section
 */
export function updateSyncState(state: SyncState): void {
    const database = initDatabase();
    const stmt = database.prepare(`
        INSERT INTO sync_state (section, last_sync, total_count, pages_synced)
        VALUES (@section, @lastSync, @totalCount, @pagesSynced)
        ON CONFLICT(section) DO UPDATE SET
            last_sync = excluded.last_sync,
            total_count = excluded.total_count,
            pages_synced = excluded.pages_synced
    `);
    stmt.run(state);
}

/**
 * Get total mod count in database
 */
export function getModCount(section?: string): number {
    const database = initDatabase();
    if (section) {
        const stmt = database.prepare('SELECT COUNT(*) as count FROM mods WHERE section = ?');
        const row = stmt.get(section) as { count: number };
        return row.count;
    }
    const stmt = database.prepare('SELECT COUNT(*) as count FROM mods');
    const row = stmt.get() as { count: number };
    return row.count;
}

/**
 * Get mod by ID
 */
/** Loading the library looks up every linked mod, so compile this query once per connection. */
const modByIdStatements = new WeakMap<Database.Database, Database.Statement>();

export function getModById(id: number, section = 'Mod'): CachedMod | null {
    const database = initDatabase();
    let stmt = modByIdStatements.get(database);
    if (!stmt) {
        stmt = database.prepare('SELECT * FROM mods WHERE id = ? AND section = ?');
        modByIdStatements.set(database, stmt);
    }
    const row = stmt.get(id, section) as Record<string, unknown> | undefined;
    if (!row) return null;
    return mapRowToMod(row);
}

/** Return the user's saved GameBanana items, newest first. */
export function getFavoriteMods(section?: string): FavoriteMod[] {
    return getSavedMods(section)
        .filter((item) => item.fileId === null)
        .map(({ modId, section: itemSection, savedAt }) => ({ modId, section: itemSection, savedAt }));
}

function parseSavedTags(value: unknown): string[] {
    if (typeof value !== 'string') return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
    } catch {
        return [];
    }
}

/** Return parent and exact-file bookmarks, newest first. */
export function getSavedMods(section?: string): SavedMod[] {
    const database = initDatabase();
    const rows = section
        ? database.prepare('SELECT * FROM saved_mods WHERE section = ? ORDER BY saved_at DESC').all(section)
        : database.prepare('SELECT * FROM saved_mods ORDER BY saved_at DESC').all();
    return (rows as Array<Record<string, unknown>>).map((row) => ({
        modId: row.mod_id as number,
        section: row.section as string,
        fileId: (row.file_id as number) === 0 ? null : row.file_id as number,
        fileName: row.file_name as string | null,
        savedAt: row.saved_at as number,
        titleSnapshot: row.title_snapshot as string | null,
        profileUrlSnapshot: row.profile_url_snapshot as string | null,
        notes: (row.notes as string) ?? '',
        tags: parseSavedTags(row.tags),
        whySaved: (row.why_saved as string) ?? '',
        watchUpdates: row.watch_updates === 1,
        lastCheckedAt: row.last_checked_at as number | null,
        latestFileId: row.latest_file_id as number | null,
    }));
}

export interface SaveModInput {
    modId: number;
    section: string;
    fileId?: number | null;
    fileName?: string | null;
    titleSnapshot?: string | null;
    profileUrlSnapshot?: string | null;
}

/** Create or refresh a parent or exact-file bookmark. */
export function saveMod(input: SaveModInput): void {
    const database = initDatabase();
    const fileId = input.fileId ?? 0;
    database.prepare(`
        INSERT INTO saved_mods (
            mod_id, section, file_id, file_name, saved_at, title_snapshot, profile_url_snapshot
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mod_id, section, file_id) DO UPDATE SET
            saved_at = excluded.saved_at,
            file_name = COALESCE(excluded.file_name, saved_mods.file_name),
            title_snapshot = COALESCE(excluded.title_snapshot, saved_mods.title_snapshot),
            profile_url_snapshot = COALESCE(excluded.profile_url_snapshot, saved_mods.profile_url_snapshot)
    `).run(
        input.modId, input.section, fileId, input.fileName ?? null, Date.now(),
        input.titleSnapshot ?? null, input.profileUrlSnapshot ?? null
    );
}

export function removeSavedMod(modId: number, section: string, fileId?: number | null): void {
    initDatabase().prepare('DELETE FROM saved_mods WHERE mod_id = ? AND section = ? AND file_id = ?')
        .run(modId, section, fileId ?? 0);
}

export interface SavedModMetadataInput {
    modId: number;
    section: string;
    fileId?: number | null;
    notes?: string;
    tags?: string[];
    whySaved?: string;
    watchUpdates?: boolean;
}

function normalizeSavedText(value: string | undefined, maxLength: number): string | undefined {
    if (value === undefined) return undefined;
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function normalizeSavedTags(value: string[] | undefined): string[] | undefined {
    if (value === undefined) return undefined;
    return Array.from(new Set(value
        .filter((tag) => typeof tag === 'string')
        .map((tag) => tag.replace(/\s+/g, ' ').trim().slice(0, 40))
        .filter(Boolean))).slice(0, 20);
}

export function updateSavedModMetadata(input: SavedModMetadataInput): void {
    const database = initDatabase();
    database.prepare(`
        UPDATE saved_mods SET
            notes = COALESCE(?, notes),
            tags = COALESCE(?, tags),
            why_saved = COALESCE(?, why_saved),
            watch_updates = COALESCE(?, watch_updates)
        WHERE mod_id = ? AND section = ? AND file_id = ?
    `).run(
        normalizeSavedText(input.notes, 4000) ?? null,
        normalizeSavedTags(input.tags) ? JSON.stringify(normalizeSavedTags(input.tags)) : null,
        normalizeSavedText(input.whySaved, 500) ?? null,
        input.watchUpdates === undefined ? null : input.watchUpdates ? 1 : 0,
        input.modId, input.section, input.fileId ?? 0
    );
}

export function updateSavedModCheck(modId: number, section: string, fileId: number | null, lastCheckedAt: number, latestFileId: number | null): void {
    initDatabase().prepare(`
        UPDATE saved_mods SET last_checked_at = ?, latest_file_id = ?
        WHERE mod_id = ? AND section = ? AND file_id = ?
    `).run(lastCheckedAt, latestFileId, modId, section, fileId ?? 0);
}

const SAVED_EXPORT_FORMAT = 'grimoire-saved-mods';

export function exportSavedModsJson(): string {
    return JSON.stringify({
        format: SAVED_EXPORT_FORMAT,
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        entries: getSavedMods().map((item) => ({
            modId: item.modId,
            section: item.section,
            fileId: item.fileId,
            fileName: item.fileName,
            savedAt: item.savedAt,
            title: item.titleSnapshot,
            notes: item.notes,
            tags: item.tags,
            whySaved: item.whySaved,
            watchUpdates: item.watchUpdates,
        })),
    }, null, 2);
}

export function importSavedModsJson(payload: string): { imported: number; skipped: number } {
    const parsed: unknown = JSON.parse(payload);
    if (!parsed || typeof parsed !== 'object' || (parsed as { format?: unknown }).format !== SAVED_EXPORT_FORMAT) {
        throw new Error('Unsupported saved-mods export format');
    }
    const entries = (parsed as { entries?: unknown }).entries;
    if (!Array.isArray(entries) || entries.length > 1000) throw new Error('Saved-mods export has too many entries');
    let imported = 0;
    let skipped = 0;
    const database = initDatabase();
    const insert = database.transaction(() => {
        for (const raw of entries) {
            if (!raw || typeof raw !== 'object') { skipped++; continue; }
            const value = raw as Record<string, unknown>;
            const modId = value.modId;
            const section = value.section;
            const fileId: number | null = value.fileId === null || value.fileId === undefined ? null : Number(value.fileId);
            if (!Number.isInteger(modId) || typeof section !== 'string' || !['Mod', 'Sound', 'Wip'].includes(section) || (fileId !== null && !Number.isInteger(fileId))) {
                skipped++; continue;
            }
            const tags = Array.isArray(value.tags) ? normalizeSavedTags(value.tags.filter((tag): tag is string => typeof tag === 'string')) ?? [] : [];
            const notes = typeof value.notes === 'string' ? normalizeSavedText(value.notes, 4000) ?? '' : '';
            const whySaved = typeof value.whySaved === 'string' ? normalizeSavedText(value.whySaved, 500) ?? '' : '';
            const title = typeof value.title === 'string' ? normalizeSavedText(value.title, 300) ?? null : null;
            const fileName = typeof value.fileName === 'string' ? normalizeSavedText(value.fileName, 300) ?? null : null;
            saveMod({ modId: modId as number, section, fileId, fileName, titleSnapshot: title });
            updateSavedModMetadata({ modId: modId as number, section, fileId, notes, tags, whySaved, watchUpdates: value.watchUpdates === true });
            imported++;
        }
    });
    insert();
    return { imported, skipped };
}

/** Save or remove an item without downloading or installing it. */
export function setFavoriteMod(modId: number, section: string, saved: boolean): void {
    if (saved) saveMod({ modId, section });
    else removeSavedMod(modId, section);
}

/** Return saved state for a batch of items, keyed by GameBanana id. */
export function getFavoriteModIds(modIds: number[], section: string): number[] {
    if (modIds.length === 0) return [];
    const database = initDatabase();
    const placeholders = modIds.map(() => '?').join(',');
    const rows = database.prepare(
        `SELECT mod_id FROM saved_mods WHERE section = ? AND file_id = 0 AND mod_id IN (${placeholders})`
    ).all(section, ...modIds) as Array<{ mod_id: number }>;
    return rows.map((row) => row.mod_id);
}

/** How many of a hidden creator's uploads Settings shows beside their name. */
export const HIDDEN_CREATOR_PREVIEW_COUNT = 3;
const HIDDEN_PREVIEW_SECTIONS = new Set(['Mod', 'Sound', 'Wip']);
const MAX_HIDDEN_PREVIEW_ENTRIES = 500;

function hiddenPreview(row: Record<string, unknown>): HiddenPreviewMod {
    const mod = mapRowToMod(row);
    return { id: mod.id, section: mod.section, name: mod.name, thumbnailUrl: mod.thumbnailUrl, isNsfw: mod.isNsfw, submitterName: mod.submitterName };
}

/**
 * Previews for Settings' hidden creator and hidden mod lists, from the cached
 * catalog alone: no request leaves the machine. Arguments come from the
 * renderer, so anything that is not a plausible id or section is skipped.
 */
export function getHiddenContentPreviews(creatorIds: unknown, mods: unknown): HiddenContentPreviews {
    const database = initDatabase();
    const result: HiddenContentPreviews = { creators: {}, mods: {} };
    const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

    const count = database.prepare('SELECT COUNT(*) AS total FROM mods WHERE submitter_id = ?');
    const uploads = database.prepare('SELECT * FROM mods WHERE submitter_id = ? ORDER BY like_count DESC, id DESC LIMIT ?');
    for (const id of [...new Set(Array.isArray(creatorIds) ? creatorIds : [])].filter(validId).slice(0, MAX_HIDDEN_PREVIEW_ENTRIES)) {
        const total = (count.get(id) as { total: number }).total;
        if (!total) continue;
        result.creators[id] = {
            count: total,
            mods: (uploads.all(id, HIDDEN_CREATOR_PREVIEW_COUNT) as Record<string, unknown>[]).map(hiddenPreview),
        };
    }

    const byId = database.prepare('SELECT * FROM mods WHERE id = ? AND section = ?');
    for (const candidate of (Array.isArray(mods) ? mods : []).slice(0, MAX_HIDDEN_PREVIEW_ENTRIES)) {
        const { id, section } = (candidate ?? {}) as { id?: unknown; section?: unknown };
        if (!validId(id) || typeof section !== 'string' || !HIDDEN_PREVIEW_SECTIONS.has(section)) continue;
        const row = byId.get(id, section) as Record<string, unknown> | undefined;
        if (row) result.mods[`${section}:${id}`] = hiddenPreview(row);
    }
    return result;
}

/**
 * Map database row to CachedMod
 */
export function mapRowToMod(row: Record<string, unknown>): CachedMod {
    return {
        id: row.id as number,
        name: row.name as string,
        section: row.section as string,
        categoryId: row.category_id as number | null,
        categoryName: row.category_name as string | null,
        subCategoryId: (row.sub_category_id as number | null) ?? null,
        submitterName: row.submitter_name as string | null,
        submitterId: row.submitter_id as number | null,
        likeCount: (row.like_count as number) ?? 0,
        viewCount: (row.view_count as number) ?? 0,
        downloadCount: row.download_count as number | null,
        dateAdded: (row.date_added as number) ?? 0,
        dateModified: (row.date_modified as number) ?? 0,
        ...(row.date_updated ? { dateUpdated: row.date_updated as number } : {}),
        hasFiles: row.has_files != null ? (row.has_files as number) === 1 : true,
        isNsfw: row.is_nsfw != null ? (row.is_nsfw as number) === 1 : false,
        thumbnailUrl: row.thumbnail_url as string | null,
        audioUrl: row.audio_url as string | null,
        profileUrl: (row.profile_url as string) ?? '',
        cachedAt: (row.cached_at as number) ?? 0,
        ...(row.removed_kind ? { removal: {
            kind: row.removed_kind as GameBananaRemoval['kind'],
            ...(row.removed_by_owner != null ? { byOwner: row.removed_by_owner === 1 } : {}),
            ...(row.removed_reason ? { reason: row.removed_reason as string } : {}),
        } } : {}),
    };
}

/**
 * Update just the NSFW flag for a mod (used to enrich cache from detail fetches)
 */
export function updateModNsfw(modId: number, isNsfw: boolean, section = 'Mod'): void {
    const database = initDatabase();
    const stmt = database.prepare('UPDATE mods SET is_nsfw = ? WHERE id = ? AND section = ?');
    stmt.run(isNsfw ? 1 : 0, modId, section);
}

/**
 * Update the download count for a mod (used to enrich cache from detail fetches)
 */
export function updateModDownloadCount(modId: number, downloadCount: number, section = 'Mod'): void {
    const database = initDatabase();
    const stmt = database.prepare('UPDATE mods SET download_count = ? WHERE id = ? AND section = ?');
    stmt.run(downloadCount, modId, section);
}

/**
 * Get download counts for multiple mods by their IDs
 * Returns a map of modId -> downloadCount (only includes mods that have cached counts)
 */
export function getModsDownloadCounts(ids: number[], section = 'Mod'): Record<number, number> {
    if (ids.length === 0) return {};

    const database = initDatabase();
    const placeholders = ids.map(() => '?').join(',');
    const stmt = database.prepare(
        `SELECT id, download_count FROM mods WHERE section = ? AND id IN (${placeholders}) AND download_count IS NOT NULL`
    );
    const rows = stmt.all(section, ...ids) as Array<{ id: number; download_count: number }>;

    const result: Record<number, number> = {};
    for (const row of rows) {
        result[row.id] = row.download_count;
    }
    return result;
}

/**
 * Get NSFW status for multiple mods by their IDs
 * Returns a map of modId -> isNsfw (only includes mods that exist in cache)
 */
export function getModsNsfwStatus(ids: number[], section = 'Mod'): Record<number, boolean> {
    if (ids.length === 0) return {};

    const database = initDatabase();
    const placeholders = ids.map(() => '?').join(',');
    const stmt = database.prepare(`SELECT id, is_nsfw FROM mods WHERE section = ? AND id IN (${placeholders})`);
    const rows = stmt.all(section, ...ids) as Array<{ id: number; is_nsfw: number }>;

    const result: Record<number, boolean> = {};
    for (const row of rows) {
        result[row.id] = row.is_nsfw === 1;
    }
    return result;
}

/**
 * Run database migrations for schema updates
 */
function runMigrations(database: Database.Database): void {
    dropLegacyCrcTables(database);

    let tableInfo = getTableColumns(database, 'mods');
    const legacyColumns = ['tags', 'file_metadata_source_date_modified', 'file_metadata_checked_at'];
    const hasLegacyColumns = legacyColumns.some((column) => tableInfo.includes(column));
    const scopeMigration = !tableInfo.includes('row_id');
    const rebuildSearch = scopeMigration || hasLegacyColumns || shouldRebuildSearch(database);
    if (rebuildSearch) {
        console.log('[ModDatabase] Running migration: rebuilding mods search index');
        dropSearchObjects(database);
    }

    const hasDownloadCount = tableInfo.includes('download_count');

    if (!hasDownloadCount) {
        console.log('[ModDatabase] Running migration: adding download_count column');
        database.exec('ALTER TABLE mods ADD COLUMN download_count INTEGER');
    }

    const hasAudioUrl = tableInfo.includes('audio_url');
    if (!hasAudioUrl) {
        console.log('[ModDatabase] Running migration: adding audio_url column');
        database.exec('ALTER TABLE mods ADD COLUMN audio_url TEXT');
    }

    if (!tableInfo.includes('sub_category_id')) {
        console.log('[ModDatabase] Running migration: adding sub_category_id column');
        database.exec('ALTER TABLE mods ADD COLUMN sub_category_id INTEGER');
        // Only a re-sync can fill it. Zeroing last_sync makes needsSync() true,
        // so the next launch refills it without a manual cache wipe.
        database.exec('UPDATE sync_state SET last_sync = 0');
    }

    if (!tableInfo.includes('date_updated')) {
        console.log('[ModDatabase] Running migration: adding date_updated column');
        database.exec('ALTER TABLE mods ADD COLUMN date_updated INTEGER');
        database.exec('UPDATE sync_state SET last_sync = 0');
    }

    tableInfo = getTableColumns(database, 'mods');
    for (const column of legacyColumns) {
        if (tableInfo.includes(column)) {
            console.log(`[ModDatabase] Running migration: removing legacy ${column} column`);
            database.exec(`ALTER TABLE mods DROP COLUMN ${column}`);
        }
    }

    if (scopeMigration) {
        // Preserve the surviving cache rows and their enrichment. A later full
        // sync restores entries that the former numeric-only key overwrote.
        const columns = getTableColumns(database, 'mods').join(', ');
        database.exec(`
            CREATE TABLE mods_scoped (${MOD_COLUMNS_SQL});
            INSERT INTO mods_scoped (${columns}) SELECT ${columns} FROM mods;
            DROP TABLE mods;
            ALTER TABLE mods_scoped RENAME TO mods;
            UPDATE sync_state SET last_sync = 0;
        `);
    }
    database.exec(MOD_INDEXES_SQL);
    database.exec(SEARCH_SCHEMA_SQL);

    // Recreating mods_fts above leaves the index empty: its sync triggers only
    // fire on future writes, not for rows already in `mods`. Repopulate it from
    // the existing content table so search keeps working immediately, instead of
    // returning nothing until the next full catalog sync.
    if (rebuildSearch) {
        try {
            database.exec(`INSERT INTO mods_fts(mods_fts) VALUES('rebuild');`);
            console.log('[ModDatabase] Repopulated mods search index from existing rows');
        } catch (err) {
            console.warn('[ModDatabase] Failed to repopulate search index (will refill on next sync):', err);
        }
    }
}

function dropLegacyCrcTables(database: Database.Database): void {
    const legacyTables = [
        'gamebanana_file_sync_state',
        'archive_crc_probes',
        'archive_vpk_crc_entries',
        'gamebanana_files',
    ];
    const existing = database.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name IN (${legacyTables.map(() => '?').join(',')})
    `).all(...legacyTables) as Array<{ name: string }>;

    if (existing.length === 0) return;

    const names = existing.map((row) => row.name);
    console.log(`[ModDatabase] Removing legacy CRC cache tables: ${names.join(', ')}`);
    database.exec(names.map((name) => `DROP TABLE IF EXISTS ${name};`).join('\n'));
}

function getTableColumns(database: Database.Database, tableName: string): string[] {
    return (database.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>).map((column) => column.name);
}

function shouldRebuildSearch(database: Database.Database): boolean {
    const columns = getTableColumns(database, 'mods_fts');
    return columns.length > 0 && columns.join('|') !== 'name|category_name|submitter_name';
}

function dropSearchObjects(database: Database.Database): void {
    database.exec(`
        DROP TRIGGER IF EXISTS mods_ai;
        DROP TRIGGER IF EXISTS mods_ad;
        DROP TRIGGER IF EXISTS mods_au;
        DROP TABLE IF EXISTS mods_fts;
    `);
}
