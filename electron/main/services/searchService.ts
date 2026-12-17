import { categorySubtreeIds } from '../../../src/lib/heroFilter';
import type { GameBananaCategoryNode } from '../../../src/types/gamebanana';
import { getCachedCategoryTree, initDatabase, mapRowToMod } from './modDatabase';
import { REMOVED_JOIN } from './removedMods';
import { heroNamed, parseSearchQuery, searchWords, splitHero, Vocabulary, type ParsedQuery } from './searchQuery';
// SearchOptions/SearchResult are the canonical SearchLocalModsOptions and
// LocalSearchResult from src/types/electron.ts under this module's
// historical names.
import type {
    SearchLocalModsOptions as SearchOptions,
    LocalSearchResult as SearchResult,
} from '../../../src/types/electron';
export type { SearchOptions, SearchResult };

/**
 * Order-by clause for a sort option. `hasQuery` differentiates relevance:
 * with a query, sort by FTS5 rank; without one, fall back to recency.
 */
function buildOrderBy(sortBy: SearchOptions['sortBy'], hasQuery: boolean): string {
    switch (sortBy) {
        case 'relevance':
            return hasQuery ? 'rank ASC, like_count DESC' : 'date_modified DESC';
        case 'likes':
            return 'like_count DESC';
        case 'date':
            return 'date_modified DESC';
        case 'date_added':
            return 'date_added DESC';
        case 'views':
            return 'view_count DESC';
        case 'name':
            return 'name COLLATE NOCASE ASC';
        default:
            return 'date_modified DESC';
    }
}

/**
 * Append the content-rating and recency filters shared by the FTS and fallback
 * paths. Mutates the passed conditions/params so both code paths stay in sync.
 */
function applyContentFilters(
    conditions: string[],
    params: Record<string, unknown>,
    nsfw: SearchOptions['nsfw'],
    addedWithin: SearchOptions['addedWithin'],
    addedFrom?: number,
    addedTo?: number
): void {
    if (nsfw === 'sfw') {
        conditions.push('mods.is_nsfw = 0');
    } else if (nsfw === 'nsfw') {
        conditions.push('mods.is_nsfw = 1');
    }

    // date_added is a Unix timestamp in seconds (GameBanana's _tsDateAdded).
    if (addedWithin === 'custom') {
        if (typeof addedFrom === 'number') {
            params.addedAfter = addedFrom;
            conditions.push('mods.date_added >= @addedAfter');
        }
        if (typeof addedTo === 'number') {
            params.addedBefore = addedTo;
            conditions.push('mods.date_added <= @addedBefore');
        }
    } else if (addedWithin && addedWithin !== 'all') {
        const windowSeconds =
            addedWithin === 'today' ? 86_400 : addedWithin === 'week' ? 7 * 86_400 : 30 * 86_400;
        params.addedAfter = Math.floor(Date.now() / 1000) - windowSeconds;
        conditions.push('mods.date_added >= @addedAfter');
    }
}

/**
 * Category/hero scoping, shared by the FTS and fallback paths.
 *
 * The cached catalog has no usable `category_id`. GameBanana's list endpoint
 * returns `_aRootCategory` with a name but no `_idRow`, so sync writes null for
 * every row (6625 of 6625 on a full mirror). Matching on it therefore returned
 * nothing, silently: no rows, no error, no fallback. It stayed hidden because a
 * category filter only routes to the local catalog when some *other*
 * catalog-only filter is already active (a search, an NSFW or date window, or
 * any hidden creator), so most installs never saw it, and the ones that did saw
 * an empty grid rather than a failure.
 *
 * `category_name` is stored, so the renderer resolves the picked category to its
 * root name and we match on that instead. A root-level pick is exact; a
 * subcategory pick widens to its root rather than returning nothing, which is
 * the best the cached columns allow. The id comparison stays as a last resort
 * for the day rows carry real ids.
 *
 * Heroes are the exception. The list endpoint also returns `_aSubCategory`, whose
 * profile URL carries the id, so `sub_category_id` is real and a hero (a Skins
 * subcategory) matches exactly. Hero names in titles also match, including
 * Sound and Wip submissions whose categories do not identify a hero.
 */
export function applyCategoryFilter(
    conditions: string[],
    params: Record<string, unknown>,
    categoryId: SearchOptions['categoryId'],
    categoryName: SearchOptions['categoryName'],
    heroName: SearchOptions['heroName'],
    heroCategoryIds: readonly number[] | undefined
): void {
    if (heroCategoryIds?.length) {
        const placeholders = heroCategoryIds.map(id => {
            const key = `hero_category_${id}`;
            params[key] = id;
            return `@${key}`;
        });
        const categoryMatch = `COALESCE(mods.sub_category_id, mods.category_id) IN (${placeholders.join(', ')})`;
        if (heroName) {
            params.heroName = heroName;
            conditions.push(`(${categoryMatch} OR hero_name_match(mods.name, @heroName))`);
        } else conditions.push(categoryMatch);
        return;
    }

    if (heroName) {
        params.heroName = heroName;
        conditions.push('hero_name_match(mods.name, @heroName)');
        return;
    }

    if (categoryId === undefined) return;

    if (categoryName) {
        params.categoryName = categoryName;
        conditions.push('mods.category_name = @categoryName COLLATE NOCASE');
        console.log(`[searchMods] Category search: categoryName="${categoryName}" (root category of ${categoryId})`);
        return;
    }

    conditions.push('mods.category_id = @categoryId');
    params.categoryId = categoryId;
    console.log(`[searchMods] Category search: falling back to category_id=${categoryId} (no root name resolved)`);
}

/** Exclude hidden GameBanana submitters at query time so counts and pagination
 *  describe the visible catalog. Null submitter ids remain visible because
 *  there is no stable creator identity to compare against. */
export function normalizeHiddenCreatorIds(hiddenCreatorIds: SearchOptions['hiddenCreatorIds']): number[] {
    if (!hiddenCreatorIds?.length) return [];
    return [...new Set(hiddenCreatorIds)]
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .slice(0, 1000);
}

function applyHiddenCreatorFilter(
    conditions: string[],
    params: Record<string, unknown>,
    hiddenCreatorIds: SearchOptions['hiddenCreatorIds']
): void {
    const ids = normalizeHiddenCreatorIds(hiddenCreatorIds);
    if (ids.length === 0) return;

    const placeholders = ids.map((id, index) => {
        const key = `hidden_creator_${index}`;
        params[key] = id;
        return `@${key}`;
    });
    conditions.push(`(mods.submitter_id IS NULL OR mods.submitter_id NOT IN (${placeholders.join(', ')}))`);
}

export function applyBrowseScope(
    conditions: string[],
    params: Record<string, unknown>,
    options: SearchOptions
): void {
    if (options.sections?.length) {
        const placeholders = [...new Set(options.sections)].map((section, index) => {
            const key = `section_${index}`;
            params[key] = section;
            return `@${key}`;
        });
        conditions.push(`mods.section IN (${placeholders.join(', ')})`);
    } else if (options.section) {
        conditions.push('mods.section = @section');
        params.section = options.section;
    }

    if (options.heroName || options.heroCategoryIds) {
        const heroMatches: string[] = [];
        if (options.heroName) {
            params.heroName = options.heroName;
            heroMatches.push(options.extendedHeroMatching
                ? 'hero_name_match(mods.name, @heroName)'
                : "(mods.section <> 'Mod' AND hero_name_match(mods.name, @heroName))");
        }
        for (const [section, ids] of Object.entries(options.heroCategoryIds ?? {})) {
            if (!ids.length) continue;
            const categoryConditions: string[] = [];
            applyCategoryFilter(categoryConditions, params, undefined, undefined, undefined, ids);
            const key = `hero_section_${heroMatches.length}`;
            params[key] = section;
            heroMatches.push(`(mods.section = @${key} AND ${categoryConditions[0]})`);
        }
        if (heroMatches.length) conditions.push(`(${heroMatches.join(' OR ')})`);
    } else {
        applyCategoryFilter(conditions, params, options.categoryId, options.categoryName, undefined, undefined);
    }
}

/** One index word, or a quoted phrase. Only letters and digits reach FTS5, so nothing here is an operator. */
function ftsExpression(text: string, phrase = false): string {
    const words = searchWords(text);
    if (!words.length) return '';
    return phrase ? `"${words.join(' ')}"` : words.map(word => `"${word}"*`).join(' AND ');
}

const likeText = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, match => `\\${match}`)}%`;

/** GameBanana category ids filed under a hero, from the cached category trees. */
function heroCategoryIdsFor(hero: string): number[] {
    const ids = new Set<number>();
    for (const model of ['ModCategory', 'SoundCategory', 'WipCategory']) {
        const payload = getCachedCategoryTree(model)?.payload;
        if (!payload) continue;
        const visit = (nodes: GameBananaCategoryNode[]): void => {
            for (const node of nodes) {
                if (heroNamed(node.name) === hero) for (const id of categorySubtreeIds(node)) ids.add(id);
                else visit(node.children ?? []);
            }
        };
        try { visit(JSON.parse(payload) as GameBananaCategoryNode[]); } catch { /* a bad cached tree only loses this shortcut */ }
    }
    return [...ids].filter(Number.isSafeInteger);
}

let vocabulary: { key: string; words: Vocabulary } | null = null;
function catalogVocabulary(database: ReturnType<typeof initDatabase>): Vocabulary {
    const state = database.prepare('SELECT COUNT(*) AS count, MAX(cached_at) AS latest FROM mods').get() as { count: number; latest: number | null };
    const key = `${state.count}:${state.latest}`;
    if (vocabulary?.key !== key) {
        const rows = database.prepare('SELECT name, submitter_name FROM mods').all() as { name: string; submitter_name: string | null }[];
        vocabulary = { key, words: Vocabulary.from(rows.flatMap(row => [row.name, row.submitter_name])) };
    }
    return vocabulary.words;
}

/**
 * Search the local catalog.
 *
 * Words match the start of a word in the title, category or author. A hero's
 * name also finds that hero's skins when the title does not say it. When the
 * words match nothing, parts of words are tried, then a close spelling.
 */
export function searchMods(options: SearchOptions): SearchResult {
    const database = initDatabase();
    const query = options.query?.trim() ? parseSearchQuery(options.query) : null;
    // Validate and cap pagination values
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const offset = Math.max(options.offset ?? 0, 0);

    const run = (terms: ParsedQuery['terms'], inside = false): SearchResult => {
        const conditions: string[] = [];
        const params: Record<string, unknown> = {};
        let from = 'FROM mods';
        let rank = '0';

        applyBrowseScope(conditions, params, query?.sections.length ? { ...options, section: undefined, sections: query.sections } : options);
        applyContentFilters(conditions, params, options.nsfw ?? 'all', options.addedWithin ?? 'all', options.addedFrom, options.addedTo);
        applyHiddenCreatorFilter(conditions, params, options.hiddenCreatorIds);
        if (options.onlyRemoved || query?.removed) conditions.push('removed_mods.mod_id IS NOT NULL');

        if (query) {
            const { hero, heroWords, rest } = inside ? { hero: null, heroWords: [], rest: terms } : splitHero(terms);
            if (inside) {
                terms.forEach(({ text }, index) => {
                    params[`inside_${index}`] = likeText(text);
                    conditions.push(`LOWER(mods.name) LIKE @inside_${index} ESCAPE '\\'`);
                });
            } else {
                const match = rest.map(term => ftsExpression(term.text, term.phrase)).filter(Boolean).slice(0, 20).join(' AND ');
                if (match) {
                    params.query = match;
                    from = 'FROM mods JOIN mods_fts ON mods.row_id = mods_fts.rowid';
                    conditions.push('mods_fts MATCH @query');
                    // Title words count most, then the author. Likes settle close calls.
                    // bm25 is negative and lower is better, so a larger factor moves a row up.
                    rank = 'bm25(mods_fts, 10.0, 1.0, 5.0) * (1.0 + MIN(mods.like_count, 400) / 800.0)';
                }
            }
            if (hero) {
                // Saying the hero in the title still works as before. Being filed under it now counts too.
                params.heroMatch = heroWords.map(word => ftsExpression(word)).filter(Boolean).join(' AND ');
                const said = 'mods.row_id IN (SELECT rowid FROM mods_fts WHERE mods_fts MATCH @heroMatch)';
                const filed = heroCategoryIdsFor(hero);
                conditions.push(filed.length ? `(${said} OR mods.sub_category_id IN (${filed.join(', ')}))` : said);
            }
            if (query.hero) {
                params.queryHero = query.hero;
                const filed = heroCategoryIdsFor(query.hero);
                conditions.push(`(hero_name_match(mods.name, @queryHero)${filed.length ? ` OR mods.sub_category_id IN (${filed.join(', ')})` : ''})`);
            }
            query.excluded.slice(0, 10).forEach((text, index) => {
                const match = ftsExpression(text, /\s/.test(text));
                if (!match) return;
                params[`not_${index}`] = match;
                conditions.push(`mods.row_id NOT IN (SELECT rowid FROM mods_fts WHERE mods_fts MATCH @not_${index})`);
            });
            query.by.slice(0, 5).forEach((name, index) => {
                params[`by_${index}`] = likeText(name);
                conditions.push(`LOWER(mods.submitter_name) LIKE @by_${index} ESCAPE '\\'`);
            });
            if (query.nsfw !== undefined) conditions.push(`mods.is_nsfw = ${query.nsfw ? 1 : 0}`);
            for (const [name, value, sql] of [
                ['minLikes', query.minLikes, 'mods.like_count >= @minLikes'], ['maxLikes', query.maxLikes, 'mods.like_count <= @maxLikes'],
                ['uploadedAfter', query.after, 'mods.date_added >= @uploadedAfter'], ['uploadedBefore', query.before, 'mods.date_added <= @uploadedBefore'],
            ] as const) {
                if (value === undefined) continue;
                params[name] = value;
                conditions.push(sql);
            }
        }

        const source = `${from} ${REMOVED_JOIN} ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}`;
        const { count } = database.prepare(`SELECT COUNT(*) AS count ${source}`).get(params) as { count: number };
        const rows = database.prepare(`
            SELECT mods.*, removed_mods.kind AS removed_kind, removed_mods.by_owner AS removed_by_owner, removed_mods.reason AS removed_reason, ${rank} AS rank
            ${source} ORDER BY ${buildOrderBy(options.sortBy ?? 'relevance', !!query && !inside)}, mods.row_id LIMIT @limit OFFSET @offset
        `).all({ ...params, limit, offset }) as Record<string, unknown>[];
        return { mods: rows.map(mapRowToMod), totalCount: count, offset, limit };
    };

    const terms = query?.terms ?? [];
    const exact = run(terms);
    if (exact.totalCount > 0 || !terms.length) return exact;
    const inside = run(terms, true);
    if (inside.totalCount > 0) return inside;

    const words = catalogVocabulary(database);
    const suggestions = new Map<string, string[]>();
    for (const term of terms) if (!term.phrase) for (const word of searchWords(term.text)) {
        const found = heroNamed(word) || words.startsAny(word) ? [] : words.suggest(word);
        if (found.length) suggestions.set(word, found);
    }
    const attempts = Math.max(0, ...[...suggestions.values()].map(found => found.length));
    for (let attempt = 0; attempt < attempts; attempt++) {
        const corrected = terms.flatMap(term => term.phrase ? [term] : searchWords(term.text).flatMap(word => {
            const found = suggestions.get(word) ?? [word];
            return found[Math.min(attempt, found.length - 1)].split(' ').map(text => ({ text, phrase: false }));
        }));
        const result = run(corrected);
        if (result.totalCount > 0) return { ...result, correctedQuery: corrected.map(term => term.text).join(' ') };
    }
    return exact;
}

/**
 * Get all unique categories/heroes in the database
 */
export function getCategories(section?: string): Array<{ id: number; name: string; count: number }> {
    const database = initDatabase();
    let query = `
        SELECT category_id as id, category_name as name, COUNT(*) as count
        FROM mods
        WHERE category_id IS NOT NULL AND category_name IS NOT NULL
    `;
    const params: Record<string, unknown> = {};

    if (section) {
        query += ' AND section = @section';
        params.section = section;
    }

    query += ' GROUP BY category_id, category_name ORDER BY name COLLATE NOCASE';

    const stmt = database.prepare(query);
    return stmt.all(params) as Array<{ id: number; name: string; count: number }>;
}

/**
 * Get section statistics
 */
export function getSectionStats(): Array<{ section: string; count: number }> {
    const database = initDatabase();
    const stmt = database.prepare(`
        SELECT section, COUNT(*) as count
        FROM mods
        GROUP BY section
        ORDER BY count DESC
    `);
    return stmt.all() as Array<{ section: string; count: number }>;
}
