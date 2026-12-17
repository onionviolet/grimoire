import { entryInstalledAt, entryName, entrySize, isEntryEnabled, type ModEntry } from './modEntries';

export interface InstalledTableSort {
  key: 'enabled' | 'name' | 'size' | 'installed';
  descending: boolean;
}

/** Column sort for the Installed table. Null keeps the order given: load order, then mods that are off. */
export function sortInstalledTable(entries: readonly ModEntry[], sort: InstalledTableSort | null): ModEntry[] {
  if (!sort) return [...entries];
  const compare = (left: ModEntry, right: ModEntry): number => {
    switch (sort.key) {
      case 'enabled': return Number(isEntryEnabled(right)) - Number(isEntryEnabled(left));
      case 'size': return entrySize(left) - entrySize(right);
      case 'installed': return entryInstalledAt(left).localeCompare(entryInstalledAt(right));
      case 'name': return entryName(left).localeCompare(entryName(right), undefined, { sensitivity: 'base' });
    }
  };
  // Array.sort is stable, so equal rows keep the incoming order in both directions.
  return [...entries].sort((left, right) => (sort.descending ? -1 : 1) * compare(left, right));
}
