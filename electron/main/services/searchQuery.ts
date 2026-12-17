import { HERO_ALIASES } from '@grimoire/social-types/heroes';
import { allHeroIdentities } from '../../../src/lib/heroIdentity';

/** What a typed search asks for, once words like `by:` and `-hud` are taken out. */
export interface ParsedQuery {
    /** Words and quoted phrases that must match. */
    terms: { text: string; phrase: boolean }[];
    excluded: string[];
    by: string[];
    hero?: string;
    sections: string[];
    removed: boolean;
    nsfw?: boolean;
    minLikes?: number;
    maxLikes?: number;
    /** Unix seconds, on the upload date. */
    after?: number;
    before?: number;
}

const SECTION_WORDS: Record<string, string> = {
    mod: 'Mod', mods: 'Mod', skin: 'Mod', skins: 'Mod', sound: 'Sound', sounds: 'Sound', audio: 'Sound', wip: 'Wip', wips: 'Wip',
};
const REMOVED_WORDS = new Set(['removed', 'trashed', 'deleted', 'gone', 'withheld', 'private']);

/** `2026`, `2026-10` or `2026-10-05`, as the first second of that period and of the next. */
function parsePeriod(value: string): { start: number; end: number } | null {
    const match = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(value);
    if (!match) return null;
    const year = Number(match[1]);
    const month = match[2] ? Number(match[2]) - 1 : 0;
    const day = match[3] ? Number(match[3]) : 1;
    if (year < 2000 || year > 2100 || month < 0 || month > 11 || day < 1 || day > 31) return null;
    const start = new Date(year, month, day);
    const end = match[3] ? new Date(year, month, day + 1) : match[2] ? new Date(year, month + 1, 1) : new Date(year + 1, 0, 1);
    return { start: Math.floor(start.getTime() / 1000), end: Math.floor(end.getTime() / 1000) };
}

/**
 * Pull the operators out of a typed query. An operator with a value that makes
 * no sense stays an ordinary word, so titles like "Deadlock: Reborn" still work.
 */
export function parseSearchQuery(raw: string): ParsedQuery {
    const parsed: ParsedQuery = { terms: [], excluded: [], by: [], sections: [], removed: false };
    const tokens = raw.slice(0, 500).matchAll(/(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi);
    for (const [whole, minus, operator, quoted, bare] of tokens) {
        const value = (quoted ?? bare ?? '').trim();
        if (!value) continue;
        const key = operator?.toLowerCase();
        const word = value.toLowerCase();
        if (key && !minus) {
            if (key === 'by' || key === 'author') { parsed.by.push(value); continue; }
            if (key === 'hero') {
                const hero = heroNamed(word);
                if (hero) { parsed.hero = hero; continue; }
            }
            if ((key === 'type' || key === 'in') && SECTION_WORDS[word]) { parsed.sections.push(SECTION_WORDS[word]); continue; }
            if (key === 'is') {
                if (REMOVED_WORDS.has(word)) { parsed.removed = true; continue; }
                if (word === 'nsfw' || word === 'sfw') { parsed.nsfw = word === 'nsfw'; continue; }
            }
            if (key === 'likes') {
                const match = /^([<>]?)(=?)(\d{1,7})$/.exec(word);
                if (match) {
                    const amount = Number(match[3]);
                    if (match[1] === '<') parsed.maxLikes = match[2] ? amount : amount - 1;
                    else parsed.minLikes = match[1] === '>' && !match[2] ? amount + 1 : amount;
                    continue;
                }
            }
            const period = key === 'after' || key === 'before' || key === 'added' ? parsePeriod(word) : null;
            if (period) {
                if (key !== 'before') parsed.after = period.start;
                if (key === 'before') parsed.before = period.start - 1;
                if (key === 'added') parsed.before = period.end - 1;
                continue;
            }
        }
        if (minus && !operator) { parsed.excluded.push(value); continue; }
        parsed.terms.push({ text: operator || minus ? whole.replaceAll('"', '') : value, phrase: quoted !== undefined && !operator });
    }
    return parsed;
}

const HERO_WORDS = (() => {
    const words = new Map<string, string>();
    const add = (word: string, hero: string) => { const key = squash(word); if (key) words.set(key, hero); };
    for (const { displayName } of allHeroIdentities()) add(displayName, displayName);
    for (const [hero, aliases] of Object.entries(HERO_ALIASES)) for (const alias of aliases) add(alias, hero);
    // Short names players type. Each belongs to one hero.
    for (const [word, hero] of [['talon', 'Grey Talon'], ['gt', 'Grey Talon'], ['krill', 'Mo & Krill'], ['harrow', 'Nurse Harrow']]) {
        if (words.has(squash(hero))) add(word, hero);
    }
    return words;
})();

function squash(text: string): string {
    return text.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The hero a whole word or phrase names, if any. */
export function heroNamed(text: string): string | null {
    return HERO_WORDS.get(squash(text)) ?? null;
}

/**
 * Split off a hero named anywhere in the plain words ("grey talon robot").
 * Only the first hero counts: two heroes in one search is usually a title.
 */
export function splitHero(terms: ParsedQuery['terms']): { hero: string | null; heroWords: string[]; rest: ParsedQuery['terms'] } {
    for (let length = Math.min(3, terms.length); length > 0; length--) {
        for (let start = 0; start + length <= terms.length; start++) {
            const run = terms.slice(start, start + length);
            const hero = heroNamed(run.map(term => term.text).join(' '));
            if (hero) return { hero, heroWords: run.map(term => term.text), rest: [...terms.slice(0, start), ...terms.slice(start + length)] };
        }
    }
    return { hero: null, heroWords: [], rest: terms };
}

/** Words as the search index splits them: letters and digits, without accents. */
export function searchWords(text: string): string[] {
    return text.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Edits between two words (insert, delete, replace, swap neighbours), or `limit + 1` when there are more. */
export function editDistance(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let before: number[] = [];
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            const same = a[i - 1] === b[j - 1];
            let best = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (same ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2] + 1);
            row.push(best);
        }
        if (Math.min(...row) > limit) return limit + 1;
        before = previous;
        previous = row;
    }
    return previous[b.length];
}

/** Every word in the catalog with how often it appears. */
export class Vocabulary {
    private readonly counts: ReadonlyMap<string, number>;
    private readonly sorted: string[];

    constructor(counts: ReadonlyMap<string, number>) {
        this.counts = counts;
        this.sorted = [...counts.keys()].sort();
    }

    static from(texts: Iterable<string | null>): Vocabulary {
        const counts = new Map<string, number>();
        for (const text of texts) if (text) for (const word of searchWords(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
        return new Vocabulary(counts);
    }

    startsAny(prefix: string): boolean {
        let low = 0;
        let high = this.sorted.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (this.sorted[middle] < prefix) low = middle + 1; else high = middle;
        }
        return this.sorted[low]?.startsWith(prefix) ?? false;
    }

    /**
     * What an unmatched word may have been meant to be, likeliest first: one
     * edit away, two words typed as one ("qollock"), then two edits for longer
     * words. Short words are left alone, because almost anything is one letter
     * away from them.
     */
    suggest(word: string): string[] {
        if (word.length < 4 || /^\d+$/.test(word)) return [];
        const limit = word.length >= 8 ? 2 : 1;
        const closest: ({ text: string; count: number } | undefined)[] = [];
        for (const [text, count] of this.counts) {
            if (text.length < 4) continue;
            const distance = editDistance(word, text, limit);
            if (distance <= limit && count > (closest[distance]?.count ?? 0)) closest[distance] = { text, count };
        }
        let split: { text: string; count: number } | undefined;
        for (let i = 3; i <= word.length - 3; i++) {
            const count = Math.min(this.counts.get(word.slice(0, i)) ?? 0, this.counts.get(word.slice(i)) ?? 0);
            if (count > (split?.count ?? 0)) split = { text: `${word.slice(0, i)} ${word.slice(i)}`, count };
        }
        return [closest[1], split, closest[2]].flatMap(found => found ? [found.text] : []);
    }
}
