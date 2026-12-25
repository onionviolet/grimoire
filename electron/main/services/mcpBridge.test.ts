import { createServer, request } from 'node:http';
import { Server } from 'node:net';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaunchPreflight } from '../../../src/types/launchPreflight';
import { getMcpStatus, mcpClientConfig, syncMcpWithSettings } from './mcpBridge';

let userData: string;
let optedIn: boolean;
const inspectMods = vi.fn(async () => []);
const launchReview = vi.fn<() => Promise<LaunchPreflight>>();
const noFindings: LaunchPreflight = { crashSuspects: [], patchRisks: [], brokenDependencies: [], unverified: [] };
vi.mock('electron', () => ({ app: { getPath: () => userData, getVersion: () => '1.2.3' } }));
vi.mock('./settings', () => ({
    getActiveDeadlockPath: () => userData,
    loadSettings: () => ({ experimentalMcp: optedIn, devMode: false }),
}));
vi.mock('./mods', () => ({
    hasPendingMetadataRecovery: () => false,
    scanModsReadOnly: () => inspectMods(),
}));
vi.mock('./repairReview', () => ({
    disconnectReviews: vi.fn(), inspectEntries: vi.fn(), reviewStatus: () => 'pending',
    stageReview: async () => ({ id: 'request', status: 'pending', changes: [] }),
}));
vi.mock('./launchPreflight', () => ({ getLaunchPreflight: () => launchReview() }));
vi.mock('./conflicts', () => ({ detectConflicts: vi.fn() }));
vi.mock('./crashHistoryService', () => ({ crashHistory: vi.fn() }));
vi.mock('./deadlock', () => ({ isReservedPriorityVpkPath: () => false }));
vi.mock('./diagnostics', () => ({ sanitize: (value: string) => value, readRecentDiagnosticWarnings: vi.fn() }));
vi.mock('./system', () => ({ getGameinfoStatus: () => ({ configured: true, reason: 'ok', message: '' }) }));
vi.mock('./vdataCheck', () => ({
    vdataCheckState: vi.fn(), staleModelsSnapshot: vi.fn(), outdatedVdataSnapshot: vi.fn(),
}));

beforeEach(async () => {
    userData = await fs.mkdtemp(join(tmpdir(), 'grimoire-mcp-test-'));
    optedIn = false;
    inspectMods.mockClear();
});

afterEach(async () => {
    optedIn = false;
    await syncMcpWithSettings();
    await fs.rm(userData, { recursive: true, force: true });
});

async function connect() {
    optedIn = true;
    await syncMcpWithSettings();
    expect(await getMcpStatus()).toEqual({ state: 'ready' });
    const config = JSON.parse(mcpClientConfig('json')!) as {
        mcpServers: { grimoire: { url: string; headers: Record<string, string> } };
    };
    return config.mcpServers.grimoire;
}

function post(url: string, headers: Record<string, string>, method: string, params?: object) {
    return fetch(url, {
        method: 'POST',
        headers: { ...headers, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
}

async function responseBody(response: Response) {
    expect(response.status).toBe(200);
    const text = await response.text();
    const data = text.match(/^data: (.*)$/m)?.[1] ?? text;
    return JSON.parse(data).result;
}

describe('Grimoire MCP', () => {
    it('requires opt-in and a credential, rejects browser origins, and closes on opt-out', async () => {
        await syncMcpWithSettings();
        expect(await getMcpStatus()).toEqual({ state: 'disabled' });
        expect(mcpClientConfig('json')).toBeUndefined();
        expect(await fs.readdir(userData)).toEqual([]);

        const { url, headers } = await connect();
        const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
        expect((await post(url, {}, 'initialize', params)).status).toBe(401);
        expect((await post(url, { ...headers, Origin: 'https://example.invalid' }, 'initialize', params)).status).toBe(403);
        // Fetch normalizes the Host header, so exercise a raw loopback request.
        const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
            const req = request(url, { headers: { ...headers, Host: 'local.example.invalid' } }, res => {
                res.resume();
                resolve(res.statusCode);
            });
            req.on('error', reject);
            req.end();
        });
        expect(wrongHost).toBe(403);
        const initialized = await responseBody(await post(url, headers, 'initialize', params));
        expect(initialized.serverInfo.name).toBe('grimoire');

        optedIn = false;
        await syncMcpWithSettings();
        await expect(post(url, headers, 'initialize', params)).rejects.toThrow();
        expect(mcpClientConfig('json')).toBeUndefined();

        const reconnected = await connect();
        expect(reconnected.url).toBe(url);
        expect(reconnected.headers.Authorization === headers.Authorization).toBe(true);
        expect((await post(url, headers, 'initialize', params)).status).toBe(200);
    });

    it('moves to a new port when the system reserves the saved one, and stays there', async () => {
        const before = await connect();
        const savedPort = Number(new URL(before.url).port);
        optedIn = false;
        await syncMcpWithSettings();

        const listen = Server.prototype.listen;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const reserved = vi.spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server, ...args: unknown[]) {
            if (args[0] === savedPort) {
                queueMicrotask(() => this.emit('error', Object.assign(new Error('reserved'), { code: 'EACCES' })));
                return this;
            }
            return Reflect.apply(listen, this, args) as Server;
        });
        try {
            const moved = await connect();
            expect(moved.url).not.toBe(before.url);
            const movedPort = Number(new URL(moved.url).port);
            expect(movedPort).toBeGreaterThanOrEqual(20_000);
            expect(movedPort).toBeLessThan(32_000);
            expect(moved.headers).toEqual(before.headers);
            expect((await post(moved.url, moved.headers, 'tools/list')).status).toBe(200);
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('copy the client config again'));

            optedIn = false;
            await syncMcpWithSettings();
            expect((await connect()).url).toBe(moved.url);
        } finally {
            reserved.mockRestore();
            warn.mockRestore();
        }
    });

    it('keeps the saved port when another program holds it', async () => {
        const { url } = await connect();
        optedIn = false;
        await syncMcpWithSettings();
        const other = createServer();
        await new Promise<void>(resolve => other.listen(Number(new URL(url).port), '127.0.0.1', resolve));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            optedIn = true;
            await syncMcpWithSettings();
            expect(await getMcpStatus()).toEqual({ state: 'unavailable' });
        } finally {
            warn.mockRestore();
            await new Promise(resolve => other.close(resolve));
        }
        optedIn = false;
        await syncMcpWithSettings();
        expect((await connect()).url).toBe(url);
    });

    it('exposes scoped Model Forge commands only in the enabled process and rejects path input', async () => {
        vi.stubEnv('GRIMOIRE_MODEL_FORGE_MCP', '1');
        try {
            const { url, headers } = await connect();
            const catalog = await responseBody(await post(url, headers, 'tools/list'));
            expect(catalog.tools.filter((t: { name: string }) => t.name.startsWith('model_forge_'))).toHaveLength(7);
            const call = (name: string, args: object) => post(url, headers, 'tools/call', { name, arguments: args }).then(responseBody);
            expect((await call('model_forge_workspace', {})).structuredContent.files).toEqual([]);
            expect((await call('model_forge_build', { hero: 'Holliday', kind: 'model', file: '../external.glb' })).isError).toBe(true);
            expect((await call('model_forge_install', { id: 'bad' })).isError).toBe(true);
        } finally { vi.unstubAllEnvs(); }
    });
    it('only offers proposals, never remote approval, and validates arguments before reading mods', async () => {
        const { url, headers } = await connect();
        const catalog = await responseBody(await post(url, headers, 'tools/list'));
        expect(catalog.tools.map((tool: { name: string }) => tool.name)).toEqual([
            'get_grimoire_status', 'check_launch_readiness', 'list_installed_mods', 'list_mod_conflicts', 'list_recent_crashes', 'get_recent_app_errors',
            'inspect_mod_files', 'prepare_mod_repair', 'get_repair_status',
        ]);
        expect(catalog.tools.filter((tool: { annotations: { readOnlyHint: boolean } }) => !tool.annotations.readOnlyHint))
            .toMatchObject([{ name: 'prepare_mod_repair' }]);
        const unauthorized = await responseBody(await post(url, headers, 'tools/call', {
            name: 'prepare_mod_repair', arguments: { modId: 'test', approve: true },
        }));
        expect(unauthorized.isError).toBe(true);
        const staged = await responseBody(await post(url, headers, 'tools/call', {
            name: 'prepare_mod_repair', arguments: { modId: 'test' },
        }));
        expect(staged.structuredContent).toMatchObject({ status: 'pending', id: 'request' });

        const invalid = await responseBody(await post(url, headers, 'tools/call', {
            name: 'list_installed_mods', arguments: { limit: 999 },
        }));
        expect(invalid.isError).toBe(true);
        expect(inspectMods).not.toHaveBeenCalled();

        const valid = await responseBody(await post(url, headers, 'tools/call', { name: 'list_installed_mods' }));
        expect(valid.structuredContent).toEqual({ items: [], total: 0, offset: 0, nextOffset: null });
        expect(inspectMods).toHaveBeenCalledOnce();
    });

    it('reports launch readiness with the rule the launch dialog uses', async () => {
        const { url, headers } = await connect();
        const check = async (review: Partial<LaunchPreflight>) => {
            launchReview.mockResolvedValueOnce({ ...noFindings, ...review });
            return (await responseBody(await post(url, headers, 'tools/call', { name: 'check_launch_readiness' }))).structuredContent;
        };
        const suspect = { id: 'crash-id', modId: 'hud', modName: 'HUD', entry: 'panorama/layout/hud.vxml_c', crashedAt: 1,
            gameBuild: '42', attribution: 'recorded' as const, confirmed: false };
        const risk = { key: 'ack-key', modId: 'hud', modName: 'HUD', panoramaPaths: ['a.vxml_c'], vdataPaths: [], missingPaths: [] };

        expect(await check({})).toMatchObject({ verdict: 'clear', searchPathsConfigured: true });
        const review = await check({ crashSuspects: [suspect], patchRisks: [risk] });
        expect(review).toMatchObject({ verdict: 'review', counts: { crashSuspects: 1, patchRisks: 1 }, patchRisks: [{ modId: 'hud', changedByUpdate: ['a.vxml_c'] }] });
        // Acknowledging is the player's call, so the handles for it never leave the app.
        expect(JSON.stringify(review)).not.toMatch(/crash-id|ack-key/);

        expect(await check({ crashSuspects: [{ ...suspect, confirmed: true }] })).toMatchObject({ verdict: 'blocked' });
        expect(await check({ unverified: [{ reason: 'dependencies-unreadable', modId: 'hud', modName: 'HUD' }] }))
            .toMatchObject({ verdict: 'blocked', unverified: [{ reason: 'dependencies-unreadable', modName: 'HUD' }] });
        expect(await check({ brokenDependencies: [{ modId: 'hud', modName: 'HUD', entry: 'hud.vxml_c', missing: 'CitadelChatWheel', unknownPanelType: { line: 3 } }] }))
            .toMatchObject({ verdict: 'blocked', brokenDependencies: [{ problem: 'unknown-panel-type', needs: 'CitadelChatWheel' }] });
    });

    it('shares one launch review between simultaneous requests and recovers from a failed one', async () => {
        const { url, headers } = await connect();
        const call = async () => responseBody(await post(url, headers, 'tools/call', { name: 'check_launch_readiness' }));
        launchReview.mockClear();
        let finish!: (value: LaunchPreflight) => void;
        launchReview.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        const both = [call(), call()];
        await vi.waitFor(() => expect(launchReview).toHaveBeenCalled());
        await new Promise(done => setTimeout(done, 100));
        finish(noFindings);
        expect((await Promise.all(both)).map(item => item.structuredContent.verdict)).toEqual(['clear', 'clear']);
        expect(launchReview).toHaveBeenCalledOnce();

        launchReview.mockRejectedValueOnce(new Error('unreadable'));
        expect((await call()).isError).toBe(true);
        launchReview.mockResolvedValueOnce(noFindings);
        expect((await call()).structuredContent.verdict).toBe('clear');
    });
});
