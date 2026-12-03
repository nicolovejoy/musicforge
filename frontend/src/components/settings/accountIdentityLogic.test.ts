import { describe, expect, it } from 'vitest';
import { accountIdentity, isAppleRelayEmail } from './accountIdentityLogic';
import { identityLine } from './settingsPageLogic';

const RELAY = 'x7q2abc9de@privaterelay.appleid.com';

describe('isAppleRelayEmail (#628)', () => {
  it('is true for an Apple private-relay address, any case, trimmed', () => {
    expect(isAppleRelayEmail(RELAY)).toBe(true);
    expect(isAppleRelayEmail('  X7Q2@PrivateRelay.AppleID.com ')).toBe(true);
  });

  it('is false for a normal address, an empty one, and none', () => {
    expect(isAppleRelayEmail('someone@example.com')).toBe(false);
    expect(isAppleRelayEmail('me@appleid.com')).toBe(false);
    expect(isAppleRelayEmail('')).toBe(false);
    expect(isAppleRelayEmail(null)).toBe(false);
    expect(isAppleRelayEmail(undefined)).toBe(false);
  });
});

describe('accountIdentity (#628)', () => {
  it('leads a relay account with the display name and says "Signed in with Apple"', () => {
    expect(accountIdentity({ displayName: 'Eric', email: RELAY })).toEqual({
      primary: 'Eric',
      secondary: 'Signed in with Apple',
    });
  });

  it('falls back to "Apple user" when a relay account has no display name', () => {
    expect(accountIdentity({ displayName: null, email: RELAY })).toEqual({
      primary: 'Apple user',
      secondary: 'Signed in with Apple',
    });
    expect(accountIdentity({ displayName: '  ', email: RELAY }).primary).toBe('Apple user');
  });

  it('shows a normal account as name over email, unchanged', () => {
    expect(accountIdentity({ displayName: 'Nico', email: 'second@example.com' })).toEqual({
      primary: 'Nico',
      secondary: 'second@example.com',
    });
  });

  it('uses the email once as the primary line when there is no name', () => {
    expect(accountIdentity({ displayName: null, email: 'second@example.com' })).toEqual({
      primary: 'second@example.com',
      secondary: null,
    });
  });

  it('reads "Unknown" with an empty email and no name, and the name alone with an empty email', () => {
    expect(accountIdentity({ displayName: null, email: '' })).toEqual({ primary: 'Unknown', secondary: null });
    expect(accountIdentity({ displayName: 'Nico', email: '' })).toEqual({ primary: 'Nico', secondary: null });
    expect(accountIdentity(null)).toEqual({ primary: 'Unknown', secondary: null });
  });
});

describe('identityLine with a relay address (#628)', () => {
  it('never carries the relay string', () => {
    expect(identityLine({ displayName: 'Eric', email: RELAY })).toBe('Eric · Signed in with Apple');
    expect(identityLine({ displayName: null, email: RELAY })).toBe('Apple user · Signed in with Apple');
  });

  it('is unchanged for a normal account', () => {
    expect(identityLine({ displayName: 'Nico', email: 'second@example.com' })).toBe('Nico · second@example.com');
    expect(identityLine({ displayName: null, email: '' })).toBe('');
  });
});
