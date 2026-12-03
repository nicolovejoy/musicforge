// Ruled 2026-11-21: the fetch of the catalog owner's charts waits for the
// consent gate. "Past the gate" is only known once a profile has loaded, so
// the fetch also waits while the profile is loading and through onboarding.
import { describe, it, expect } from 'vitest';
import { deviceLibraryFetchAllowed } from './consentGateLogic';

describe('deviceLibraryFetchAllowed', () => {
  const past = { signedIn: true, profileLoading: false, hasProfile: true, need: 'none' as const };

  it('allows the fetch for a signed-in account with a loaded profile past the gate', () => {
    expect(deviceLibraryFetchAllowed(past)).toBe(true);
  });

  it('waits at the gate, for a first agreement and for a renewal', () => {
    expect(deviceLibraryFetchAllowed({ ...past, need: 'first' })).toBe(false);
    expect(deviceLibraryFetchAllowed({ ...past, need: 'renew' })).toBe(false);
  });

  it('waits while the profile is loading, when the need still reads none', () => {
    expect(deviceLibraryFetchAllowed({ ...past, profileLoading: true, hasProfile: false })).toBe(false);
  });

  it('waits through onboarding, before a profile exists', () => {
    expect(deviceLibraryFetchAllowed({ ...past, hasProfile: false })).toBe(false);
  });

  it('is off signed out', () => {
    expect(deviceLibraryFetchAllowed({ ...past, signedIn: false, hasProfile: false })).toBe(false);
  });
});
