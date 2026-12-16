import { request } from 'node:http';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMcpStatus, mcpClientConfig, syncMcpWithSettings } from './mcpBridge';

let userData: string;
let optedIn: boolean;
const inspectMods = vi.fn(async () => []);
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

    it('only offers proposals, never remote approval, and validates arguments before reading mods', async () => {
        const { url, headers } = await connect();
        const catalog = await responseBody(await post(url, headers, 'tools/list'));
        expect(catalog.tools.map((tool: { name: string }) => tool.name)).toEqual([
            'get_grimoire_status', 'list_installed_mods', 'list_mod_conflicts', 'list_recent_crashes', 'get_recent_app_errors',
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
});
