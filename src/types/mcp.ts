export interface McpStatus {
    state: 'disabled' | 'ready' | 'unavailable';
}

export type McpConfigFormat = 'codex' | 'json';

export interface RepairPreview {
    id: string;
    fromMcp: boolean;
    name: string;
    location: string;
    changes: Array<{
        entry: string;
        fixes: Array<Pick<import('../lib/modCompatibility').CompatibilityFinding, 'kind' | 'changes'>>;
        winner?: string;
    }>;
    sound?: { before?: string; after: string; gainDb?: number };
}

export type RepairStatus = 'pending' | 'applying' | 'applied' | 'declined' | 'expired' | 'failed' | 'unknown';
