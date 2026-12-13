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
  /** Opaque acknowledgement key: build, mod and mod size. */
  key: string;
  modId: string;
  modName: string;
  /** Panorama files the update changed that the mod overrides or pairs with. */
  panoramaPaths: string[];
  /** `.vdata_c` entries whose copy in the mod lacks current game fields. */
  vdataPaths: string[];
}

export interface LaunchPreflight {
  crashSuspects: LaunchCrashSuspect[];
  patchRisks: LaunchPatchRisk[];
}
