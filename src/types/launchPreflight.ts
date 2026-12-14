/**
 * What the modded launch gate found. Crash suspects come from a recorded crash
 * on the current game build and block the launch until resolved. Patch risks
 * are evidence, not a diagnosis: the mod overrides a Panorama file the latest
 * game update changed, or its copy of a `.vdata_c` lacks fields the game has.
 */
export interface LaunchCrashSuspect {
  /** Crash advisory id. Launching anyway dismisses it. */
  id: string;
  modId: string;
  modName: string;
  entry: string;
  crashedAt: number;
  gameBuild: string;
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
}

/**
 * A check that could not run. Unknown is not clear: the launch stops until the
 * evidence exists, and Launch anyway cannot acknowledge it.
 */
export interface LaunchUnverified {
  /** `build-unreadable`: the game build could not be read, so no update comparison was possible. */
  reason: 'build-unreadable';
}

export interface LaunchPreflight {
  crashSuspects: LaunchCrashSuspect[];
  patchRisks: LaunchPatchRisk[];
  unverified: LaunchUnverified[];
}
