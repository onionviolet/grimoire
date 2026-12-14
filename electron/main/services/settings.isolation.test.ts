import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// A test profile must never reach the user's game: these cover the ways a
// Dec 13 packaged check ended up scanning the real install.
const harness = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => harness.userData } }));

import { FIXTURE_MARKER, getActiveDeadlockPath, loadSettings, saveSettings } from './settings';

const settingsPath = () => join(harness.userData, 'settings.json');
let root = '';
let fixture = '';
let realGame = '';
const env = { ...process.env };

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'grimoire-settings-isolation-'));
    harness.userData = join(root, 'userData');
    fixture = join(root, 'fixture', 'Deadlock');
    realGame = join(root, 'real', 'Deadlock');
    mkdirSync(harness.userData, { recursive: true });
    mkdirSync(fixture, { recursive: true });
    mkdirSync(realGame, { recursive: true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    process.env = { ...env };
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
});

describe('settings file encoding', () => {
    it('reads settings written with a UTF-8 byte order mark', () => {
        writeFileSync(settingsPath(), '﻿' + JSON.stringify({ deadlockPath: fixture, hasCompletedSetup: true }), 'utf8');
        const settings = loadSettings();
        expect(settings.deadlockPath).toBe(fixture);
        expect(settings.hasCompletedSetup).toBe(true);
    });

    it('keeps an unreadable settings file before defaults can be saved over it', () => {
        const broken = '{ "deadlockPath": "' + fixture.replace(/\\/g, '\\\\') + '", ';
        writeFileSync(settingsPath(), broken, 'utf8');
        const settings = loadSettings();
        expect(settings.deadlockPath).toBeNull();
        expect(settings.hasCompletedSetup).toBe(false);
        saveSettings({ ...settings, deadlockPath: realGame });
        expect(readFileSync(`${settingsPath()}.unreadable`, 'utf8')).toBe(broken);
    });

    it('does not replace the first preserved copy on a later failure', () => {
        writeFileSync(settingsPath(), 'first', 'utf8');
        loadSettings();
        writeFileSync(settingsPath(), 'second!', 'utf8');
        loadSettings();
        expect(readFileSync(`${settingsPath()}.unreadable`, 'utf8')).toBe('first');
    });
});

describe('fixture pin for test profiles', () => {
    const pin = (path: string) => {
        process.env.GRIMOIRE_DEV_SLOT = '17';
        process.env.GRIMOIRE_FIXTURE_DEADLOCK_PATH = path;
    };

    it('holds the fixture path when the welcome screen saves an auto-detected install', () => {
        writeFileSync(join(fixture, FIXTURE_MARKER), 'disposable');
        pin(fixture);
        writeFileSync(settingsPath(), JSON.stringify({ hasCompletedSetup: false }));
        const settings = loadSettings();
        expect(settings.hasCompletedSetup).toBe(true);
        saveSettings({ ...settings, deadlockPath: realGame });
        expect(JSON.parse(readFileSync(settingsPath(), 'utf8')).deadlockPath).toBe(realGame);
        expect(loadSettings().deadlockPath).toBe(fixture);
        expect(getActiveDeadlockPath()).toBe(fixture);
    });

    it('holds the fixture path through malformed and byte-order-marked settings', () => {
        writeFileSync(join(fixture, FIXTURE_MARKER), 'disposable');
        pin(fixture);
        writeFileSync(settingsPath(), 'not json', 'utf8');
        expect(getActiveDeadlockPath()).toBe(fixture);
        writeFileSync(settingsPath(), '﻿' + JSON.stringify({ deadlockPath: realGame }), 'utf8');
        expect(getActiveDeadlockPath()).toBe(fixture);
    });

    it('wins over dev mode and its dummy path', () => {
        writeFileSync(join(fixture, FIXTURE_MARKER), 'disposable');
        pin(fixture);
        writeFileSync(settingsPath(), JSON.stringify({ devMode: true, devDeadlockPath: realGame, deadlockPath: realGame }));
        expect(getActiveDeadlockPath()).toBe(fixture);
    });

    it('yields no game path, never the saved one, when the fixture lacks its marker', () => {
        pin(fixture);
        writeFileSync(settingsPath(), JSON.stringify({ deadlockPath: realGame, hasCompletedSetup: true }));
        expect(existsSync(join(fixture, FIXTURE_MARKER))).toBe(false);
        expect(getActiveDeadlockPath()).toBeNull();
        expect(loadSettings().deadlockPath).toBeNull();
    });

    it('does nothing outside a dev slot', () => {
        writeFileSync(join(fixture, FIXTURE_MARKER), 'disposable');
        process.env.GRIMOIRE_FIXTURE_DEADLOCK_PATH = fixture;
        delete process.env.GRIMOIRE_DEV_SLOT;
        writeFileSync(settingsPath(), JSON.stringify({ deadlockPath: realGame }));
        expect(getActiveDeadlockPath()).toBe(realGame);
    });
});
