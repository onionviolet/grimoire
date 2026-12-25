import type { PoseResult } from '../../../src/types/skinDoctor';
import type { BackgroundForge } from './skinDoctor';

type Candidate = {
    passes: number;
    report: PoseResult;
    artifact: Parameters<BackgroundForge['capture']>;
};
type Row = NonNullable<NonNullable<PoseResult['review']>['rows']>[number];

function rows(report: PoseResult) {
    const list = report.review?.rows;
    if (!list?.length || list.length !== report.clips || list.some(r => !Number.isFinite(r.peaks.stretchedEdges))) {
        throw new Error('incomplete review');
    }
    return list;
}

function stats(list: Row[]) {
    return {
        flags: list.reduce((n, r) => n + r.flags.length, 0),
        worst: Math.max(...list.map(r => r.peaks.stretchedEdges)),
        total: list.reduce((n, r) => n + r.peaks.stretchedEdges, 0),
    };
}

// Compare like-for-like coverage. Reject new alerts and contact regressions.
export function improvesFit(base: PoseResult, next: PoseResult, importedBody = false) {
    const before = rows(base);
    const after = rows(next);
    if (before.length !== after.length || (base.review?.independent !== 'unavailable'
        && next.review?.independent === 'unavailable')) return false;
    // An imported silhouette can change slightly when a strained seam closes.
    // For clean repairs allow 2 percentage points of span and 1 mm of foot variation.
    const cleared = importedBody && before.some(r => r.flags.length) && after.every(r => !r.flags.length);
    for (const a of before) {
        const b = after.find(r => r.clip === a.clip);
        if (!b || b.flags.some(flag => !a.flags.includes(flag))) return false;
        for (const key of ['gripCm','floorCm','slideCm','torsoPct','spanPct','stretchPct']) {
            const margin = cleared && key === 'spanPct' ? 2 :
                cleared && (key === 'slideCm' || key === 'floorCm') ? 0.1 : 0.01;
            if (a.peaks[key] !== undefined && !(b.peaks[key] <= a.peaks[key] + margin)) return false;
        }
    }
    const a = stats(before), b = stats(after);
    return b.flags <= a.flags && b.worst <= a.worst && b.total < a.total;
}

export async function autoFit(io: BackgroundForge, run: (trial: BackgroundForge) => Promise<PoseResult>, importedBody = false) {
    let best: Candidate | undefined;
    const trials: NonNullable<PoseResult['autoFit']>['trials'] = [];
    for (const passes of [0, 3, 12]) {
        if (!io.current()) throw new Error('changed');
        let artifact: Candidate['artifact'] | undefined;
        const capture: BackgroundForge['capture'] = async (...args) => {
            artifact = args;
            return 'candidate';
        };
        const report = await run({ ...io, passes, capture });
        if (!artifact) throw new Error('missing model');
        const summary = stats(rows(report));
        trials.push({ passes, ...summary, image: report.review?.image });
        if (!best || improvesFit(best.report, report, importedBody)) best = { passes, report, artifact };
        if (summary.total === 0 && summary.flags === 0) break;
    }
    if (!best || !io.current()) throw new Error('changed');
    const path = await io.capture(...best.artifact);
    return { ...best.report, path, autoFit: { selected: best.passes, trials } };
}
