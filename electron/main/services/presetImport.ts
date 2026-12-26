import { githubRateLimiter } from './rateLimiter';
import { parseConfig } from './performancePresetGen';
import { parsePersonalSettings } from './performanceConfig';

const maxBytes = 2 * 1024 * 1024;

// Construct the entire outbound URL here. No credentials, custom host, git
// checkout, repository scripts, recursive tree, or redirects.
export function presetSource(input: string) {
    const source = input.trim().replace(/\/$/, '');
    const match = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([\w.-]+)(?:\/blob\/([\w.-]+)\/([\w./-]+))?$/i.exec(source);
    if (!match) throw new Error('source');
    const [, owner, rawRepo, ref = 'HEAD', path = 'gameinfo.gi'] = match;
    const repo = rawRepo.replace(/\.git$/i, '');
    if (![repo, ref, ...path.split('/')].every(part => part && part !== '.' && part !== '..') ||
        !/(^|\/)gameinfo\.gi$/i.test(path)) throw new Error('source');
    return { name: repo.slice(0, 60), url: 'https://raw.githubusercontent.com/' + [owner, repo, ref, path].join('/') };
}

export async function importPreset(input: string) {
    const source = presetSource(input);
    await githubRateLimiter.acquire();
    const res = await fetch(source.url, {
        signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit',
        headers: { Accept: 'text/plain' },
    });
    if (!res.ok || !res.body) throw new Error(res.status === 404 ? 'missing' : 'fetch');
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '';
    let bytes = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) throw new Error('size');
            body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();
    } finally {
        await reader.cancel().catch(() => {});
    }
    const values = new Map<string, string>();
    const skipped: string[] = [];
    for (const { path, key, value } of parseConfig(body).entries.values()) {
        if (path.length !== 1 || path[0].toLowerCase() !== 'convars') continue;
        const name = key.toLowerCase();
        if (parsePersonalSettings(name + ' ' + value).errors.length) {
            skipped.push(name);
            continue;
        }
        values.set(name, value);
    }
    if (!values.size) throw new Error('empty');
    const text = [...values].map(([key, value]) => key + ' ' + value).join('\n');
    if (parsePersonalSettings(text).errors.length) throw new Error('size');
    return { ...source, text, skipped, count: values.size };
}
