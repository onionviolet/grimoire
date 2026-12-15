import type { SetupTestSnapshot } from '../types/setupTestHistory';

/** Match identical content before checking for changed versions at a slot.
 * Consume each instance once, including two installs of the same file. */
export function compareSetups(previous: SetupTestSnapshot, current: SetupTestSnapshot) {
  const old = [...previous.mods];
  const added: string[] = [];
  const moved: string[] = [];
  const changed: string[] = [];
  const remaining = current.mods.filter(mod => {
    const same = old.findIndex(item => item.sha256 === mod.sha256 && item.placement === mod.placement && item.priority === mod.priority);
    if (same < 0) return true;
    old.splice(same, 1);
    return false;
  });
  for (const mod of remaining.filter(mod => {
    const index = old.findIndex(item => item.sha256 === mod.sha256);
    if (index < 0) return true;
    const [item] = old.splice(index, 1);
    moved.push(`${mod.name} (${item.placement ?? item.priority} → ${mod.placement ?? mod.priority})`);
    return false;
  })) {
    const index = old.findIndex(item => item.name === mod.name || (!!mod.placement && item.placement === mod.placement));
    if (index < 0) added.push(mod.name);
    else {
      const [item] = old.splice(index, 1);
      changed.push(item.name === mod.name ? mod.name : `${item.name} → ${mod.name}`);
    }
  }
  return { added, moved, changed, removed: old.map(mod => mod.name),
    build: previous.baseFingerprint !== current.baseFingerprint,
    config: previous.configHash && previous.configHash !== current.configHash,
    locker: previous.lockerHash && previous.lockerHash !== current.lockerHash,
    legacy: !previous.configHash || !previous.lockerHash };
}
