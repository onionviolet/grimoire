/** Local recovery points describe installed bytes, never portable downloads. */
export interface ProfileRecoverySummary {
  id: string;
  createdAt: string;
  profileName: string;
  modCount: number;
  enabledCount: number;
  retainedBytes?: boolean;
  includesLocker?: boolean;
  purpose?: 'isolation';
  version?: 1 | 2 | 3;
}
export interface ProfileRecoveryIssue {
  name: string;
  reason: 'missing' | 'changed' | 'ambiguous' | 'chat-wheel-bound';
}
export interface ProfileRecoveryPreview {
  point: ProfileRecoverySummary;
  issues: ProfileRecoveryIssue[];
  canRestore: boolean;
  reviewToken: string;
  disableCount: number;
  recoverCount?: number;
}

export interface InterruptedRecovery {
  createdAt: string;
  fileCount: number;
  canRecover: boolean;
  reviewToken: string;
}
