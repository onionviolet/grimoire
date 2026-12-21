import { dialog, ipcMain } from 'electron';
import fs from 'fs';
import { catalogCheckpointIdle } from '../services/catalogCheckpoint';
import { initDatabase, getModById, getModCount, wipeDatabase, getModsNsfwStatus, updateModNsfw, getModsDownloadCounts, updateModDownloadCount, getHiddenContentPreviews, getFavoriteMods, setFavoriteMod, getFavoriteModIds, getSavedMods, saveMod, removeSavedMod, updateSavedModMetadata, updateSavedModCheck, exportSavedModsJson, importSavedModsJson } from '../services/modDatabase';
import { searchMods, getCategories, getSectionStats, type SearchOptions } from '../services/searchService';
import { syncAllSections, syncSingleSection, syncCatalogHead, getSyncStatus, needsSync, isSyncInProgress } from '../services/syncService';
import { checkRemovedMods, getRemovedModsSummary } from '../services/removedMods';

// Initialize database on module load
initDatabase();

// Sync handlers
ipcMain.handle('sync-all-mods', async () => {
    await syncAllSections();
    return { success: true };
});

ipcMain.handle('sync-section', async (_, section: string) => {
    await syncSingleSection(section);
    return { success: true };
});

ipcMain.handle('refresh-catalog-head', async (_, sections?: string[]) => {
    await syncCatalogHead(sections);
    return { success: true };
});

ipcMain.handle('wipe-mod-cache', async () => {
    // Windows cannot delete the file while the background merge has it open.
    await catalogCheckpointIdle();
    if (isSyncInProgress()) {
        throw new Error('Cannot wipe cache while sync is in progress.');
    }
    wipeDatabase();
    return { success: true };
});

ipcMain.handle('get-sync-status', () => {
    return getSyncStatus();
});

ipcMain.handle('needs-sync', () => {
    return needsSync();
});

ipcMain.handle('is-sync-in-progress', () => {
    return isSyncInProgress();
});

ipcMain.handle('get-removed-mods-summary', () => getRemovedModsSummary());

ipcMain.handle('check-removed-mods', async () => {
    if (isSyncInProgress()) throw new Error('Wait for the catalog sync to finish.');
    return checkRemovedMods();
});

// Search handlers
ipcMain.handle('search-local-mods', (_, options: SearchOptions) => {
    return searchMods(options);
});

ipcMain.handle('get-cached-mod', (_, id: number, section?: string) => {
    return getModById(id, section);
});

ipcMain.handle('get-hidden-content-previews', (_, creatorIds: unknown, mods: unknown) => {
    return getHiddenContentPreviews(creatorIds, mods);
});

ipcMain.handle('get-favorite-mods', (_, section?: string) => getFavoriteMods(section));

ipcMain.handle('get-saved-mods', (_, section?: string) => getSavedMods(section));

ipcMain.handle('save-mod', (_, input) => saveMod(input));

ipcMain.handle('remove-saved-mod', (_, modId: number, section: string, fileId?: number | null) => {
    removeSavedMod(modId, section, fileId);
});

ipcMain.handle('update-saved-mod-metadata', (_, input) => updateSavedModMetadata(input));

ipcMain.handle('update-saved-mod-check', (_, modId: number, section: string, fileId: number | null, lastCheckedAt: number, latestFileId: number | null) => {
    updateSavedModCheck(modId, section, fileId, lastCheckedAt, latestFileId);
});

ipcMain.handle('export-saved-mods', async () => {
    const result = await dialog.showSaveDialog({
        title: 'Export saved mods',
        defaultPath: 'grimoire-saved-mods.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, exportSavedModsJson(), 'utf8');
    return result.filePath;
});

ipcMain.handle('import-saved-mods', async () => {
    const result = await dialog.showOpenDialog({
        title: 'Import saved mods',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return importSavedModsJson(fs.readFileSync(result.filePaths[0], 'utf8'));
});

ipcMain.handle('set-favorite-mod', (_, modId: number, section: string, saved: boolean) => {
    setFavoriteMod(modId, section, saved);
});

ipcMain.handle('get-favorite-mod-ids', (_, modIds: number[], section: string) => {
    return getFavoriteModIds(modIds, section);
});

ipcMain.handle('get-local-mod-count', (_, section?: string) => {
    return getModCount(section);
});

ipcMain.handle('get-local-categories', (_, section?: string) => {
    return getCategories(section);
});

ipcMain.handle('get-section-stats', () => {
    return getSectionStats();
});

// NSFW status handlers
ipcMain.handle('get-mods-nsfw-status', (_, ids: number[], section?: string) => {
    return getModsNsfwStatus(ids, section);
});

ipcMain.handle('update-mod-nsfw', (_, modId: number, isNsfw: boolean, section?: string) => {
    updateModNsfw(modId, isNsfw, section);
});

// Download count handlers
ipcMain.handle('get-mods-download-counts', (_, ids: number[], section?: string) => {
    return getModsDownloadCounts(ids, section);
});

ipcMain.handle('update-mod-download-count', (_, modId: number, downloadCount: number, section?: string) => {
    updateModDownloadCount(modId, downloadCount, section);
});

console.log('[ModDatabase] IPC handlers registered');

