export type HealthIssueCode =
  | 'path-invalid' | 'gameinfo-missing' | 'gameinfo-unreadable' | 'gameinfo-unwritable'
  | 'search-paths-missing' | 'search-paths-stale' | 'boot-paths-missing' | 'language-paths-missing'
  | 'folder-unreadable' | 'vpk-invalid' | 'vpk-tree-invalid'
  | 'metadata-unreadable' | 'metadata-missing-file' | 'metadata-missing-entry'
  | 'metadata-ambiguous' | 'disk-low' | 'disk-unavailable';

export interface HealthIssue {
  code: HealthIssueCode;
  severity: 'blocking' | 'warning';
  target: 'settings' | 'config' | 'installed';
  /** Exact local mod name when available, otherwise its filename or metadata key. */
  modName?: string;
  fileName?: string;
  /** A filesystem-relative location, never raw errno text or a secret. */
  location?: string;
  format?: string;
}

export interface InstallationHealthReport {
  scannedAt: string;
  pathState: 'unset' | 'invalid' | 'ready';
  gamePath: string | null;
  gameinfo: { readable: boolean; writable: boolean; configured: boolean };
  mods: { checked: number; enabled: number; dormant?: number; disabled: number };
  disk: { freeBytes: number; totalBytes: number } | null;
  issues: HealthIssue[];
}

export interface CompatibilityModEvidence {
  id: string;
  name: string;
  enabled: boolean;
  status: 'review' | 'no-missing-paths' | 'unreadable';
  sensitiveCount: number;
  missingCount: number;
  missingPaths: string[];
  changedPaths?: string[];
  relatedPaths?: string[];
}
export interface CompatibilityReview {
  reviewedAt: string;
  baseFingerprint: string;
  patchBaseline?: boolean;
  mods: CompatibilityModEvidence[];
}
export interface ModIsolationSession {
  id: string;
  recoveryPointId: string;
  createdAt: string;
  phase: 'baseline-ready' | 'baseline-testing' | 'ready' | 'testing' | 'complete' | 'inconclusive';
  candidates: Array<{ id: string; name: string }>;
  testIds: string[];
  steps: number;
  reviewToken: string;
  restoreReviewToken?: string;
  strategy?: 'delta';
  trialKind?: 'original' | 'subset' | 'complement';
  partitionCount?: number;
  trialIndex?: number;
  interactingSet?: boolean;
}
