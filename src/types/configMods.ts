/** A downloaded config mod: loose .cfg files kept in userData until turned on. */
export interface ConfigMod {
  id: string;
  name: string;
  files: string[];
  /** Files from the same download that Grimoire does not install. */
  skipped: string[];
  installedAt: string;
  active: boolean;
  gameBananaId?: number;
  gameBananaFileId?: number;
}

export interface ConfigModFile {
  name: string;
  content: string;
  /** True when another copy already sits in the game's cfg folder. autoexec.cfg is merged, so never true for it. */
  replaces: boolean;
}

export interface ConfigModsResult {
  mods: ConfigMod[];
  /** Files left in the game folder because they changed after the mod was turned on. */
  kept: string[];
}
