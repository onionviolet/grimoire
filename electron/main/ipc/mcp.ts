import { clipboard, ipcMain } from 'electron';
import { getMainWindow } from '../index';
import { getActiveDeadlockPath } from '../services/settings';
import { currentReview, decideReview, onReviewChanged, stageReview } from '../services/repairReview';
import { getMcpStatus, mcpClientConfig } from '../services/mcpBridge';

ipcMain.handle('mcp:status', () => getMcpStatus());
ipcMain.handle('mcp:copy-config', (_event, format: unknown): boolean => {
    if (format !== 'codex' && format !== 'json') return false;
    const config = mcpClientConfig(format);
    if (!config) return false;
    // This explicit copy action keeps the bearer out of the renderer settings and IPC replies.
    clipboard.writeText(config);
    return true;
});

onReviewChanged(() => getMainWindow()?.webContents.send('repair:changed'));

function trustedWindow(event: Electron.IpcMainInvokeEvent) {
    const main = getMainWindow();
    return main && event.sender === main.webContents && event.senderFrame === main.webContents.mainFrame;
}

ipcMain.handle('repair:preview', event => trustedWindow(event) ? currentReview() : null);
ipcMain.handle('repair:decide', (event, id: string, approve: boolean) => {
    if (!trustedWindow(event)) throw new Error('Review in Grimoire.');
    return decideReview(id, approve);
});
ipcMain.handle('repair:import', async (event, modId: string, entry: string, mp3: Uint8Array) => {
    const game = getActiveDeadlockPath();
    if (!trustedWindow(event) || !game || !(mp3 instanceof Uint8Array) || !mp3.length || mp3.length > 32 * 1024 * 1024) return false;
    return (await stageReview(game, modId, { entry, mp3 })).status === 'pending';
});
