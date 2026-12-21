import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ dir: '', stats: 0 }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));
vi.mock('fs', async (original) => {
    const fs = await original<typeof import('fs')>();
    return { ...fs, statSync: ((...args: Parameters<typeof fs.statSync>) => { h.stats++; return fs.statSync(...args); }) as typeof fs.statSync };
});
import { getModMetadata, getMetadataPath, setModMetadata, withMetadataSnapshot } from './metadata';

const write = (name: string) => writeFileSync(getMetadataPath(), JSON.stringify({ 'a.vpk': { modName: name } }));

describe('withMetadataSnapshot', () => {
    beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'grimoire-meta-')); write('First'); });
    afterEach(() => rmSync(h.dir, { recursive: true, force: true }));

    it('checks the disk once however many mods a pass reads', () => {
        getModMetadata('a.vpk');
        h.stats = 0;
        withMetadataSnapshot(() => { for (let i = 0; i < 500; i++) getModMetadata('a.vpk'); });
        expect(h.stats).toBeLessThanOrEqual(2);
    });

    it('sees an outside edit on the next pass and on the next plain read', () => {
        expect(withMetadataSnapshot(() => getModMetadata('a.vpk')?.modName)).toBe('First');
        write('Edited elsewhere');
        expect(withMetadataSnapshot(() => getModMetadata('a.vpk')?.modName)).toBe('Edited elsewhere');
        write('Edited again, longer');
        expect(getModMetadata('a.vpk')?.modName).toBe('Edited again, longer');
    });

    it('reads its own writes, nests, and ends when a pass throws', () => {
        withMetadataSnapshot(() => {
            setModMetadata('b.vpk', { modName: 'New' });
            expect(withMetadataSnapshot(() => getModMetadata('b.vpk')?.modName)).toBe('New');
            expect(getModMetadata('a.vpk')?.modName).toBe('First');
        });
        expect(() => withMetadataSnapshot(() => { getModMetadata('a.vpk'); throw new Error('stop'); })).toThrow('stop');
        write('After the throw');
        expect(getModMetadata('a.vpk')?.modName).toBe('After the throw');
    });
});
