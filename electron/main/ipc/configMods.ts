import { ipcMain } from 'electron';
import { getActiveDeadlockPath } from '../services/settings';
import { deleteConfigMod, listConfigMods, readConfigMod, setConfigModActive } from '../services/configMods';

ipcMain.handle('config-mods:list', () => listConfigMods());
ipcMain.handle('config-mods:read', (_event, id: string) => readConfigMod(getActiveDeadlockPath(), id));
ipcMain.handle('config-mods:set-active', (_event, id: string, active: boolean) => setConfigModActive(getActiveDeadlockPath(), id, active === true));
ipcMain.handle('config-mods:delete', (_event, id: string) => deleteConfigMod(getActiveDeadlockPath(), id));
