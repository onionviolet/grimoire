import type { HudComparison } from '../../../src/types/electron';
import type { Mod } from '../../../src/types/mod';

type Source = Pick<Mod, 'id' | 'name' | 'path' | 'fileName'>;

export function compareHudWinners(saved: Source[], current: Source[],
    directories: Map<string, string[] | null>, changed: Set<string>): HudComparison {
    const unreadable = new Set<string>();
    function winners(order: Source[]) {
        const result = new Map<string, Source>();
        for (const mod of order) {
            const files = directories.get(mod.path);
            if (!files) { unreadable.add(mod.path); continue; }
            for (const file of files) {
                const key = file.replaceAll('\\', '/').toLowerCase();
                if (key.startsWith('panorama/') && !result.has(key)) result.set(key, mod);
            }
        }
        return result;
    }
    const before = winners(saved);
    const after = winners(current);
    const changes: HudComparison['changes'] = [];
    let total = 0;
    const label = (mod?: Source) => mod && [mod.name, mod.fileName].join(' / ');
    for (const path of new Set([...before.keys(), ...after.keys()])) {
        const a = before.get(path);
        const b = after.get(path);
        const changedFile = !!a && changed.has(a.id);
        if (a?.id === b?.id && !changedFile) continue;
        total++;
        if (changes.length < 100) changes.push({ path, saved: label(a), current: label(b), changedFile });
    }
    return { total, changes, unresolved: unreadable.size };
}
