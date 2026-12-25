import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { compareRig, rankRigs } from './forgeCompatibility';

vi.mock('electron', () => ({ app: { getPath: () => process.cwd(), getAppPath: () => process.cwd() } }));
it('normalizes coverage and rejects unmeasured skeletons', () => {
    const p = [1,2,3,4,5,6,7];
    expect(compareRig('A', p, p).score).toBe(100);
    expect(compareRig('B', p, [1,2,3,0,5,6,7]).score).toBe(86);
    expect(() => compareRig('C',p,[1,2])).toThrow('skeleton');
});
it.skipIf(!process.env.FORGE_GAME || !process.env.FORGE_GLB)('ranks stock rigs against a user-supplied GLB', async () => {
    const report = await rankRigs(process.env.FORGE_GAME!,await readFile(process.env.FORGE_GLB!),
        ['Holliday','Vindicta','Lady Geist','Wraith','Abrams','Ivy','Pocket','Mirage','Paradox','McGinnis']);
    console.log(JSON.stringify(report));
    expect(report.scores.some(r => r.hero === 'Holliday' && r.score > 95)).toBe(true);
    expect(report.scores.length).toBeGreaterThan(2);
},120000);
