import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { getAppearanceImages, removeAppearanceImage, setAppearanceImage } from './appearanceImages';

let root: string;
vi.mock('electron', () => ({ app: { getPath: () => root } }));

it('persists, replaces and removes wallpaper independently from sidebar art', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'grimoire-art-'));
    const png = 'data:image/png;base64,YQ==';
    const jpg = 'data:image/jpeg;base64,Yg==';
    try {
        await setAppearanceImage('volume', png);
        await setAppearanceImage('wallpaper', png);
        await expect(setAppearanceImage('wallpaper', 'https://example.invalid')).rejects.toThrow();
        expect(await getAppearanceImages()).toEqual({ volume: png, wallpaper: png });
        await setAppearanceImage('wallpaper', jpg);
        expect(await getAppearanceImages()).toEqual({ volume: png, wallpaper: jpg });
        expect(await fs.readdir(join(root, 'appearance-backgrounds'))).toHaveLength(2);
        await removeAppearanceImage('wallpaper');
        expect(await getAppearanceImages()).toEqual({ volume: png });
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
