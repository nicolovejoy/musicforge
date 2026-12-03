import { describe, it, expect } from 'vitest';
import { SIGN_IN_COPY, signInErrorMessage, providerFromRedirectResult } from './signInFlowLogic';

function firebaseError(code: string): Error & { code: string } {
  return Object.assign(new Error(`Firebase: Error (${code}).`), { code });
}

describe('signInErrorMessage (#372 ruling 4)', () => {
  it('gives auth/user-cancelled the did-not-finish sentence', () => {
    expect(signInErrorMessage(firebaseError('auth/user-cancelled'))).toBe(SIGN_IN_COPY.didNotFinish);
  });

  it('gives auth/popup-closed-by-user the same sentence', () => {
    expect(signInErrorMessage(firebaseError('auth/popup-closed-by-user'))).toBe(SIGN_IN_COPY.didNotFinish);
  });

  it('keeps every other message as it is', () => {
    expect(signInErrorMessage(firebaseError('auth/network-request-failed'))).toBe(
      'Firebase: Error (auth/network-request-failed).',
    );
    expect(signInErrorMessage(new Error('wrong password'))).toBe('wrong password');
  });

  it('falls back to the generic line for a non-Error throw', () => {
    expect(signInErrorMessage('nope')).toBe(SIGN_IN_COPY.failed);
    expect(signInErrorMessage(undefined)).toBe(SIGN_IN_COPY.failed);
  });

  it('reads the copy once', () => {
    expect(SIGN_IN_COPY.didNotFinish).toBe("Sign-in didn't finish. Try again.");
  });
});

describe('providerFromRedirectResult (#372 ruling 3)', () => {
  it('maps the IdP ids the app signs in with', () => {
    expect(providerFromRedirectResult('google.com')).toBe('google');
    expect(providerFromRedirectResult('apple.com')).toBe('apple');
  });

  it('is null for anything else', () => {
    expect(providerFromRedirectResult(null)).toBeNull();
    expect(providerFromRedirectResult('password')).toBeNull();
    expect(providerFromRedirectResult('github.com')).toBeNull();
  });
});
