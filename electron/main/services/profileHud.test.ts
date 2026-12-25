import { expect, it } from 'vitest';
import { compareHudWinners } from './profileHud';

const mod = (id: string) => ({ id, name: 'HUD', path: id, fileName: id });
const a = mod('a'), b = mod('b');
const files = new Map([['a', ['Panorama/X', 'models/test']], ['b', ['panorama/x', 'panorama/y']]]);

it('compares mount winners by identity even with identical names', () => {
    expect(compareHudWinners([a, b], [b, a], files, new Set()).changes).toEqual([
        { path: 'panorama/x', saved: 'HUD / a', current: 'HUD / b', changedFile: false },
    ]);
});
it('distinguishes added, removed, changed and unreadable files', () => {
    expect(compareHudWinners([], [a], files, new Set()).changes[0].saved).toBeUndefined();
    expect(compareHudWinners([a], [], files, new Set()).changes[0].current).toBeUndefined();
    expect(compareHudWinners([a], [a], files, new Set(['a'])).changes[0].changedFile).toBe(true);
    expect(compareHudWinners([a], [a], new Map(), new Set())).toEqual({ total: 0, changes: [], unresolved: 1 });
});
