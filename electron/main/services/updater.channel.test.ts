import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ channel: 'stable', events: new Map<string, (...args: unknown[]) => void>(), beforeQuit: (() => {}) as () => void,
  updater: { on: vi.fn(), checkForUpdates: vi.fn(async () => ({ updateInfo: null })), downloadUpdate: vi.fn(async () => []), quitAndInstall: vi.fn(), allowPrerelease: true, allowDowngrade: true, autoInstallOnAppQuit: true } }));
vi.mock('electron-updater', () => ({ default: { autoUpdater: h.updater } }));
vi.mock('electron', () => ({ app: { getVersion: () => '1.30.1', name: 'Grimoire', on: (_event: string, fn: () => void) => { h.beforeQuit = fn; } } }));
vi.mock('electron-log', () => ({ default: { transports: { file: {} }, info: vi.fn(), error: vi.fn() } }));
vi.mock('./updaterCache', () => ({ pruneUpdaterCache: async () => 0 }));
vi.mock('./settings', () => ({ loadSettings: () => ({ updateReleaseChannel: h.channel }) }));
let updater: typeof import('./updater');
const realExecPath = process.execPath;
beforeEach(async () => {
  // A fork build, as release.yml produces, run from a user-owned folder. Linux
  // paths under /opt and /usr belong to a package manager even in a fork build,
  // and a CI runner's Node lives in /opt, which would switch the updater off.
  vi.stubEnv('GRIMOIRE_FORK_BUILD', '1');
  process.execPath = '/home/user/grimoire';
  vi.resetModules(); h.channel = 'stable'; h.events.clear();
  h.updater.on.mockImplementation((name: string, fn: (...args: unknown[]) => void) => h.events.set(name, fn));
  updater = await import('./updater');
  updater.initUpdater({ isDestroyed: () => false, webContents: { send: vi.fn() } } as unknown as import('electron').BrowserWindow);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); process.execPath = realExecPath; });
describe('updater release-channel boundaries', () => {
  it('distinguishes an unchecked install from a completed update check', () => {
    expect(updater.getUpdateStatus().checked).toBe(false);
    h.events.get('update-not-available')!();
    expect(updater.getUpdateStatus().checked).toBe(true);
  });
  it('sets provider prerelease policy only on an explicit check and never permits downgrade', async () => {
    h.channel = 'preview'; await updater.checkForUpdates();
    expect(h.updater.allowPrerelease).toBe(true); expect(h.updater.allowDowngrade).toBe(false);
    h.channel = 'stable'; await updater.checkForUpdates();
    expect(h.updater.allowPrerelease).toBe(false);
  });
  it('prevents a previously staged preview from installing on quit after returning to stable', () => {
    h.events.get('update-available')!({ version: '1.31.0-beta.1' });
    h.channel = 'stable'; h.updater.autoInstallOnAppQuit = true;
    h.beforeQuit(); expect(h.updater.autoInstallOnAppQuit).toBe(false);
  });
});

describe('updater install ownership', () => {
  async function load(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, execPath: string) {
    const fakeProcess = Object.create(null);
    Object.defineProperties(fakeProcess, { platform: { value: platform }, env: { value: env }, execPath: { value: execPath } });
    vi.stubGlobal('process', fakeProcess);
    vi.resetModules();
    return import('./updater');
  }
  it.each([
    ['linux', {}, '/opt/Grimoire/grimoire', 'managed', false],
    ['linux', { GRIMOIRE_FORK_BUILD: '1' }, '/usr/bin/grimoire', 'managed', false],
    ['linux', { APPIMAGE: '/tmp/Grimoire.AppImage', GRIMOIRE_FORK_BUILD: '1' }, '/tmp/AppRun', 'appimage', true],
    ['linux', { GRIMOIRE_FORK_BUILD: '1' }, '/home/user/grimoire', 'fork', true],
    ['linux', {}, '/home/user/grimoire', 'standard', true],
    ['win32', { GRIMOIRE_FORK_BUILD: '1' }, 'C:\\Grimoire\\grimoire.exe', 'fork', true],
    ['win32', {}, 'C:\\Grimoire\\grimoire.exe', 'standard', true],
    ['win32', { GRIMOIRE_FORK_BUILD: '1', PORTABLE_EXECUTABLE_FILE: 'D:\\Grimoire-Portable.exe' }, 'C:\\Temp\\abc\\Grimoire.exe', 'manual', false],
    ['darwin', { GRIMOIRE_FORK_BUILD: '1' }, '/Applications/Grimoire.app/Contents/MacOS/Grimoire', 'manual', false],
  ] as const)('%s install ownership honors package/platform rules', async (platform, env, executable, source, canInstall) => {
    h.updater.checkForUpdates.mockClear(); h.updater.downloadUpdate.mockClear(); h.updater.quitAndInstall.mockClear();
    const cleanEnv = { ...process.env };
    delete cleanEnv.GRIMOIRE_FORK_BUILD;
    delete cleanEnv.APPIMAGE;
    Object.assign(cleanEnv, env);
    const subject = await load(platform, cleanEnv, executable);
    expect(subject.getInstallSource()).toBe(source);
    expect(subject.canSelfInstall()).toBe(canInstall);
    if (source === 'managed') {
      await subject.checkForUpdates();
      await subject.downloadUpdate();
      subject.quitAndInstall();
      expect(h.updater.checkForUpdates).not.toHaveBeenCalled();
      expect(h.updater.downloadUpdate).not.toHaveBeenCalled();
      expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    }
    if (source === 'manual') {
      // It can still report a new version, but never downloads or installs one.
      await subject.checkForUpdates();
      await subject.downloadUpdate();
      subject.quitAndInstall();
      expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(h.updater.downloadUpdate).not.toHaveBeenCalled();
      expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    }
    if (source === 'fork') {
      await subject.checkForUpdates();
      expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    }
  });
});
