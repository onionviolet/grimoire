import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { app } from 'electron';
import type { McpConfigFormat, McpStatus } from '../../../src/types/mcp';
import { disconnectReviews } from './repairReview';
import { loadSettings } from './settings';

const HOST = '127.0.0.1';
const ENDPOINT = '/mcp';

interface Credentials {
    token: string;
    port: number;
}

let running: { server: Server; credentials: Credentials } | undefined;
let lifecycle = Promise.resolve();
let quitting = false;

function enabled(): boolean {
    return !quitting && loadSettings().experimentalMcp === true;
}

async function readCredentials(path: string): Promise<Credentials | undefined> {
    try {
        const stored = JSON.parse(await fs.readFile(path, 'utf8')) as Partial<Credentials> | null;
        if (!stored || typeof stored.token !== 'string' || !/^[a-f0-9]{64}$/.test(stored.token) ||
            typeof stored.port !== 'number' || !Number.isInteger(stored.port) || stored.port < 1024 || stored.port > 65535) {
            throw new Error('Invalid local MCP credentials');
        }
        return { token: stored.token, port: stored.port };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
    }
}

async function saveCredentials(path: string, credentials: Credentials): Promise<void> {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        await fs.writeFile(temporary, JSON.stringify(credentials), { mode: 0o600, flag: 'wx' });
        await fs.rename(temporary, path);
    } finally {
        await fs.rm(temporary, { force: true });
    }
}

function refuse(res: ServerResponse, status: number): void {
    res.writeHead(status, { 'Connection': 'close', 'Cache-Control': 'no-store' }).end();
}

function listen(server: Server, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
            server.removeListener('error', reject);
            resolve();
        });
    });
}

/**
 * Windows reserves blocks of ports out of the range it hands to outgoing
 * connections, and picks different blocks after a restart. A port the system
 * chose (0) comes from that range and can be reserved later. These sit above
 * the range some PCs use (from 1024) and below the usual ones (from 32768).
 */
async function listenOnLastingPort(server: Server): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
            return await listen(server, randomInt(20_000, 32_000));
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== 'EACCES' && code !== 'EADDRINUSE') throw error;
        }
    }
    await listen(server, 0);
}

function stop(server: Server): void {
    disconnectReviews();
    if (process.env.GRIMOIRE_MODEL_FORGE_MCP === '1') void import('./forgeMcp').then(m => m.disconnectForge());
    server.close();
    server.closeAllConnections();
}

async function start(): Promise<void> {
    const path = join(app.getPath('userData'), 'mcp-connection.json');
    const stored = await readCredentials(path);
    const credentials = stored ?? { token: randomBytes(32).toString('hex'), port: 0 };
    const expected = Buffer.from(`Bearer ${credentials.token}`);
    // Only load the SDK and tool factory if the user enables the feature.
    const { createMcpRequestHandler } = await import('./mcpTools');
    if (!enabled()) return;

    const handle = createMcpRequestHandler(app.getVersion());
    const server = createServer({
        headersTimeout: 5_000,
        requestTimeout: 10_000,
        connectionsCheckingInterval: 1_000,
        maxHeaderSize: 8_192,
    }, (req, res) => {
        if (!enabled() || running?.server !== server) return refuse(res, 503);
        if (req.headers.host !== `${HOST}:${credentials.port}` || req.headers.origin !== undefined) {
            return refuse(res, 403);
        }
        if (req.url !== ENDPOINT) return refuse(res, 404);

        const authorization = Buffer.from(req.headers.authorization ?? '');
        if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
            res.setHeader('WWW-Authenticate', 'Bearer');
            return refuse(res, 401);
        }

        res.setHeader('Cache-Control', 'no-store');
        void handle(req, res).catch(() => {
            // An aborted socket can race SDK response handling. Never log request headers.
            if (res.headersSent) res.destroy();
            else refuse(res, 500);
        });
    });
    server.maxConnections = 24;

    try {
        let moved = false;
        try {
            if (stored) await listen(server, stored.port);
            else await listenOnLastingPort(server);
        } catch (error) {
            // Windows (Hyper-V, WSL) can reserve the saved port, and binding it then fails with
            // EACCES until the reservation goes away. Move to a free port and keep the token.
            // EADDRINUSE is left alone: another program may only hold the port for a while.
            if (!stored || (error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
            await listenOnLastingPort(server);
            moved = true;
        }
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Local MCP listener has no address');
        credentials.port = address.port;
        if (!stored || moved) await saveCredentials(path, credentials);
        if (moved) console.warn('[MCP] The saved port is reserved by the system. Moved to a new port: copy the client config again.');
        if (!enabled()) {
            stop(server);
            return;
        }
        running = { server, credentials };
    } catch (error) {
        stop(server);
        throw error;
    }
}

/** Serialize boot and settings changes. Read current settings after any async bind. */
export function syncMcpWithSettings(): Promise<void> {
    lifecycle = lifecycle.then(async () => {
        if (!enabled()) {
            if (running) stop(running.server);
            running = undefined;
        } else if (!running) {
            await start();
        }
    }).catch((error: unknown) => {
        const code = (error as NodeJS.ErrnoException).code ?? 'START_FAILED';
        console.warn(`[MCP] Local listener could not start (${code})`);
    });
    return lifecycle;
}

export function shutdownMcp(): void {
    quitting = true;
    if (running) stop(running.server);
    running = undefined;
}

export async function getMcpStatus(): Promise<McpStatus> {
    await lifecycle;
    if (!enabled()) return { state: 'disabled' };
    return { state: running ? 'ready' : 'unavailable' };
}

export function mcpClientConfig(format: McpConfigFormat): string | undefined {
    if (!enabled() || !running) return undefined;
    const { port, token } = running.credentials;
    const url = `http://${HOST}:${port}${ENDPOINT}`;
    const authorization = `Bearer ${token}`;
    if (format === 'codex') {
        return `[mcp_servers.grimoire]\nurl = "${url}"\nhttp_headers = { Authorization = "${authorization}" }\n`;
    }
    return JSON.stringify({
        mcpServers: { grimoire: { type: 'http', url, headers: { Authorization: authorization } } },
    }, null, 2);
}
