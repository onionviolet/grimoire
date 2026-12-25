export interface RepairPreview {
    key: string;
    providers: string[];
    keep: string[];
    restore: string[];
    conflicts: string[];
    missing: string[];
    dependencies: number; resolved: string[];
    historical: boolean;
    incomplete: boolean;
}
export interface PatchDashboard {
    automatic: boolean;
    busy: boolean;
    failed: boolean;
    report?: {
        sha: string; from: string; checked: string;
        build: string;
        local: string;
        aligned: boolean;
        truncated: boolean;
        files: string[];
        link: string;
        inventory: {
            snapshot: {build:string; count:number; bytes:number; previous?:string};
            previews: RepairPreview[];
            unreadable: string[];
            affected: {key:string;mod:string;wins:boolean}[];
        };
    };
}
