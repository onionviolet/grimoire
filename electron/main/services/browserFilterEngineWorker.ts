import { renameSync, writeFileSync } from 'node:fs';
import { parentPort } from 'node:worker_threads';
// The build resolves this to the plain engine package: a worker cannot import 'electron'.
import { FiltersEngine } from '@ghostery/adblocker-electron';
import type { FilterEngineJob } from './browserFilterEngine';

parentPort?.once('message', (job: FilterEngineJob) => {
    const engine = FiltersEngine.parse(job.filters);
    engine.updateResources(job.resources, '' + job.resources.length);
    const bytes = engine.serialize();
    if (job.cachePath) {
        // The cache only saves time on the next start, so failing to write it is not an error.
        try {
            writeFileSync(`${job.cachePath}.tmp`, bytes);
            renameSync(`${job.cachePath}.tmp`, job.cachePath);
        } catch (error) {
            console.warn('[Adblocker] Failed to cache serialized engine:', error);
        }
    }
    parentPort?.postMessage(bytes);
});
