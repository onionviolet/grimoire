import type { Mod } from '../types/mod';

export type SourceGroup =
  | { kind: 'single'; mod: Mod; key: string }
  | {
      kind: 'variants';
      modName: string;
      variants: Mod[];
      key: string;
    };

/**
 * Group sources by GameBanana submission id so variants of the same mod
 * share a picker. Local mods (no gameBananaId) and singleton GB mods
 * stay as `single` entries: there's nothing to pick.
 */
export function buildSourceGroups(sources: Mod[]): SourceGroup[] {
  const byGb = new Map<string, Mod[]>();
  const singles: Mod[] = [];
  for (const m of sources) {
    if (typeof m.gameBananaId === 'number' && m.gameBananaId > 0) {
      const key = `${m.sourceSection ?? 'Mod'}:${m.gameBananaId}`;
      const arr = byGb.get(key) ?? [];
      arr.push(m);
      byGb.set(key, arr);
    } else {
      singles.push(m);
    }
  }
  for (const [gb, variants] of Array.from(byGb.entries())) {
    if (variants.length === 1) {
      singles.push(variants[0]);
      byGb.delete(gb);
    }
  }

  const groups: SourceGroup[] = [];
  for (const m of singles) {
    groups.push({ kind: 'single', mod: m, key: `single:${m.id}` });
  }
  for (const [gameBananaId, variants] of byGb) {
    variants.sort((a, b) => a.priority - b.priority);
    groups.push({
      kind: 'variants',
      // Use the first variant's display name: they all came from the same
      // GameBanana submission so the mod name is identical.
      modName: variants[0].name,
      variants,
      key: `gb:${gameBananaId}`,
    });
  }
  // Sort groups so the rendered order is stable across re-renders. Use the
  // primary variant's priority for groups, the mod's priority for singles.
  groups.sort((a, b) => primaryPriority(a) - primaryPriority(b));
  return groups;
}

function primaryPriority(group: SourceGroup): number {
  if (group.kind === 'single') return group.mod.priority;
  // First enabled variant wins, else first by priority.
  const firstEnabled = group.variants.find((v) => v.enabled);
  return (firstEnabled ?? group.variants[0]).priority;
}

export interface MergeDraft { key: string; ids: string[] }

export function mergeSelectionKey(sources: Mod[]) {
  return JSON.stringify(sources.map(m => JSON.stringify([
    m.id, m.size, m.installedAt, m.sha256, m.enabled, m.sourceSection, m.gameBananaId, m.gameBananaFileId,
  ])).sort());
}

export function initialPicks(groups: SourceGroup[], sources: Mod[], draft?: MergeDraft): Record<string, string[]> {
  const prior = draft?.key === mergeSelectionKey(sources) ? new Set(draft.ids) : undefined;
  const picks: Record<string, string[]> = {};
  for (const g of groups) {
    if (g.kind !== 'variants') continue;
    const picked = g.variants.filter(v => prior ? prior.has(v.id) : v.enabled);
    picks[g.key] = picked.length ? picked.map(v => v.id) : [defaultVariantForGroup(g).id];
  }
  return picks;
}

export function defaultVariantForGroup(group: Extract<SourceGroup, { kind: 'variants' }>): Mod {
  return group.variants.find((v) => v.enabled) ?? group.variants[0];
}

export function resolveEffectiveSources(groups: SourceGroup[], picks: Record<string, string[]>): Mod[] {
  const out: Mod[] = [];
  for (const g of groups) {
    if (g.kind === 'single') {
      out.push(g.mod);
    } else {
      const pickedIds = new Set(picks[g.key] ?? [defaultVariantForGroup(g).id]);
      const picked = g.variants.filter((v) => pickedIds.has(v.id));
      out.push(...(picked.length > 0 ? picked : [defaultVariantForGroup(g)]));
    }
  }
  return out;
}
