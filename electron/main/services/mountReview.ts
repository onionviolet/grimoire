import { createHash } from 'crypto';
import { basename, dirname, join } from 'path';
import { readFileSync } from 'fs';
import { scanModsReadOnly } from './mods';
import { parseVpkDirectoriesAsync } from './vpk';
import { shouldIgnoreFile } from './conflicts';
import { getModMetadata } from './metadata';
import { managedMounts } from './gameinfoSearchPaths';

/** Compare providers before and after the canonical repair, including Locker. */
export async function reviewMountRepair(gamePath: string) {
    const config = readFileSync(join(gamePath, 'game/citadel/gameinfo.gi'), 'utf8');
    const roots = managedMounts(config);
    const all = (await scanModsReadOnly(gamePath)).filter(mod => mod.enabled);
    const dormant = all.filter(mod => mod.mountOrder === -1 || !roots.length);
    const files = await parseVpkDirectoriesAsync(all.map(mod => mod.path));
    const winners = (mods: typeof all) => {
        const claims = new Map<string, string>();
        for (const mod of mods) for (const file of files.get(mod.path) ?? []) {
            if (!claims.has(file)) claims.set(file, mod.metaKey);
        }
        return claims;
    };
    const before = winners(all.filter(mod => mod.mountOrder !== undefined && mod.mountOrder >= 0)
        .sort((a, b) => a.mountOrder! - b.mountOrder!));
    const after = winners(all);
    const changes = [...before].filter(([file, owner]) => after.get(file) !== owner);
    const token = createHash('sha256').update(gamePath).update(config);
    for (const mod of all) token.update(JSON.stringify([mod.metaKey, mod.size, files.get(mod.path)]));
    return { folders: [...new Set(dormant.map(mod => basename(dirname(mod.path))))],
        count: dormant.length, changed: changes.length, examples: changes.slice(0, 3).map(([file, owner]) => `${file} (${owner} → ${after.get(file)})`),
        incomplete: all.some(mod => !files.get(mod.path)), token: token.digest('hex') };
}

/** Inspect on demand. An unreadable earlier package makes later winners uncertain. */
export async function reviewPackageCoverage(gamePath: string) {
    const mods = (await scanModsReadOnly(gamePath)).filter(mod => mod.enabled && mod.mountOrder !== -1)
        .sort((a, b) => (a.mountOrder ?? 0) - (b.mountOrder ?? 0));
    const parsed = await parseVpkDirectoriesAsync(mods.map(mod => mod.path));
    const owners = new Map<string, string>();
    let incomplete = false;
    return mods.map(mod => {
        const path = `${basename(dirname(mod.path))}/${mod.fileName}`;
        const name = getModMetadata(mod.metaKey)?.modName || mod.name;
        const entries = parsed.get(mod.path);
        incomplete ||= !entries || mod.mountOrder === undefined;
        const files = new Set((entries ?? []).filter(file => !shouldIgnoreFile(file)).map(file => file.toLowerCase()));
        const earlier = new Set<string>();
        let winning = 0;
        for (const file of files) {
            const owner = owners.get(file);
            if (owner) earlier.add(owner);
            else { winning++; owners.set(file, `${name} (${path})`); }
        }
        return { name, path, files: files.size, winning, overriddenBy: [...earlier], incomplete };
    });
}
