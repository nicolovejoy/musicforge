// @vitest-environment happy-dom
//
// #391 finding 7: the feedback-context ring buffer (feedbackContext.ts) is
// module-level state with no user boundary — it survives a sign-out and
// sign-in as a different account, so a submitted report could carry a
// previous account's recent activity. This pins that the auth-change path
// clears it whenever the resolved user becomes null.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { sendTelemetry } from '../services/usageBeacon';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  authStateCallback = null;
});

vi.mock('../firebase', () => ({
  auth: {},
}));

let authStateCallback: ((user: unknown) => void) | null = null;

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: unknown) => void) => {
    authStateCallback = cb;
    return () => {};
  }),
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  getRedirectResult: vi.fn(async () => null),
  signOut: vi.fn(),
  GoogleAuthProvider: vi.fn(function (this: object) {
    return this;
  }),
  OAuthProvider: vi.fn(function (this: { addScope: () => void }) {
    this.addScope = vi.fn();
    return this;
  }),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
}));

vi.mock('../services/telemetry', () => ({
  trackSigninStart: vi.fn(),
  trackSigninDone: vi.fn(),
}));

vi.mock('@/utils/feedbackContext', () => ({
  clearFeedbackContext: vi.fn(),
  recordTelemetryEvent: vi.fn(),
}));

import { clearFeedbackContext } from '@/utils/feedbackContext';

function Consumer() {
  useAuth();
  return null;
}

describe('AuthContext (#391 finding 7)', () => {
  it('clears the feedback-context ring buffer once the auth listener resolves no user', () => {
    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>,
    );
    expect(authStateCallback).not.toBeNull();
    expect(clearFeedbackContext).not.toHaveBeenCalled();

    act(() => authStateCallback?.(null));
    expect(clearFeedbackContext).toHaveBeenCalledTimes(1);
  });

  it('does not clear the buffer when the auth listener resolves a signed-in user', () => {
    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>,
    );
    act(() => authStateCallback?.({ uid: 'abc' }));
    expect(clearFeedbackContext).not.toHaveBeenCalled();
  });
});


it('binds telemetry to the authenticated user and clears it on sign-out', async () => {
  vi.stubEnv('PROD', true);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
  render(<AuthProvider><Consumer /></AuthProvider>);
  act(() => authStateCallback?.({ uid: 'u1', getIdToken: async () => 'user-token' }));
  sendTelemetry('app_open');
  await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  expect(fetchSpy.mock.calls[0][1]?.headers).toHaveProperty('Authorization', 'Bearer user-token');
  expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).not.toHaveProperty('displayName');
  act(() => authStateCallback?.(null));
  sendTelemetry('app_open');
  expect(fetchSpy.mock.calls[1][1]?.headers).not.toHaveProperty('Authorization');
});
