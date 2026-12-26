import { z } from 'zod';
import { skinEditSourceSchema } from '../lib/skinEditSchema';

import { z as v4 } from 'zod/v4';
export const motionOutfit = v4.strictObject({
    socket: v4.enum(['none','belt','ear']),
    tint: v4.string().regex(/^#[a-fA-F0-9]{6}$/),
    trigger: v4.enum(['off','steady','speed','health','pulse']),
});
export type MotionOutfit = v4.infer<typeof motionOutfit>;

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
    replacement?: { name: string; part: 'body' | 'gun' | 'both'; thumbnailUrl?: string; nsfw?: boolean };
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
    physics?: { hair: number; moved: number; lod: number };
    autoFit?: {
        selected: number;
        trials: { passes: number; flags: number; worst: number; total: number; image?: string }[];
    };
    review?: {
        independent: 'unavailable' | { bones: number; vertices: number; meshes: number };
        image?: string;
        images?: string[];
        skipped?: string[];
        failedAt?: string;
        rows?: { clip: string; frame: number; flags: string[]; peaks: Record<string, number>; stretchedRegions: string[] }[];
    };
}

export type ForgeScore = { hero: string; score: number; measured: number; weakest: number };
export type CreatureSlots = Record<'body'|'pet'|'portrait'|'effects'|'sound',string>;
export type CreatureSource = { id:string; name:string; slots:(keyof CreatureSlots)[] };
export type CreatureRequest = {action:'creature';hero:'Rem'|'Calico'|'Pocket';target:'pet'|'body';
    mode:'list'|'preview'|'export'|'library'|'check';slots:CreatureSlots;repair:boolean;gravity?:'normal'|'light'|'heavy';name?:string};
export const forgePieces = ['Forge_belt','Forge_pendant','Forge_ear_L','Forge_ear_R','Forge_halo'] as const;
export type ForgePiece = typeof forgePieces[number];
const cm = v4.number().min(-50).max(50);
export const gearEdits = v4.array(v4.strictObject({
    piece:v4.enum(forgePieces), x:cm, y:cm, z:cm, angle:v4.number().min(-180).max(180), size:v4.number().min(25).max(300),
})).max(5);
export type Gear = 'belt'|'earrings'|'pendant'|'halo';
export type ForgeSource = {
    url: string;
    /** Local PNG preview for this exact Skowt link, shared across variants. */
    reference?: string;
    provider: 'skowt' | 'vroidHub' | 'vroidStudio' | 'sketchfab' | 'quaternius' | 'other';
};
export interface SkowtDetails {
    bones: number;
    vertices: number;
    heightM: number;
    animations: { name: string; seconds: number; loop: boolean }[];
    props: { label: string; windows: { clip: string; start: number; end: number }[] }[];
}

type FitScores = { front: number; side: number; mean: number; check?: number | null };
export interface ReferenceFit {
    attachments?: { parts: number; samples: number; before: number; after: number; maxChange: number };
    images?: Partial<Record<'front' | 'side' | 'check', [string, string]>>;
    improved: boolean;
    before: FitScores;
    after: FitScores;
    iterations: number;
    vertices: number;
    triangles: number;
}

export type ForgeRequest =
    | { action: 'referenceFit'; file: string; front: string; side: string; check?: string }
    | { action: 'referenceImage' | 'cancelReferenceFit' | 'starterRig' }
    | { action: 'bakeMotion'; file: string; text: string }
    | { action: 'exportModel'; file: string }
    | { action: 'inspectSkowt'; assetId: string }
    | { action: 'sources'; file?: string }
    | { action: 'addSource' | 'removeSource' | 'attachReference' | 'removeReference'; file?: string; url: string }
    | { action: 'openSource'; url: string }
    | {action:'port';hero:string;modId?:string;file?:string;port:{pieces:Gear[];color:string;transfer:boolean;strength:number;regions?:{material:string;family:'hair'|'cloth'|'trim'}[]}}
    | {action:'adjust';file:string;label:string;edits:v4.infer<typeof gearEdits>}
    | CreatureRequest
    | { action: 'rank'; file: string; heroes: string[] }
    | { action: 'pack'; id: string; sha256: string; png: string; motion: import('../lib/forgePhysics').Motion }
    | { action: 'tint'; file: string; label?: string; material: number; color: string }
    | { action: 'files' }
    | { action: 'preview'; file: string }
    | { action: 'import' }
    | { action: 'gameBananaFiles'; modId: number }
    | { action: 'importGameBanana'; modId: number; fileId: number }
    | { action: 'portrait'; png: string }
    | { action: 'stage'; outfit?: MotionOutfit; match?: boolean; nativeRig?: boolean; file?: string; hero: string; modId: string; weaponModId?: string; autoFit: boolean; nativeMaterials: boolean }
    | { action: 'batch'; hero: string; modIds: string[] }
    | { action: 'install'; id: string; sha256: string; expected: string | null }
    | { action: 'review'; image: string };
export interface ForgeResult {
    comparisonPng?: string;
    baked?: string;
    exported?: string;
    referenceFit?: ReferenceFit;
    referenceImage?: string;
    skowt?: SkowtDetails;
    sources?: ForgeSource[];
    gameBananaFiles?: { id: number; fileName: string }[];
    imported?: string[];
    canceled?: boolean;
    families?: Record<string, string>;
    port?: {changed:number;preserved:number;controls:number};
    catalog?: CreatureSource[];
    weightedEars?: number;
    tuned?: number;
    outfit?: {score:number; disabled:string[]; conflicts:string[]; masked:string[]; unchecked:boolean};
    scores?: ForgeScore[];
    skipped?: string[];
    saved?: boolean;
    files?: string[];
    file?: string;
    bytes?: Uint8Array;
    id?: string;
    sha256?: string;
    output?: string;
    report?: PoseResult;
    status?: PoseResult;
    installedHash?: string;
    batch?: { modId: string; flags?: number; review?: PoseResult['review']; error?: string }[];
}
