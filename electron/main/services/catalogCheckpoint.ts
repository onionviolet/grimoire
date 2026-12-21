import { createRequire } from 'module';
import { dirname, join } from 'path';
import { Worker } from 'worker_threads';

/**
 * SQLite appends commits to a journal (the WAL) and now and then merges it into
 * the main file, waiting for the disk twice. Left to itself it does that inside
 * whichever commit crosses the limit, on the main thread, where a busy disk
 * froze the app for seconds during a catalog sync. This runs the merge in a
 * worker with its own connection instead. PASSIVE never blocks the app's reads
 * or writes: it merges what it can and leaves the rest for the next run.
 */
const CHECKPOINT_SCRIPT = String.raw`
const { parentPort, workerData } = require('worker_threads');
const Database = require(workerData.library);
const db = new Database(workerData.path, { fileMustExist: true, nativeBinding: workerData.binding });
try { db.pragma('wal_checkpoint(PASSIVE)'); } finally { db.close(); }
parentPort.postMessage('done');
`;

let running: Promise<boolean> | null = null;
let unavailable = false;

function run(path: string): Promise<void> {
    return new Promise((resolve, reject) => {
        // Workers cannot count on reading inside app.asar, and the package is unpacked beside it.
        const library = dirname(createRequire(import.meta.url).resolve('better-sqlite3/package.json'))
            .replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
        const worker = new Worker(CHECKPOINT_SCRIPT, {
            eval: true,
            workerData: { path, library, binding: join(library, 'build', 'Release', 'better_sqlite3.node') },
        });
        let done = false;
        worker.on('message', () => { done = true; });
        worker.on('error', reject);
        worker.on('exit', () => (done ? resolve() : reject(new Error('Checkpoint worker stopped early'))));
    });
}

/** Merge the journal in the background, one run at a time. Never throws. False
 *  means the worker cannot run here, so the caller should merge the usual way. */
export function checkpointCatalog(path: string): Promise<boolean> {
    if (unavailable) return Promise.resolve(false);
    running ??= Promise.resolve().then(() => run(path)).then(() => true, (error) => {
        unavailable = true;
        console.warn('[ModDatabase] Background checkpoint unavailable:', error);
        return false;
    }).finally(() => { running = null; });
    return running;
}

/** Resolves once no worker holds the database file open, so it can be deleted. */
export async function catalogCheckpointIdle(): Promise<void> {
    await running;
}
