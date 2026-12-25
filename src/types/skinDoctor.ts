import { z } from 'zod';
import { skinEditSourceSchema } from '../lib/skinEditSchema';

export const poseActions = ['status', 'install', 'export', 'undo', 'rebuild', 'template', 'fit', 'modelStatus', 'modelExport', 'modelInstall', 'modelUndo'] as const;
export const jointName = z.string().regex(/^(spine_[0-3]|(?:clavicle|hand|arm_upper|arm_lower|leg_upper|leg_lower|ankle)_[LR])$/);
export const correctionList = z.array(z.object({
    joint: z.union([jointName, z.literal('head')]), degrees: z.number().positive().max(15),
}).strict()).max(18);
export type Correction = z.infer<typeof correctionList>[number];
export const poseRequest = skinEditSourceSchema.extend({
    action: z.enum(poseActions),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    clip: z.string().min(1).max(160),
    degrees: z.number().finite().min(0).max(15),
    expected: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    peak: z.number().finite().min(0).max(180),
    part: z.enum(['body', 'gun', 'both']).optional(),
    nativeMaterials: z.boolean().optional(),
    joint: jointName.optional(),
    also: correctionList.optional(),
}).strict();
export type PoseRequest = z.infer<typeof poseRequest>;
export interface PoseResult {
    state: 'ready' | 'installed' | 'updated' | 'conflict' | 'unsupported' | 'cancelled' | 'exported' | 'undone' | 'stale' | 'validated';
    hash?: string;
    degrees?: number;
    joint?: string;
    also?: Correction[];
    path?: string;
    peak?: number;
    corrected?: number;
    frames?: number;
    verified?: { joint: string; before: number; after: number }[];
    stockPeak?: number;
    difference?: number;
    triangles?: number;
    materials?: number;
    atlas?: number;
    weighted?: number;
    attachments?: number;
    clips?: number;
    autoFit?: {
        selected: number;
        trials: { passes: number; flags: number; worst: number; total: number; image?: string }[];
    };
    review?: {
        independent: 'unavailable' | { bones: number; vertices: number; meshes: number };
        image?: string;
        failedAt?: string;
        rows?: { clip: string; frame: number; flags: string[]; peaks: Record<string, number>; stretchedRegions: string[] }[];
    };
}
