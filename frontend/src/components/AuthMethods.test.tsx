// @vitest-environment happy-dom
//
// #372 ruling 4: the two "the user backed out" codes get one sentence from
// SIGN_IN_COPY; every other failure keeps its message. The redirect error
// the context holds after a round trip shows on the same line.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { AuthMethods } from './AuthMethods';
import { SIGN_IN_COPY } from './signInFlowLogic';

const authState = {
  signInWithGoogle: vi.fn(),
  signInWithApple: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  signInError: null as string | null,
};

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => authState,
}));

function firebaseError(code: string): Error & { code: string } {
  return Object.assign(new Error(`Firebase: Error (${code}).`), { code });
}

beforeEach(() => {
  authState.signInError = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AuthMethods sign-in errors (#372)', () => {
  it('shows the did-not-finish sentence for auth/user-cancelled from Apple', async () => {
    authState.signInWithApple.mockRejectedValueOnce(firebaseError('auth/user-cancelled'));
    render(<AuthMethods />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Apple' }));
    expect(await screen.findByText(SIGN_IN_COPY.didNotFinish)).toBeTruthy();
  });

  it('shows the same sentence for auth/popup-closed-by-user from Google', async () => {
    authState.signInWithGoogle.mockRejectedValueOnce(firebaseError('auth/popup-closed-by-user'));
    render(<AuthMethods />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText(SIGN_IN_COPY.didNotFinish)).toBeTruthy();
  });

  it('keeps the raw message for auth/network-request-failed', async () => {
    authState.signInWithGoogle.mockRejectedValueOnce(firebaseError('auth/network-request-failed'));
    render(<AuthMethods />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText('Firebase: Error (auth/network-request-failed).')).toBeTruthy();
    expect(screen.queryByText(SIGN_IN_COPY.didNotFinish)).toBeNull();
  });

  it('shows the redirect error held in context the same way', () => {
    authState.signInError = SIGN_IN_COPY.didNotFinish;
    render(<AuthMethods />);
    expect(screen.getByText(SIGN_IN_COPY.didNotFinish)).toBeTruthy();
  });

  it('shows nothing when no attempt has failed', () => {
    render(<AuthMethods />);
    expect(screen.queryByText(SIGN_IN_COPY.didNotFinish)).toBeNull();
    expect(screen.queryByText(SIGN_IN_COPY.failed)).toBeNull();
  });
});
