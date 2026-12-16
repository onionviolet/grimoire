export interface McpStatus {
    state: 'disabled' | 'ready' | 'unavailable';
}

export type McpConfigFormat = 'codex' | 'json';
