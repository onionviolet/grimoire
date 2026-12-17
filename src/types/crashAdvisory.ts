/** Local diagnostic hints only. These never grant or restrict mod permissions. */
export interface CrashAdvisory {
  id: string;
  /** A script error means part of a mod stopped working. It is never a crash suspect. */
  kind: 'crash' | 'script-error';
  modId: string;
  modName: string;
  entry: string;
  error: string;
  crashedAt: number;
  gameBuild: string;
  attribution: 'recorded' | 'last-known';
  enabled: boolean;
}
