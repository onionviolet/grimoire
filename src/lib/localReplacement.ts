import type { Mod } from '../types/mod';

const stemOf = (fileName: string) => fileName.replace(/\.vpk$/i, '').trim().toLowerCase();
/** Every packed mod can carry this name, so it says nothing about which mod it is. */
const GENERIC_STEM = /^pak\d+(_dir)?$/;

/**
 * The installed local mod a new file looks like a newer version of, or null.
 * Only a single clear match is offered, because accepting it deletes that mod.
 * Downloads, Global mods, merges and multi-file mods have their own flows.
 */
export function findReplaceableLocalMod(mods: readonly Mod[], name: string, fileName: string): Mod | null {
  const wantedName = name.trim().toLowerCase();
  const wantedStem = stemOf(fileName);
  const groupSizes = new Map<string, number>();
  for (const mod of mods) {
    if (mod.localGroupId) groupSizes.set(mod.localGroupId, (groupSizes.get(mod.localGroupId) ?? 0) + 1);
  }
  const matches = mods.filter((mod) =>
    mod.localImport && !mod.gameBananaId && !mod.priorityMod && !mod.merged &&
    !mod.lockerCosmetics && !mod.lockerSounds && !mod.foundryBuild &&
    (!mod.localGroupId || groupSizes.get(mod.localGroupId) === 1) &&
    ((wantedName !== '' && mod.name.trim().toLowerCase() === wantedName) ||
      (!GENERIC_STEM.test(wantedStem) && !!mod.sourceFileName && stemOf(mod.sourceFileName) === wantedStem))
  );
  return matches.length === 1 ? matches[0] : null;
}
