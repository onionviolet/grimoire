import { describe, expect, it } from 'vitest';
import { isModOutdated, modContentDate, MOD_SAFETY_CUTOFF } from './gamebanana';

describe('modContentDate', () => {
  const old = MOD_SAFETY_CUTOFF - 1000;
  const recent = MOD_SAFETY_CUTOFF + 1000;

  it('keeps an old mod outdated after only its page was edited', () => {
    expect(isModOutdated(modContentDate({ dateModified: recent, dateUpdated: old }))).toBe(true);
  });
  it('clears the warning once the author posts an update', () => {
    expect(isModOutdated(modContentDate({ dateModified: recent, dateUpdated: recent }))).toBe(false);
  });
  it('falls back to the page date for rows cached before the field existed', () => {
    expect(modContentDate({ dateModified: recent })).toBe(recent);
  });
});
