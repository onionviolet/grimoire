import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright-core';

const repo = fileURLToPath(new URL('..', import.meta.url));
const layouts = {
    linux: ['release/linux-unpacked', 'grimoire', 'resources'],
    win32: ['release/win-unpacked', 'Grimoire.exe', 'resources'],
    darwin: ['release/mac-arm64/Grimoire.app', 'Contents/MacOS/Grimoire', 'Contents/Resources'],
    // `nix build .#grimoire`: a read-only store path whose wrapper hardcodes
    // its own app.asar, so it runs in place instead of from a copy.
    nix: ['result', 'bin/grimoire', 'share/grimoire/resources'],
};
const nix = process.argv[2] === '--nix';
const [directory, binary, resources] = layouts[nix ? 'nix' : process.platform];
const packagePath = process.argv[nix ? 3 : 2];
const source = resolve(packagePath ?? join(repo, directory));
const expectedVersion = process.env.GRIMOIRE_EXPECTED_VERSION ??
    (packagePath ? undefined : JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')).version);
assert.ok((await stat(join(source, resources, 'app.asar'))).isFile(), 'Package the app first');

const root = await realpath(await mkdtemp(join(tmpdir(), 'grimoire-packaged-')));
const userData = join(root, 'user-data');
const errors = new Set();
let application;
let watchdog;

try {
    const packaged = nix ? await realpath(source) : join(root, process.platform === 'darwin' ? 'Grimoire.app' : 'app');
    if (!nix) await cp(source, packaged, { recursive: true, verbatimSymlinks: true });
    if (!nix) {
        const converter = join(packaged, resources, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static',
            process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
        const { stdout } = await promisify(execFile)(converter, ['-version'], { windowsHide: true, timeout: 15000 });
        assert.match(stdout, /^ffmpeg version /);
        console.log('PASS packaged Foundry audio converter');
    }
    const deadlockPath = join(root, 'deadlock-fixture');
    const citadel = join(deadlockPath, 'game', 'citadel');
    const gameinfo = join(citadel, 'gameinfo.gi');
    await mkdir(citadel, { recursive: true });
    await writeFile(gameinfo, 'GameInfo\n{\nFileSystem\n{\nSearchPaths\n{\nGame "citadel"\n}\n}\n}\n');
    // A base pack and one art-only mod, so the launch review has a real build and a real mod to scan.
    await mkdir(join(citadel, 'addons'), { recursive: true });
    await writeFile(join(citadel, 'pak01_dir.vpk'), tinyVpk('fixture_base'));
    await writeFile(join(citadel, 'addons', 'pak02_dir.vpk'), tinyVpk('fixture_mod'));
    await mkdir(userData);
    await writeFile(join(userData, 'settings.json'), JSON.stringify({
        deadlockPath,
        autoCheckAppUpdates: false,
        language: 'en',
        experimentalChatWheel: true,
    }));

    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scenes: [{}], scene: 0 }).padEnd(80, ' '));
    const glb = Buffer.alloc(20 + json.length);
    glb.write('glTF');
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(json.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16);
    json.copy(glb, 20);
    for (const cache of ['soul-models', 'hero-poses']) {
        const dir = join(userData, cache, 'parity');
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'model.glb'), glb);
    }
    const thumbs = join(userData, 'foundry-thumbs', 'parity', 'textures');
    await mkdir(thumbs, { recursive: true });
    await writeFile(join(thumbs, 'fixture.png'), Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64',
    ));

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME']) {
        env[key] = join(root, key.toLowerCase());
        await mkdir(env[key]);
    }
    const args = [`--user-data-dir=${userData}`];
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
        args.push('--ozone-platform=headless');
    }
    // safeStorage reads the login keychain synchronously at boot; on a runner
    // nobody can answer the keychain prompt, so the main process blocks.
    if (process.platform === 'darwin') args.push('--use-mock-keychain');
    const executablePath = join(packaged, binary);
    console.log(`Launching packaged app: ${executablePath}`);
    application = await _electron.launch({ executablePath, args, env, cwd: root, timeout: 60000 });
    watchdog = setTimeout(() => {
        console.error('Packaged smoke timed out');
        application?.process().kill('SIGKILL');
    }, 90000);
    const context = application.context();
    context.on('console', message => {
        if (message.type() === 'error') errors.add(message.text());
    });
    context.on('weberror', error => errors.add(error.error().stack ?? error.error().message));

    const runtime = await application.evaluate(({ app }) => ({
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        userData: app.getPath('userData'),
        logs: app.getPath('logs'),
        version: app.getVersion(),
        electron: process.versions.electron,
    }));
    assert.equal(runtime.packaged, true);
    if (expectedVersion !== undefined) {
        assert.equal(runtime.version, expectedVersion, `Expected Grimoire ${expectedVersion} in ${source}, found ${runtime.version}`);
    }
    assert.equal(resolve(runtime.appPath), join(packaged, resources, 'app.asar'));
    assert.equal(resolve(runtime.userData), userData);
    // macOS puts logs under the account's real home (NSHomeDirectory), which HOME can't redirect.
    if (process.platform !== 'darwin') {
        assert.ok(!relative(root, runtime.logs).startsWith('..'), `Logs escaped the temporary profile: ${runtime.logs}`);
    }
    console.log(`PASS isolation: Grimoire ${runtime.version}, app.asar outside checkout, fresh userData (Electron ${runtime.electron})`);

    const page = await application.firstWindow({ timeout: 30000 });
    page.setDefaultTimeout(30000);
    await page.waitForURL('file:///**/app.asar/dist/renderer/index.html');
    await page.locator('#root > *').first().waitFor({ state: 'visible' });
    // Before any step reads game files: on a machine with Deadlock installed the welcome screen points the app at it.
    await pinFixture(page, deadlockPath, 'first start');
    const wheel = await page.evaluate(async () => {
        const api = window.electronAPI;
        const status = await api.chatWheelStatus();
        const yaml = await api.chatWheelStarter();
        await api.chatWheelValidate(yaml);
        const inspection = await api.chatWheelInspect();
        return { available: status.available, inspection, hasStarter: yaml.includes('custom_menus:') };
    });
    assert.deepEqual(wheel, { available: true, inspection: { mountOrderKnown: true, providers: [] }, hasStarter: true });
    const gameinfoBefore = await readFile(gameinfo);
    await page.evaluate(() => { location.hash = '#/chat-wheel'; });
    // Keep first-run setup incomplete so the smoke does not start a catalog sync.
    const saveDraft = page.getByRole('button', { name: 'Save draft' }).and(page.locator(':enabled'));
    await saveDraft.dispatchEvent('click');
    await page.getByText('Draft saved locally.', { exact: true }).waitFor();
    assert.deepEqual(await readFile(gameinfo), gameinfoBefore);
    assert.equal(await page.evaluate(async () => (await window.electronAPI.chatWheelInspect()).providers.length), 0);
    await page.evaluate(() => { location.hash = '#/installed'; });
    console.log('PASS native Chat Wheel resources, validation and draft save with no game changes');
    if (process.platform !== 'darwin') {
        const menuCanAppear = await application.evaluate(({ BrowserWindow }) => {
            const window = BrowserWindow.getAllWindows()[0];
            window.setMenuBarVisibility(true);
            return window.isMenuBarVisible();
        });
        assert.equal(menuCanAppear, false, 'The native window menu must stay removed, including after Alt');
        await page.keyboard.press('Alt');
        const menuVisible = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible());
        assert.equal(menuVisible, false, 'Alt must stay available to renderer previews without opening the native menu');
        console.log('PASS native menu stays removed after Alt');
    }
    const ipc = await page.evaluate(async () => ({
        version: await window.electronAPI.updater.getVersion(),
        settings: await window.electronAPI.getSettings(),
    }));
    assert.equal(ipc.version, runtime.version);
    assert.equal(ipc.settings.autoCheckAppUpdates, false);
    console.log('PASS main window, renderer, preload bridge and read-only IPC');

    await application.evaluate(({ app }) => {
        const { createRequire } = process.getBuiltinModule('module');
        const { join } = process.getBuiltinModule('path');
        const packagedRequire = createRequire(join(app.getAppPath(), 'package.json'));
        const Database = packagedRequire('better-sqlite3');
        const db = new Database(join(app.getPath('userData'), 'mods-cache.db'), { fileMustExist: true });
        try {
            db.prepare("INSERT INTO mods (id, name, section) VALUES (1, 'Parity Fixture', 'Mod')").run();
            const rows = db.prepare("SELECT rowid FROM mods_fts WHERE mods_fts MATCH 'parit*'").all();
            if (rows.length !== 1) throw new Error('Packaged SQLite FTS5 query failed');
        } finally { db.close(); }
    });
    const search = await page.evaluate(() => window.electronAPI.searchLocalMods({ query: 'parit', limit: 5 }));
    assert.equal(search.totalCount, 1);
    assert.equal(search.mods[0].name, 'Parity Fixture');
    assert.equal((await readFile(join(userData, 'mods-cache.db'))).subarray(0, 16).toString(), 'SQLite format 3\0');
    console.log('PASS packaged SQLite binding, mods-cache.db, FTS5 and searchLocalMods IPC');
    await scanFixture(page, deadlockPath, gameinfo, 'first start');

    const workerReport = await application.evaluate(async ({ app }) => {
        const { Worker } = process.getBuiltinModule('worker_threads');
        const { join } = process.getBuiltinModule('path');
        const { writeFile } = process.getBuiltinModule('fs/promises');
        const entry = Buffer.alloc(18);
        entry.writeUInt16LE(0x7fff, 6);
        entry.writeUInt16LE(0xffff, 16);
        const tree = Buffer.concat([Buffer.from('vtex_c\0textures\0fixture\0'), entry, Buffer.alloc(3)]);
        const header = Buffer.alloc(12);
        header.writeUInt32LE(0x55aa1234, 0);
        header.writeUInt32LE(1, 4);
        header.writeUInt32LE(tree.length, 8);
        const path = join(app.getPath('userData'), 'fixture_dir.vpk');
        await writeFile(path, Buffer.concat([header, tree]));
        const worker = new Worker(join(app.getAppPath(), 'dist/main/vpkSafetyWorker.js'), {
            resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 8 },
        });
        try {
            return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Packaged safety worker timed out')), 15000);
                worker.once('message', report => { clearTimeout(timer); resolve(report); });
                worker.once('error', error => { clearTimeout(timer); reject(error); });
                worker.once('exit', code => { clearTimeout(timer); reject(new Error(`Safety worker exited: ${code}`)); });
                worker.postMessage({ path, cacheDir: join(app.getPath('userData'), 'mod-safety-reports') });
            });
        } finally { await worker.terminate(); }
    });
    assert.equal(workerReport.verdict, 'no-findings');
    assert.match(workerReport.fingerprint, /^[a-f0-9]{64}$/);
    console.log('PASS separately emitted safety worker: spawned from app.asar and scanned a VPK');

    for (const scheme of ['grimoire-soul', 'grimoire-hero']) {
        const url = `${scheme}://m/parity/model.glb`;
        const result = await page.evaluate(async url => {
            try {
                const response = await fetch(url);
                return { status: response.status, bytes: Array.from(new Uint8Array(await response.arrayBuffer())) };
            } catch (error) { return { error: String(error) }; }
        }, url);
        if (result.error) {
            const handler = await application.evaluate(async ({ net }, url) => {
                const response = await net.fetch(url);
                return response.status;
            }, url);
            throw new Error(`${url}: renderer fetch failed (${result.error}); main handler status=${handler}. Check renderer CORS/CSP errors.`);
        }
        assert.equal(result.status, 200);
        assert.deepEqual(Buffer.from(result.bytes), glb);
        console.log(`PASS ${scheme}: renderer fetch 200, valid GLB bytes`);
    }

    const thumbUrl = 'grimoire-foundry://t/parity/textures/fixture.png';
    try {
        const [response, thumbnail] = await Promise.all([
            page.waitForResponse(thumbUrl, { timeout: 15000 }),
            page.evaluate(async url => {
                const image = new Image();
                const loaded = new Promise((resolve, reject) => {
                    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
                    image.onerror = () => reject(new Error('Foundry <img> failed'));
                });
                image.src = url;
                document.body.append(image);
                try { return await loaded; } finally { image.remove(); }
            }, thumbUrl),
        ]);
        assert.equal(response.status(), 200);
        assert.deepEqual(thumbnail, { width: 1, height: 1 });
    } catch (error) {
        const handler = await application.evaluate(async ({ net }, url) => (await net.fetch(url)).status, thumbUrl);
        throw new Error(`${thumbUrl}: ${error}; main handler status=${handler}. Check img-src CSP and PNG decoding.`);
    }
    console.log('PASS grimoire-foundry: renderer <img> 200, decoded 1x1 PNG under packaged CSP');

    for (const message of await page.consoleMessages()) {
        if (message.type() === 'error') errors.add(message.text());
    }
    for (const error of await page.pageErrors()) errors.add(error.stack ?? error.message);
    assert.deepEqual([...errors], [], 'Renderer console errors or uncaught exceptions');
    console.log('PASS renderer: 0 console errors, 0 uncaught exceptions');
    await stopApp(application);
    application = undefined;

    // Restart on the same profile: the database written above must still answer, and the scan must run again.
    clearTimeout(watchdog);
    application = await _electron.launch({ executablePath, args, env, cwd: root, timeout: 60000 });
    watchdog = setTimeout(() => {
        console.error('Packaged smoke timed out after restart');
        application?.process().kill('SIGKILL');
    }, 90000);
    const again = await application.firstWindow({ timeout: 30000 });
    again.setDefaultTimeout(30000);
    await again.locator('#root > *').first().waitFor({ state: 'visible' });
    await pinFixture(again, deadlockPath, 'restart');
    const kept = await again.evaluate(() => window.electronAPI.searchLocalMods({ query: 'parit', limit: 5 }));
    assert.equal(kept.totalCount, 1, 'mods-cache.db lost its row across a restart');
    await scanFixture(again, deadlockPath, gameinfo, 'restart');
    console.log('PASS restart: same profile reopens its database and scans again');
    await stopApp(application);
    application = undefined;

    // The Nix wrapper puts app.asar ahead of every argument, so ELECTRON_RUN_AS_NODE
    // would run the app instead of the probe. The in-process FTS5 check above
    // already covers its natively rebuilt better-sqlite3.
    if (!nix) {
        const probe = join(root, 'sqlite-probe.cjs');
        await writeFile(probe, `
            const { createRequire } = require('node:module');
            const Database = createRequire(process.argv[2])('better-sqlite3');
            const db = new Database(':memory:');
            db.exec("CREATE VIRTUAL TABLE probe USING fts5(value); INSERT INTO probe VALUES ('parity');");
            require('node:assert/strict').equal(db.prepare("SELECT value FROM probe WHERE probe MATCH 'parity'").get().value, 'parity');
            db.close();
            console.log('PASS ELECTRON_RUN_AS_NODE: packaged better-sqlite3 and FTS5');
        `);
        const native = await promisify(execFile)(executablePath, [probe, join(packaged, resources, 'app.asar', 'package.json')], {
            env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, cwd: root, timeout: 30000,
        });
        process.stdout.write(native.stdout);
    }
    console.log('Packaged smoke passed');
} catch (error) {
    console.error(error);
    for (const error of errors) console.error(`Renderer: ${error}`);
    try {
        const windows = await withTimeout(application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => ({
            visible: win.isVisible(), bounds: win.getBounds(), url: win.webContents.getURL(), crashed: win.webContents.isCrashed(),
        }))), 10000);
        console.error(`Windows: ${JSON.stringify(windows)}`);
        const dom = await withTimeout(application.windows()[0].evaluate(() => ({
            readyState: document.readyState, visibility: document.visibilityState, viewport: [innerWidth, innerHeight],
            root: document.getElementById('root')?.outerHTML.slice(0, 2000),
        })), 10000);
        console.error(`DOM: ${JSON.stringify(dom)}`);
    } catch (stateError) {
        console.error(`Could not capture window state: ${stateError}`);
    }
    process.exitCode = 1;
} finally {
    // macOS keeps the app alive after its windows close, so close() can wait forever.
    try {
        const child = application?.process();
        if (process.platform === 'win32' && child && child.exitCode === null && child.signalCode === null) {
            // This disposable app and its tray/render processes can outlive window closure.
            await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        } else {
            await withTimeout(application?.close() ?? Promise.resolve(), 15000);
        }
    }
    catch { application?.process().kill('SIGKILL'); }
    finally {
        clearTimeout(watchdog);
        await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        console.log('Removed temporary app and userData');
    }
}

/** One-entry VPK (version 1) holding a texture path; enough for a build key and a mod scan. */
function tinyVpk(name) {
    const entry = Buffer.alloc(18);
    entry.writeUInt16LE(0x7fff, 6);
    entry.writeUInt16LE(0xffff, 16);
    const tree = Buffer.concat([Buffer.from(`vtex_c\0materials/fixture\0${name}\0`), entry, Buffer.alloc(3)]);
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x55aa1234, 0);
    header.writeUInt32LE(1, 4);
    header.writeUInt32LE(tree.length, 8);
    return Buffer.concat([header, tree]);
}

/**
 * Scan the disposable game through the renderer bridge. First-run setup stays incomplete, so the welcome screen may
 * auto-detect a real Deadlock install and save it; the scan runs only on the fixture and fails if the app points
 * anywhere else before or after it.
 */
async function pinFixture(page, deadlockPath, label) {
    const path = () => page.evaluate(async () => (await window.electronAPI.getSettings()).deadlockPath);
    // The welcome screen's auto-detect runs once on mount; give it time to finish before judging the path.
    for (let i = 0; i < 20 && (await path()) === deadlockPath; i++) await new Promise(done => setTimeout(done, 150));
    if ((await path()) !== deadlockPath) {
        console.log(`NOTE ${label}: the welcome screen replaced the fixture path with ${await path()}; restoring the fixture`);
        await page.evaluate(async fixture => { await window.electronAPI.setSettings({ deadlockPath: fixture }); }, deadlockPath);
    }
    assert.equal(await path(), deadlockPath, `ISOLATION: ${label} app does not point at the fixture`);
}

async function scanFixture(page, deadlockPath, gameinfo, label) {
    const path = () => page.evaluate(async () => (await window.electronAPI.getSettings()).deadlockPath);
    assert.equal(await path(), deadlockPath, `ISOLATION: ${label} scan would not read the fixture`);
    const gameinfoBefore = await readFile(gameinfo);
    const result = await page.evaluate(async () => {
        const mods = await window.electronAPI.getMods();
        const review = await window.electronAPI.getLaunchPreflight();
        return { mods: mods.map(mod => mod.fileName), review };
    });
    assert.equal(await path(), deadlockPath, `ISOLATION: ${label} app path changed during the scan`);
    assert.ok(result.mods.includes('pak02_dir.vpk'), `${label}: fixture mod not listed (${result.mods.join(', ')})`);
    assert.deepEqual({ crash: result.review.crashSuspects, broken: result.review.brokenDependencies, unverified: result.review.unverified },
        { crash: [], broken: [], unverified: [] }, `${label}: launch review on a clean fixture`);
    assert.deepEqual(await readFile(gameinfo), gameinfoBefore, `${label}: scanning changed gameinfo.gi`);
    console.log(`PASS ${label}: fixture scan listed the mod, launch review clear, game files unchanged`);
}

async function stopApp(app) {
    const child = app.process();
    try { await withTimeout(app.close(), 15000); } catch { /* fall through to the kill below */ }
    if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32') await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
        else child.kill('SIGKILL');
    }
    // Let the single-instance lock and the database handle go before a restart.
    await new Promise(done => setTimeout(done, 1500));
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms); }),
    ]).finally(() => clearTimeout(timer));
}
