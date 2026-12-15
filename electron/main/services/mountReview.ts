import { createHash } from 'crypto';
import { basename, dirname, join } from 'path';
import { readFileSync } from 'fs';
import { scanModsReadOnly } from './mods';
import { parseVpkDirectoriesAsync } from './vpk';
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
