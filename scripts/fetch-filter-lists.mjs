#!/usr/bin/env node
// Fetches the ad/tracker filter lists the in-app browser blocker ships with.
// The set mirrors exactly what @ghostery/adblocker's
// fromPrebuiltAdsAndTracking() would fetch over the network on first run, but
// pinned to a revision so each release is
// reproducible and the packaged app never depends on a runtime fetch (which
// is how blocking used to silently degrade to a ~40-domain list when the CDN
// was unreachable).
//
// Runs on postinstall when the files are missing and with `--refresh` as part
// of packaging: resolve the current asset commit once, then fetch immutable URLs.
// The commit is looked up over git, not api.github.com: anonymous API calls share
// a small hourly limit per address, which hosted build machines often exhaust.
// `--print-revision` prints that commit, and GRIMOIRE_FILTER_REVISION supplies it,
// so every platform in one release ships the same lists.
//
// Deliberately dependency-free: it runs from postinstall, before/without a
// guaranteed resolution of transitive packages in every pnpm layout, so rule
// counts come from a small local line classifier mirroring the adblocker's
// own filter-type detection rather than from the package itself.
//
// Output (gitignored, shipped via electron-builder extraResources):
//   resources/filters/filters.txt     - concatenated EasyList/EasyPrivacy/uBO lists
//   resources/filters/resources.json  - uBlock scriptlet resources
//   resources/filters/meta.json       - rule counts + provenance for the Settings card

import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get as httpsGet } from 'node:https';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Keep in sync with the installed @ghostery/adblocker version: bump both
// together so the runtime engine and the bundled lists come from the same
// asset generation. GHOSTERY_TAG is the git tag this fork's pinned package
// version was published from.
const GHOSTERY_TAG = 'v2.18.1';
let PREFIX = `https://raw.githubusercontent.com/ghostery/adblocker/${GHOSTERY_TAG}/packages/adblocker/assets`;

// Same subscription set as `adsAndTrackingLists` in
// node_modules/@ghostery/adblocker/dist/esm/fetch.js.
const LISTS = [
    'easylist/easylist.txt',
    'peter-lowe/serverlist.txt',
    'ublock-origin/badware.txt',
    'ublock-origin/filters-2020.txt',
    'ublock-origin/filters-2021.txt',
    'ublock-origin/filters-2022.txt',
    'ublock-origin/filters-2023.txt',
    'ublock-origin/filters-2024.txt',
    'ublock-origin/filters.txt',
    'ublock-origin/quick-fixes.txt',
    'ublock-origin/resource-abuse.txt',
    'ublock-origin/unbreak.txt',
    'easylist/easyprivacy.txt',
    'ublock-origin/privacy.txt',
];


const here = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(here, '..', 'resources', 'filters');
const refresh = process.argv.includes('--refresh');

// Every list in the set is tens of KB at minimum; EasyList alone is ~2 MB.
// These floors exist so a truncated or error-page response fails the build
// loudly instead of shipping a silently weak blocker.
const LIST_MIN_BYTES = 2_000;
const MIN_TOTAL_BYTES = 1_500_000;

const SOURCE_REPO = 'https://github.com/ghostery/adblocker.git';
const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [2_000, 8_000, 20_000];
const MAX_RETRY_AFTER_MS = 60_000;
const RETRYABLE_STATUS = new Set([403, 408, 429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs `task` again after temporary failures. Errors marked `permanent` stop at once. */
export async function withRetries(label, task, { delays = RETRY_DELAYS_MS, wait = sleep } = {}) {
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await task();
        } catch (error) {
            if (error.permanent || attempt >= delays.length) throw error;
            const delay = Math.min(Math.max(delays[attempt], error.retryAfterMs ?? 0), MAX_RETRY_AFTER_MS);
            console.warn(`[filter-lists] ${label}: ${error.message} Retrying in ${delay / 1000}s.`);
            await wait(delay);
        }
    }
}

export function httpError(url, status, retryAfter) {
    const error = new Error(`GET ${url} failed: HTTP ${status}.`);
    error.permanent = !RETRYABLE_STATUS.has(status);
    const seconds = Number(retryAfter);
    if (retryAfter && Number.isFinite(seconds)) error.retryAfterMs = seconds * 1000;
    return error;
}

function downloadOnce(url) {
    return new Promise((resolvePromise, reject) => {
        const req = httpsGet(
            url,
            { headers: { 'User-Agent': 'grimoire-fetch-filter-lists' }, timeout: REQUEST_TIMEOUT_MS },
            (res) => {
                if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode)) {
                    const next = res.headers.location;
                    res.resume();
                    if (!next) {
                        reject(new Error(`Redirect without Location from ${url}`));
                        return;
                    }
                    resolvePromise(downloadOnce(new URL(next, url).href));
                    return;
                }
                if (res.statusCode !== 200) {
                    res.resume();
                    reject(httpError(url, res.statusCode, res.headers['retry-after']));
                    return;
                }
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf-8')));
                res.on('error', reject);
            }
        );
        req.on('timeout', () => req.destroy(new Error(`GET ${url} timed out.`)));
        req.on('error', reject);
    });
}

const download = (url) => withRetries('download', () => downloadOnce(url));

const gitLsRemote = async () =>
    (await promisify(execFile)('git', ['ls-remote', SOURCE_REPO, 'refs/heads/master'], {
        timeout: REQUEST_TIMEOUT_MS,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })).stdout;

/** The commit to bundle: the one the release already chose, else the newest. */
export async function resolveRevision({ pinned = process.env.GRIMOIRE_FILTER_REVISION, lsRemote = gitLsRemote, retry } = {}) {
    if (pinned) {
        if (!/^[a-f0-9]{40}$/.test(pinned)) throw new Error('GRIMOIRE_FILTER_REVISION is not a full commit hash.');
        return pinned;
    }
    return withRetries('revision lookup', async () => {
        const [sha, ref] = (await lsRemote()).trim().split(/\s+/);
        if (ref !== 'refs/heads/master' || !/^[a-f0-9]{40}$/.test(sha)) {
            throw new Error('Filter source returned no immutable revision.');
        }
        return sha;
    }, retry);
}

async function exists(path) {
    try {
        await stat(path);
        return true;
    } catch {
        return false;
    }
}

/** Approximate mirror of @ghostery/adblocker's detectFilterType: comments and
 *  AdGuard-only syntax are ignored, `##`/`#@#`/`#?#` lines count as cosmetic,
 *  and everything else counts as a network filter. Close enough for the
 *  Settings-card rule count without depending on the package at install time. */
function classifyFilterLine(rawLine) {
    const line = rawLine.trim();
    if (line.length === 0 || line.length === 1) return 'ignore';
    const first = line.charCodeAt(0);
    const second = line.charCodeAt(1);
    if (first === 33 /* ! */) return 'ignore';
    if (first === 35 /* # */ && second <= 32) return 'ignore';
    if (line.startsWith('[Adblock')) return 'ignore';
    const sharp = line.indexOf('#');
    if (sharp !== -1 && sharp !== line.length - 1) {
        const after = line.charCodeAt(sharp + 1);
        // Cosmetic (## or #@#).
        if (after === 35 /* # */) return 'cosmetic';
        if (after === 64 /* @ */ && line.startsWith('@#', sharp + 1)) return 'cosmetic';
        // AdGuard-only cosmetic syntax the parser does not support.
        if (after === 63 /* ? */ || after === 37 /* % */ || after === 36 /* $ */) return 'ignore';
        if (after === 64 /* @ */) return 'ignore';
    }
    return 'network';
}

function countFilterRules(filtersText) {
    let networkFilters = 0;
    let cosmeticFilters = 0;
    for (const line of filtersText.split(/\r?\n/)) {
        const kind = classifyFilterLine(line);
        if (kind === 'network') networkFilters += 1;
        else if (kind === 'cosmetic') cosmeticFilters += 1;
    }
    return { networkFilters, cosmeticFilters };
}

async function main() {
    if (process.argv.includes('--print-revision')) {
        console.log(await resolveRevision());
        return;
    }
    const filtersPath = join(OUT_DIR, 'filters.txt');
    const resourcesPath = join(OUT_DIR, 'resources.json');
    const metaPath = join(OUT_DIR, 'meta.json');

    if (!refresh && (await exists(filtersPath)) && (await exists(resourcesPath))) {
        console.log('[filter-lists] Bundled lists already present; pass --refresh to re-fetch.');
        return;
    }

    let revision = GHOSTERY_TAG;
    if (refresh) {
        revision = await resolveRevision();
        PREFIX = `https://raw.githubusercontent.com/ghostery/adblocker/${revision}/packages/adblocker/assets`;
    }
    await mkdir(OUT_DIR, { recursive: true });

    const fetched = await Promise.all(
        LISTS.map(async (rel) => {
            const url = `${PREFIX}/${rel}`;
            const text = await download(url);
            if (text.length < LIST_MIN_BYTES) {
                throw new Error(`List ${url} looks truncated (${text.length} bytes).`);
            }
            return { rel, text };
        })
    );

    const RESOURCES_URL = `${PREFIX}/ublock-origin/resources.json`;
    const resources = await download(RESOURCES_URL);
    try {
        JSON.parse(resources);
    } catch {
        throw new Error(`${RESOURCES_URL} is not valid JSON.`);
    }

    const header = [
        '! Grimoire bundled filter lists',
        `! Generated by scripts/fetch-filter-lists.mjs from ghostery/adblocker ${revision}`,
        `! Fetched ${new Date().toISOString()}`,
    ];
    const parts = [header.join('\n')];
    for (const { rel, text } of fetched) {
        parts.push('', `! ===== ${rel} =====`, '');
        parts.push(text.trimEnd());
    }
    const filtersText = `${parts.join('\n').trimEnd()}\n`;
    if (filtersText.length < MIN_TOTAL_BYTES) {
        throw new Error(`Concatenated filters look truncated (${filtersText.length} bytes).`);
    }

    const { networkFilters, cosmeticFilters } = countFilterRules(filtersText);
    const meta = {
        tag: revision,
        fetchedAt: new Date().toISOString(),
        sources: [...LISTS.map((rel) => `${PREFIX}/${rel}`), RESOURCES_URL],
        networkFilters,
        cosmeticFilters,
    };

    await Promise.all([
        writeFile(filtersPath, filtersText, 'utf-8'),
        writeFile(resourcesPath, resources, 'utf-8'),
        writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf-8'),
    ]);

    const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
    console.log(
        `[filter-lists] Bundled ${LISTS.length} lists (${kb(filtersText.length)} filters, ` +
            `${kb(resources.length)} resources): ${meta.networkFilters} network + ` +
            `${meta.cosmeticFilters} cosmetic rules.`
    );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    main().catch((err) => {
        console.error('[filter-lists] Failed to fetch bundled filter lists:', err);
        process.exit(1);
    });
}
