import { clipboard, ipcMain } from 'electron';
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
