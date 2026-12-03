// @vitest-environment happy-dom
//
// #1097: sign-up sends the confirmation email, and the context tracks whether
// the address is confirmed. Firebase mutates the User in place on reload(), so
// `emailVerified` is held as state; while an email-and-password account is
// unconfirmed, a window focus or a return to the tab checks again.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';

let authStateCallback: ((user: unknown) => void) | null = null;

vi.mock('../firebase', () => ({ auth: { name: 'auth' } }));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: unknown) => void) => {
    authStateCallback = cb;
    return () => {};
  }),
  signInWithPopup: vi.fn(async () => ({})),
  signInWithRedirect: vi.fn(async () => undefined),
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
  signInWithEmailAndPassword: vi.fn(async () => ({})),
  sendEmailVerification: vi.fn(async () => undefined),
}));

vi.mock('../services/telemetry', () => ({
  trackSigninStart: vi.fn(),
  trackSigninDone: vi.fn(),
}));

vi.mock('@/utils/feedbackContext', () => ({
  clearFeedbackContext: vi.fn(),
  recordTelemetryEvent: vi.fn(),
}));

import { createUserWithEmailAndPassword, sendEmailVerification } from 'firebase/auth';
import { FOCUS_CHECK_INTERVAL_MS } from '../components/emailConfirmLogic';

type Ctx = ReturnType<typeof useAuth>;
let ctx: Ctx | null = null;

function Consumer({ onCtx }: { onCtx: (c: Ctx) => void }) {
  const c = useAuth();
  useEffect(() => {
    onCtx(c);
  });
  return null;
}
const captureCtx = (c: Ctx) => { ctx = c; };

type MockUser = {
  uid: string;
  email: string;
  emailVerified: boolean;
  providerData: { providerId: string }[];
  reload: ReturnType<typeof vi.fn>;
  getIdToken: ReturnType<typeof vi.fn>;
};

/** A Firebase-like user whose reload() flips emailVerified in place once
 *  `confirmedOnServer` is set, as the real SDK does. */
function mockUser(opts: { emailVerified?: boolean; providerId?: string } = {}) {
  const server = { confirmed: false };
  const user: MockUser = {
    uid: 'u1',
    email: 'player@example.com',
    emailVerified: opts.emailVerified ?? false,
    providerData: [{ providerId: opts.providerId ?? 'password' }],
    reload: vi.fn(async () => {
      if (server.confirmed) user.emailVerified = true;
    }),
    getIdToken: vi.fn(async () => 'token'),
  };
  return { user, server };
}

async function mountSignedIn(user: MockUser | null) {
  render(
    <AuthProvider>
      <Consumer onCtx={captureCtx} />
    </AuthProvider>,
  );
  await act(async () => {
    authStateCallback?.(user);
  });
}

async function fireFocus() {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

// Only Date is faked: the focus throttle reads the clock, and every await in
// these tests stays real.
const T0 = Date.parse('2026-11-26T18:00:00Z');

beforeEach(() => {
  authStateCallback = null;
  ctx = null;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('AuthContext sign-up sends the confirmation email (#1097)', () => {
  it('sends the verification mail to the new account, returning to the origin it was sent from', async () => {
    const { user } = mockUser();
    vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user } as never);
    await mountSignedIn(null);

    await act(async () => { await ctx!.signUpWithEmail('player@example.com', 'secret1'); });

    expect(sendEmailVerification).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEmailVerification).mock.calls[0][0]).toBe(user);
    expect(vi.mocked(sendEmailVerification).mock.calls[0][1]).toEqual({ url: `${window.location.origin}/` });
  });

  it('reads the origin when the mail is sent (the preview host gets the preview host)', async () => {
    const { user } = mockUser();
    vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user } as never);
    await mountSignedIn(null);
    vi.spyOn(window, 'location', 'get').mockReturnValue({ origin: 'https://preview.musicforge.org' } as Location);

    await act(async () => { await ctx!.signUpWithEmail('player@example.com', 'secret1'); });

    expect(vi.mocked(sendEmailVerification).mock.calls[0][1]).toEqual({ url: 'https://preview.musicforge.org/' });
  });

  it('a send that fails still lets the sign-up resolve', async () => {
    const { user } = mockUser();
    vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user } as never);
    vi.mocked(sendEmailVerification).mockRejectedValueOnce(new Error('auth/too-many-requests'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await mountSignedIn(null);

    await act(async () => {
      await expect(ctx!.signUpWithEmail('player@example.com', 'secret1')).resolves.toBeUndefined();
    });

    expect(sendEmailVerification).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe('AuthContext tracks whether the address is confirmed (#1097)', () => {
  it('a focus after the address is confirmed flips emailVerified and refreshes the token', async () => {
    const { user, server } = mockUser();
    await mountSignedIn(user);
    expect(ctx!.emailVerified).toBe(false);
    expect(ctx!.needsEmailConfirmation).toBe(true);
    // The check made once when the listeners went on.
    expect(user.reload).toHaveBeenCalledTimes(1);

    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);
    expect(ctx!.emailVerified).toBe(false);
    expect(user.getIdToken).not.toHaveBeenCalledWith(true);

    server.confirmed = true;
    vi.setSystemTime(T0 + FOCUS_CHECK_INTERVAL_MS);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(3);
    expect(user.getIdToken).toHaveBeenCalledWith(true);
    expect(ctx!.emailVerified).toBe(true);
    expect(ctx!.needsEmailConfirmation).toBe(false);

    // Confirmed: the listeners are gone.
    vi.setSystemTime(T0 + 2 * FOCUS_CHECK_INTERVAL_MS);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(3);
  });

  it('a tab return fires a focus and a visibilitychange: one reload', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);
    expect(user.reload).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(user.reload).toHaveBeenCalledTimes(2);
  });

  it('two focus events in quick succession cause one reload', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);
    await fireFocus();
    vi.setSystemTime(T0 + 1_000);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);
  });

  it('focus checks run at most once a minute, for an account that never confirms', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);

    vi.setSystemTime(T0 + FOCUS_CHECK_INTERVAL_MS - 1);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);

    vi.setSystemTime(T0 + FOCUS_CHECK_INTERVAL_MS);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(3);
  });

  it('a focus while a check is out makes no second reload, and does not use up the minute', async () => {
    const { user } = mockUser();
    let finishReload: () => void = () => {};
    user.reload.mockImplementationOnce(() => new Promise<void>((resolve) => { finishReload = resolve; }));
    await mountSignedIn(user);
    expect(user.reload).toHaveBeenCalledTimes(1);

    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(1);
    await act(async () => { finishReload(); });

    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);
  });

  it('an explicit check right after a focus check is not throttled away', async () => {
    const { user, server } = mockUser();
    await mountSignedIn(user);
    await fireFocus();
    expect(user.reload).toHaveBeenCalledTimes(2);

    server.confirmed = true;
    let result: boolean | undefined;
    await act(async () => { result = await ctx!.refreshVerification(); });
    expect(user.reload).toHaveBeenCalledTimes(3);
    expect(result).toBe(true);
  });

  it('an explicit check while one is out shares it', async () => {
    const { user } = mockUser();
    let finishReload: () => void = () => {};
    user.reload.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishReload = () => { user.emailVerified = true; resolve(); };
    }));
    await mountSignedIn(user);
    expect(user.reload).toHaveBeenCalledTimes(1);

    let result: boolean | undefined;
    await act(async () => {
      const p = ctx!.refreshVerification();
      finishReload();
      result = await p;
    });
    expect(user.reload).toHaveBeenCalledTimes(1);
    expect(result).toBe(true);
    expect(ctx!.emailVerified).toBe(true);
  });

  it('the check when the listeners go on is not throttled by a focus just before (a new account)', async () => {
    const a = mockUser();
    await mountSignedIn(a.user);
    await fireFocus();
    expect(a.user.reload).toHaveBeenCalledTimes(2);

    const b = mockUser();
    b.user.uid = 'u2';
    await act(async () => { authStateCallback?.(b.user); });
    expect(b.user.reload).toHaveBeenCalledTimes(1);

    // And B's first focus is its own.
    await fireFocus();
    expect(b.user.reload).toHaveBeenCalledTimes(2);
  });

  it('a reload that throws resolves false, and a later check still works', async () => {
    const { user, server } = mockUser();
    await mountSignedIn(user);
    expect(user.reload).toHaveBeenCalledTimes(1);

    user.reload.mockRejectedValueOnce(new Error('network'));
    let result: boolean | undefined;
    await act(async () => { result = await ctx!.refreshVerification(); });
    expect(result).toBe(false);
    expect(user.reload).toHaveBeenCalledTimes(2);

    server.confirmed = true;
    await act(async () => { result = await ctx!.refreshVerification(); });
    expect(result).toBe(true);
    expect(user.reload).toHaveBeenCalledTimes(3);
    expect(ctx!.emailVerified).toBe(true);
  });

  it('a return to the tab checks too', async () => {
    const { user, server } = mockUser();
    await mountSignedIn(user);
    expect(user.reload).toHaveBeenCalledTimes(1);
    server.confirmed = true;

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(user.reload).toHaveBeenCalledTimes(2);
    expect(ctx!.emailVerified).toBe(true);
  });

  it('a tab opened fresh from the confirmation link checks once with no focus event', async () => {
    // The persisted User still reads unconfirmed; the server already says yes.
    const { user, server } = mockUser();
    server.confirmed = true;
    await mountSignedIn(user);

    expect(user.reload).toHaveBeenCalledTimes(1);
    expect(user.getIdToken).toHaveBeenCalledWith(true);
    expect(ctx!.emailVerified).toBe(true);
    expect(ctx!.needsEmailConfirmation).toBe(false);
  });

  it('a reload that settles after an account switch sets nothing for the new account', async () => {
    const a = mockUser();
    let finishReload: () => void = () => {};
    a.user.reload.mockImplementation(
      () => new Promise<void>((resolve) => {
        finishReload = () => { a.user.emailVerified = true; resolve(); };
      }),
    );
    await mountSignedIn(a.user);
    expect(a.user.reload).toHaveBeenCalledTimes(1);

    // Account A signs out and unconfirmed account B signs in while A's
    // reload is still out.
    const b = mockUser();
    b.user.uid = 'u2';
    b.user.email = 'other@example.com';
    await act(async () => { authStateCallback?.(b.user); });
    expect(ctx!.user).toBe(b.user);

    await act(async () => { finishReload(); });

    expect(a.user.getIdToken).not.toHaveBeenCalledWith(true);
    expect(ctx!.emailVerified).toBe(false);
    expect(ctx!.needsEmailConfirmation).toBe(true);
  });

  it('records a link sent in this page load, by sign-up or by resend, for that account only', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);
    expect(ctx!.confirmationSentThisLoad).toBe(false);

    await act(async () => { await ctx!.resendVerification(); });
    expect(ctx!.confirmationSentThisLoad).toBe(true);

    const b = mockUser();
    b.user.uid = 'u2';
    await act(async () => { authStateCallback?.(b.user); });
    expect(ctx!.confirmationSentThisLoad).toBe(false);
  });

  it('a failed resend records no link sent', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);
    vi.mocked(sendEmailVerification).mockRejectedValueOnce(new Error('auth/too-many-requests'));
    await act(async () => {
      await expect(ctx!.resendVerification()).rejects.toThrow();
    });
    expect(ctx!.confirmationSentThisLoad).toBe(false);
  });

  it('a sign-up whose send went out records the link as sent', async () => {
    const { user } = mockUser();
    vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user } as never);
    await mountSignedIn(null);
    await act(async () => { await ctx!.signUpWithEmail('player@example.com', 'secret1'); });
    await act(async () => { authStateCallback?.(user); });
    expect(ctx!.confirmationSentThisLoad).toBe(true);
  });

  it('a verified user registers no focus work', async () => {
    const { user } = mockUser({ emailVerified: true });
    await mountSignedIn(user);
    expect(ctx!.emailVerified).toBe(true);
    expect(ctx!.needsEmailConfirmation).toBe(false);

    await fireFocus();
    expect(user.reload).not.toHaveBeenCalled();
  });

  it('a Google account is never checked', async () => {
    const { user } = mockUser({ providerId: 'google.com' });
    await mountSignedIn(user);
    expect(ctx!.needsEmailConfirmation).toBe(false);

    await fireFocus();
    expect(user.reload).not.toHaveBeenCalled();
  });

  it('refreshVerification reports false while the address is unconfirmed', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);

    let result: boolean | undefined;
    await act(async () => { result = await ctx!.refreshVerification(); });
    expect(result).toBe(false);
    expect(ctx!.emailVerified).toBe(false);
  });

  it('resendVerification sends again, and throws when the send fails', async () => {
    const { user } = mockUser();
    await mountSignedIn(user);

    await act(async () => { await ctx!.resendVerification(); });
    expect(sendEmailVerification).toHaveBeenCalledWith(user, { url: `${window.location.origin}/` });

    vi.mocked(sendEmailVerification).mockRejectedValueOnce(new Error('auth/too-many-requests'));
    await act(async () => {
      await expect(ctx!.resendVerification()).rejects.toThrow('auth/too-many-requests');
    });
  });
});
