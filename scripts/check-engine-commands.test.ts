import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { CONTRACTS } from './check-engine-commands.mjs';

interface Contract { path: string[]; flags: string[]; files: string[] }
const contracts = CONTRACTS as Contract[];
const root = join(__dirname, '..', 'electron', 'main');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') && !path.includes('.test.') ? [path] : [];
  });
}

// Every array literal the app hands to the engine: runVpkmerge*(...), the
// catalog helper, a stdout runner, or an `args = [...]` built for one of them
// in a file that runs the engine. Arrays built by spreading variables are not
// seen here, which is why the flags of each command are listed by hand too.
const CALL = /(?:runVpkmerge\w*|runCatalogJson|runCheck|vpkmerge\.stdout|runner\.run|stdout)(?:<[^>(]*>)?\(\s*\[|\b(?:args|cliArgs)\s*=\s*\[/g;

function engineCalls(): { file: string; words: string[]; flags: string[] }[] {
  const found: { file: string; words: string[]; flags: string[] }[] = [];
  for (const path of sources(root)) {
    const text = readFileSync(path, 'latin1');
    if (!/runVpkmerge|vpkmerge\.stdout|runner\.run/.test(text)) continue;
    const isCatalog = path.endsWith('foundryCatalog.ts');
    for (const match of text.matchAll(CALL)) {
      let depth = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (depth && i < text.length) {
        if (text[i] === '[') depth += 1;
        else if (text[i] === ']') depth -= 1;
        i += 1;
      }
      const literals = [...text.slice(start, i - 1).matchAll(/'([^'\n]*)'/g)].map((m) => m[1]);
      const lead: string[] = [];
      for (const word of literals) {
        if (!/^[a-z][a-z0-9-]*$/.test(word) || lead.length >= 2) break;
        lead.push(word);
      }
      // Only a command-looking first word counts: `args = ['--x']` or file names do not.
      if (!lead.length && !literals.some((word) => word.startsWith('--'))) continue;
      if (isCatalog && match[0].includes('args') && !match[0].includes('runCatalogJson')) lead.unshift('catalog');
      if (isCatalog && match[0].startsWith('runCatalogJson')) lead.unshift('catalog');
      found.push({ file: relative(root, path).replace(/\\/g, '/'), words: lead, flags: literals.filter((word) => /^--[a-z][a-z0-9-]*$/.test(word)) });
    }
  }
  return found;
}

describe('engine command contracts', () => {
  const calls = engineCalls();

  it('finds the engine call sites', () => {
    expect(calls.length).toBeGreaterThan(80);
  });

  it('lists every command the app calls', () => {
    const known = new Set(contracts.map((c) => c.path.join(' ')));
    const missing = calls
      .filter((call) => call.words.length > 0)
      // `['catalog', ...args]` only names the group; the leaf is checked where args is built.
      .filter((call) => !(call.words.length === 1 && call.words[0] === 'catalog'))
      .filter((call) => ![1, 2].some((n) => known.has(call.words.slice(0, n).join(' '))))
      .map((call) => `${call.file}: ${call.words.join(' ')}`);
    expect(missing, 'add these to CONTRACTS in scripts/check-engine-commands.mjs').toEqual([]);
  });

  it('lists every flag the app passes to a command', () => {
    const byPath = new Map(contracts.map((c) => [c.path.join(' '), c]));
    const missing = calls.flatMap((call) => {
      if (!call.words.length) return [];
      const contract = byPath.get(call.words.slice(0, 2).join(' ')) ?? byPath.get(call.words[0]);
      return contract ? call.flags.filter((flag) => flag !== '--help' && !contract.flags.includes(flag)).map((flag) => `${call.file}: ${call.words.join(' ')} ${flag}`) : [];
    });
    expect(missing, 'add these flags to CONTRACTS in scripts/check-engine-commands.mjs').toEqual([]);
  });

  it('names real files for every contract', () => {
    const names = new Set(sources(root).map((p) => relative(root, p).replace(/\\/g, '/')));
    const unknown = contracts.flatMap((c) => c.files.filter((f) => ![...names].some((n) => n.endsWith(f))).map((f) => `${c.path.join(' ')}: ${f}`));
    expect(unknown).toEqual([]);
  });
});
