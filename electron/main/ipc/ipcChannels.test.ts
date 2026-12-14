import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';

// A second ipcMain.handle for one channel throws while the main bundle loads,
// which stops every later registration and the main window: the packaged app
// starts with no window and no error on stderr. Unit tests mock electron, so
// only a source check catches it before a packaged smoke does.
const mainRoot = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__fixtures__' ? [] : sourceFiles(full);
        return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [full] : [];
    });
}

describe('ipcMain.handle channels', () => {
    it('registers each channel once across the main process', () => {
        const seen = new Map<string, string[]>();
        for (const file of sourceFiles(mainRoot)) {
            const text = readFileSync(file, 'utf8');
            for (const match of text.matchAll(/ipcMain\.handle\(\s*(['"`])([^'"`]+)\1/g)) {
                const where = relative(mainRoot, file);
                seen.set(match[2], [...(seen.get(match[2]) ?? []), where]);
            }
        }
        expect(seen.size).toBeGreaterThan(100);
        const duplicates = [...seen].filter(([, files]) => files.length > 1);
        expect(duplicates).toEqual([]);
    });
});
