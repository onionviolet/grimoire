import { z } from 'zod';
import { skinEditSourceSchema } from '../lib/skinEditSchema';

export const poseActions = ['status', 'install', 'export', 'undo', 'rebuild', 'template', 'fit', 'modelStatus', 'modelExport', 'modelInstall', 'modelUndo'] as const;
export const poseRequest = skinEditSourceSchema.extend({
    action: z.enum(poseActions),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    clip: z.string().min(1).max(160),
    degrees: z.number().finite().min(0).max(15),
    expected: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    peak: z.number().finite().min(0).max(90),
    part: z.enum(['body', 'gun']).optional(),
}).strict();
export type PoseRequest = z.infer<typeof poseRequest>;
export interface PoseResult {
    state: 'ready' | 'installed' | 'updated' | 'conflict' | 'unsupported' | 'cancelled' | 'exported' | 'undone' | 'stale' | 'validated';
    hash?: string;
    degrees?: number;
    path?: string;
    peak?: number;
    corrected?: number;
    frames?: number;
    stockPeak?: number;
    difference?: number;
    triangles?: number;
    materials?: number;
    atlas?: number;
    weighted?: number;
    attachments?: number;
    clips?: number;
}
