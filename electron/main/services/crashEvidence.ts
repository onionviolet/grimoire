import { promises as fs } from 'fs';
import { join } from 'path';

export interface CrashEvidence {
    pid?: number;
    createdAt: number;
    entry: string;
    error: string;
}

export interface ScriptError {
    /** VPK the engine loaded the script from, without the extension, e.g. citadel/addons/pak05. */
    pack?: string;
    script: string;
    error: string;
}

const MAX_COMMENT_BYTES = 1024 * 1024;
const MAX_STREAMS = 256;
const MAX_LOG_BYTES = 4 * 1024 * 1024;

export function crashResourcePath(value: string): string | null {
    let path = value.replace(/\\/g, '/').toLowerCase();
    path = path.replace(/^file:\/\/\{resources\}\//, 'panorama/').replace(/^s2r:\/\//, '');
    if (!/^(panorama\/layout|scripts)\/[a-z0-9_./-]+$/.test(path) || path.split('/').includes('..')) return null;
    if (path.endsWith('.vxml')) path += '_c';
    if (path.endsWith('.xml')) path = path.slice(0, -4) + '.vxml_c';
    if (path.endsWith('.vdata')) path += '_c';
    return /\.(vxml_c|vdata_c)$/.test(path) ? path : null;
}

/**
 * Where a line states a fatal load failure. Two forms are fatal: "FATAL ERROR:",
 * and the engine marking a required layout corrupt, which ends the game the same
 * way (2026-12-14: "Content being marked corrupt ... reason: 'Failed to load a
 * layout that is required.'", with no FATAL ERROR line in the dump).
 */
function fatalStart(line: string): number {
    const fatal = line.indexOf('FATAL ERROR:');
    if (fatal !== -1) return fatal;
    const corrupt = line.indexOf('Content being marked corrupt');
    return corrupt !== -1 && line.includes('Failed to load a layout that is required') ? corrupt : -1;
}

/**
 * The engine also writes a dump when a Panorama script throws, and the game goes
 * on running. Those dumps open with "JS(file.js:line:column)"; a crash dump
 * never does (checked against 126 dumps from 2025-04 to 2026-12).
 * The rest of the text is a console tail, so only the opening line decides.
 */
export function parseScriptError(comments: string): ScriptError | null {
    const lines = comments.replace(/\0/g, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const opening = lines[0]?.match(/^JS\((.+):(\d+):\d+\)$/);
    if (!opening) return null;
    const file = lines.slice(0, 20).find(line => line.startsWith('file:///') && line.endsWith(`/${opening[1]}`));
    const source = file?.match(/[\\/]game[\\/]([^:]+)\.vpk:(.+)$/i);
    const message = lines[1] && !lines[1].startsWith('JS Exception!') ? lines[1].slice(0, 600) : '';
    const pack = source?.[1].replace(/\\/g, '/').toLowerCase();
    const script = source?.[2] ?? opening[1];
    const error = [message, `${pack ? `${pack}.vpk: ` : ''}${script}:${opening[2]}`].filter(Boolean).join('\n');
    return { pack, script: script.slice(0, 300), error };
}

export function scriptError(comments: string): string | null {
    return parseScriptError(comments)?.error ?? null;
}

/** Only explicit fatal messages qualify. Nearby warnings alone never name a mod. */
export function fatalResourceError(comments: string): Pick<CrashEvidence, 'entry' | 'error'> | null {
    if (scriptError(comments)) return null;
    const lines = comments.replace(/\0/g, '').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
        const fatal = fatalStart(line);
        if (fatal === -1) continue;
        let message = line.slice(fatal).slice(0, 1200);
        // Child IDs can look like paths. Only attribute the layout explicitly
        // named by the engine, including its wrapped continuation line.
        if (/unable to find child\b/i.test(message)) {
            const next = lines[index + 1]?.trim() ?? '';
            if (/^(?:in\s+)?layout(?: file)?\s*:?$/i.test(message.split(/['"]/).at(-1)?.trim() ?? '') ||
                /^in layout\b/i.test(next)) message += ' ' + next.slice(0, 400);
            const layout = message.match(/\bin layout(?: file)?\s*:?\s*['"]?([^'"\s,;()]+)/i);
            const entry = layout && crashResourcePath(layout[1].replace(/\.$/, ''));
            if (!entry?.startsWith('panorama/layout/')) continue;
            if (message.match(/\bin layout\b/gi)?.length !== 1) continue;
            return { entry, error: message };
        }
        for (const quote of message.matchAll(/['"]([^'"\r\n]+)['"]/g)) {
            const entry = crashResourcePath(quote[1]);
            if (!entry) continue;
            const parsing = lines.find(candidate => /Parsing error/i.test(candidate) &&
                [...candidate.matchAll(/(?:panorama[\\/]layout[\\/][\w./\\-]+\.xml)/g)]
                    .some(match => crashResourcePath(match[0]) === entry));
            return { entry, error: [message, parsing?.trim().slice(0, 600)].filter(Boolean).join('\n') };
        }
    }
    return null;
}

type ReadRange = (offset: number, length: number) => Promise<Buffer>;

export interface CrashDumpDiagnostics {
    createdAt: number;
    pid?: number;
    exceptionCode?: string;
    comments: string;
}

/** Reads only the header, directory and bounded diagnostic streams, never dump memory. */
export async function decodeCrashDiagnostics(read: ReadRange, size: number): Promise<CrashDumpDiagnostics | null> {
    const range = async (offset: number, length: number): Promise<Buffer> => {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > size) {
            throw new Error('Invalid minidump range');
        }
        const bytes = await read(offset, length);
        if (bytes.length !== length) throw new Error('Incomplete minidump');
        return bytes;
    };
    const header = await range(0, 32);
    if (header.toString('ascii', 0, 4) !== 'MDMP') return null;
    const count = header.readUInt32LE(8);
    if (count > MAX_STREAMS) return null;
    const directory = await range(header.readUInt32LE(12), count * 12);
    const createdAt = header.readUInt32LE(20) * 1000;
    let pid: number | undefined;
    let exceptionCode: string | undefined;
    let commentBytes = 0;
    const comments: string[] = [];
    for (let index = 0; index < count; index++) {
        const offset = index * 12;
        const kind = directory.readUInt32LE(offset);
        const length = directory.readUInt32LE(offset + 4);
        const address = directory.readUInt32LE(offset + 8);
        if (kind === 15 && length >= 12) {
            const misc = await range(address, 12);
            if (misc.readUInt32LE(4) & 1) pid = misc.readUInt32LE(8);
        }
        if (kind === 6 && length >= 12) {
            const exception = await range(address, 12);
            exceptionCode = `0x${exception.readUInt32LE(8).toString(16).padStart(8, '0')}`;
        }
        if ((kind === 10 || kind === 11) && length <= MAX_COMMENT_BYTES - commentBytes) {
            comments.push((await range(address, length)).toString(kind === 11 ? 'utf16le' : 'utf8'));
            commentBytes += length;
        }
    }
    return { pid, createdAt, exceptionCode, comments: comments.join('\n').replace(/\0/g, '') };
}

export async function decodeCrashDump(read: ReadRange, size: number): Promise<CrashEvidence | null> {
    const diagnostics = await decodeCrashDiagnostics(read, size);
    const fatal = diagnostics && fatalResourceError(diagnostics.comments);
    return diagnostics && fatal ? { pid: diagnostics.pid, createdAt: diagnostics.createdAt, ...fatal } : null;
}

export async function readCrashDiagnostics(path: string): Promise<CrashDumpDiagnostics | null> {
    const file = await fs.open(path, 'r');
    try {
        const size = (await file.stat()).size;
        return await decodeCrashDiagnostics(async (position, length) => {
            const bytes = Buffer.alloc(length);
            const { bytesRead } = await file.read(bytes, 0, length, position);
            return bytes.subarray(0, bytesRead);
        }, size);
    } finally { await file.close(); }
}

export interface SteamGameSession {
    pid: number;
    startedAt: number;
    endedAt?: number;
    exitCode?: number;
}

export function steamGameSessions(log: string): SteamGameSession[] {
    const sessions: SteamGameSession[] = [];
    for (const line of log.split(/\r?\n/)) {
        const stamp = line.match(/^\[([\d-]+) ([\d:]+)\]/);
        if (!stamp || !line.includes('AppID 1422450 ')) continue;
        const time = new Date(`${stamp[1]}T${stamp[2]}`).getTime();
        if (!Number.isFinite(time)) continue;
        // Steam quotes the whole command line, so launch options can follow the executable inside the quotes.
        const start = line.match(/adding PID (\d+) as a tracked process.*[\\/]deadlock\.exe(?=["\s]|$)/i);
        if (start) sessions.push({ pid: Number(start[1]), startedAt: time });
        const end = line.match(/no longer tracking PID (\d+), exit code (-?\d+)/);
        if (end) {
            const session = sessions.findLast(candidate => candidate.pid === Number(end[1]) && candidate.endedAt === undefined);
            if (session) { session.endedAt = time; session.exitCode = Number(end[2]); }
        }
    }
    return sessions;
}

export function sessionForCrash(evidence: Pick<CrashEvidence, 'pid' | 'createdAt'>, sessions: SteamGameSession[]): SteamGameSession | undefined {
    return sessions.findLast(session => session.pid === evidence.pid && session.startedAt <= evidence.createdAt + 2000 &&
        (session.endedAt === undefined || session.endedAt >= evidence.createdAt - 2000));
}

/** Crashes end the process within seconds, and never with exit code 0. */
export function gameContinued(createdAt: number, session: SteamGameSession | undefined): boolean {
    return session?.endedAt !== undefined && (session.exitCode === 0 || session.endedAt - createdAt >= 60_000);
}

export async function readTail(path: string, limit = MAX_LOG_BYTES): Promise<string> {
    const file = await fs.open(path, 'r');
    try {
        const size = (await file.stat()).size;
        const bytes = Buffer.alloc(Math.min(size, limit));
        const { bytesRead } = await file.read(bytes, 0, bytes.length, Math.max(0, size - bytes.length));
        return bytes.subarray(0, bytesRead).toString('utf8');
    } finally { await file.close(); }
}

export async function readSteamGameSessions(steamRoots: string[]): Promise<SteamGameSession[]> {
    const logs = await Promise.all(steamRoots.map(root => readTail(join(root, 'logs/gameprocess_log.txt')).catch(() => '')));
    return steamGameSessions(logs.join('\n')).sort((a, b) => a.startedAt - b.startedAt);
}
