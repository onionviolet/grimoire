export type SetupResult = 'works' | 'crashes' | 'startup' | 'gameplay' | 'shutdown';

export interface SetupTestSnapshot {
  reviewToken: string;
  installationKey: string;
  baseFingerprint: string;
  modCount: number;
  configHash?: string;
  lockerHash?: string;
  managedFileCount?: number;
  mods: Array<{ name: string; sha256: string; priority: number; placement?: string }>;
}

export interface SetupTestRecord extends SetupTestSnapshot {
  id: string;
  testedAt: string;
  result: SetupResult;
  note: string;
}

export interface SetupTestHistory {
  current: SetupTestSnapshot;
  records: Array<SetupTestRecord & { current: boolean; sameBuild: boolean }>;
}
