import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

export interface FilterEngineJob {
    filters: string;
    resources: string;
    cachePath: string | null;
}

/** Parsing the full lists takes over half a second, so it runs off the main thread. */
export function buildFilterEngineInWorker(job: FilterEngineJob): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(join(__dirname, 'browserFilterEngineWorker.js'));
        const timer = setTimeout(() => finish(new Error('Filter engine build timed out.')), 30_000);
        function finish(result: Uint8Array | Error): void {
            clearTimeout(timer);
            void worker.terminate();
            if (result instanceof Error) reject(result);
            else resolve(result);
        }
        worker.once('message', (message: unknown) =>
            finish(message instanceof Uint8Array ? message : new Error('Invalid filter engine result.')));
        worker.once('error', finish);
        worker.once('exit', (code) => finish(new Error(`Filter engine worker exited before completing (${code}).`)));
        worker.postMessage(job);
    });
}
