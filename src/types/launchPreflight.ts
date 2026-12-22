/**
 * What the modded launch gate found. Crash suspects come from a recorded crash
 * on the current game build and block the launch until resolved. Patch risks
 * are evidence, not a diagnosis: the mod overrides a Panorama file the latest
 * game update changed, or its copy of a `.vdata_c` lacks fields the game has.
 */
export interface LaunchCrashSuspect {
  /** Crash advisory id. Launching anyway dismisses it, unless the suspect is confirmed. */
  id: string;
  modId: string;
  modName: string;
  entry: string;
  crashedAt: number;
  gameBuild: string;
  /** `recorded`: the crash came from a launch whose mod set Grimoire captured. `last-known`: only the last observed setup is known. */
  attribution: 'recorded' | 'last-known';
  /**
   * Confirmed culprit: a recorded crash on this build, the same file content is still enabled, and its copy of the
   * crashed file is the one the game loads. Launch anyway cannot dismiss it; disable or replace the mod instead.
   */
  confirmed: boolean;
}

export interface LaunchPatchRisk {
  /** Opaque acknowledgement key: build, mod, file content, findings and load order. */
  key: string;
  modId: string;
  modName: string;
  /** Panorama files the update changed that the mod overrides or pairs with. */
  panoramaPaths: string[];
  /** `.vdata_c` entries whose copy in the mod lacks current game fields. */
  vdataPaths: string[];
  /** Files its Panorama layouts or styles load that nothing provides, where the evidence is weaker than a confirmed block. */
  missingPaths: string[];
  /** Hero models whose camera and aim attachments predate the current game. Camera breaks for that hero; startup is unaffected. */
  modelPaths?: string[];
}

/**
 * Confirmed: a Panorama layout or script that replaces a base-game file loads a
 * file that neither the current game nor any enabled mod provides. The base game
 * never does this, so Deadlock will fail to load that screen.
 */
export interface LaunchBrokenDependency {
  modId: string;
  modName: string;
  /** Compiled entry that holds the include. */
  entry: string;
  /** Compiled entry nothing provides. */
  missing: string;
  /** A disabled mod that ships the missing file, when one exists. */
  disabledSupplier?: string;
  /** Other enabled mods that ship the same file and lose to this one in load order, so this copy is the one the game loads. */
  outranks?: string[];
  /**
   * Set when nothing is missing but a style loads twice: `entry` imports `missing`
   * again although this layout already includes it, which Deadlock rejects.
   */
  doubleLoadLayout?: string;
  /**
   * Set when `missing` is a panel type, not a file: `entry` creates an element
   * of that type at this line and no game binary defines it, so the engine
   * cannot build it ("Unrecognized panel type") and the layout fails.
   */
  unknownPanelType?: { line: number };
}

/**
 * A check that could not run. Unknown is not clear: the launch stops until the
 * evidence exists, and Launch anyway cannot acknowledge it.
 */
export interface LaunchUnverified {
  /** `build-unreadable`: the game build could not be read, so no update comparison was possible.
   *  `dependencies-unreadable`: a mod's Panorama files could not be decoded, so what they load is unknown.
   *  `reader-unavailable`: vpkmerge itself does not run, so no mod's menu files or game data could be read. One finding, not one per mod.
   *  `data-check-incomplete`: the game data and hero model check for this mod did not finish or failed.
   *  `steam-install-pending`: Steam's own record says the install is not ready (files marked damaged after a crash,
   *  an update waiting or a verify or download running), so the files checked now are not the ones the game will run. */
  reason: 'hud-incomplete' | 'panels-incomplete' | 'build-unreadable' | 'dependencies-unreadable' | 'reader-unavailable' | 'data-check-incomplete' | 'steam-install-pending';
  modId?: string;
  modName?: string;
  /** The reader's own error, for `reader-unavailable`; for `steam-install-pending`, which state: `damaged`, `update` or `busy`. */
  detail?: string;
}

/** Enabled mods whose Panorama files the latest game update probably broke, for the notice shown before any launch. */
export interface PanoramaUpdateNotice {
  /** Fingerprint of the game build the findings are about. */
  build: string;
  /** Their Panorama files load something the game no longer provides, or replace files the update changed. */
  mods: { modId: string; modName: string }[];
}

export interface LaunchPreflight {
  crashSuspects: LaunchCrashSuspect[];
  patchRisks: LaunchPatchRisk[];
  brokenDependencies: LaunchBrokenDependency[];
  unverified: LaunchUnverified[];
}
