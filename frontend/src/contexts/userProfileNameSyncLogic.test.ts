import { describe, it, expect } from 'vitest';
import { profileNameToMirror } from './userProfileNameSyncLogic';

describe('profileNameToMirror (#891)', () => {
  it('returns the trimmed Auth name when it differs from the profile name', () => {
    expect(profileNameToMirror(' Nico Lovejoy ', 'Nicholas Lovejoy')).toBe('Nico Lovejoy');
  });
  it('returns null when the names are equal', () => {
    expect(profileNameToMirror('Nico', 'Nico')).toBeNull();
  });
  it('returns null for an empty, whitespace or missing Auth name', () => {
    expect(profileNameToMirror('', 'Nico')).toBeNull();
    expect(profileNameToMirror('   ', 'Nico')).toBeNull();
    expect(profileNameToMirror(null, 'Nico')).toBeNull();
    expect(profileNameToMirror(undefined, 'Nico')).toBeNull();
  });
  it('returns the Auth name when the profile has none', () => {
    expect(profileNameToMirror('Nico', undefined)).toBe('Nico');
  });
  it('ignores a whitespace-only difference', () => {
    expect(profileNameToMirror(' Nico ', 'Nico')).toBeNull();
  });
});
