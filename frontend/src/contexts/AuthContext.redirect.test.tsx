// @vitest-environment happy-dom
//
// #372: in standalone display mode (the installed app) Apple and Google sign
// in through signInWithRedirect; everywhere else the popup stays. The redirect
// result is consumed once at boot and `loading` holds until both it and the
// first auth-state callback have settled.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { SIGN_IN_COPY } from '../components/signInFlowLogic';

let authStateCallback: ((user: unknown) => void) | null = null;
let standalone = false;

interface Deferred { promise: Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void }
function deferred(): Deferred {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
let redirect: Deferred;

vi.mock('../firebase', () => ({ auth: { name: 'auth' } }));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: unknown) => void) => {
    authStateCallback = cb;
    return () => {};
  }),
  signInWithPopup: vi.fn(async () => ({})),
  signInWithRedirect: vi.fn(async () => undefined),
  getRedirectResult: vi.fn(() => redirect.promise),
  signOut: vi.fn(),
  GoogleAuthProvider: vi.fn(function (this: { kind: string }) {
    this.kind = 'google';
    return this;
  }),
  OAuthProvider: vi.fn(function (this: { kind: string; addScope: () => void }) {
    this.kind = 'apple';
    this.addScope = vi.fn();
    return this;
  }),
  createUserWithEmailAndPassword: vi.fn(async () => ({})),
  signInWithEmailAndPassword: vi.fn(async () => ({})),
}));

vi.mock('@/utils/displayMode', () => ({
  isStandaloneDisplayMode: () => standalone,
}));

vi.mock('../services/telemetry', () => ({
  trackSigninStart: vi.fn(),
  trackSigninDone: vi.fn(),
}));

vi.mock('@/utils/feedbackContext', () => ({
  clearFeedbackContext: vi.fn(),
  recordTelemetryEvent: vi.fn(),
}));

import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { trackSigninStart, trackSigninDone } from '../services/telemetry';

type Ctx = ReturnType<typeof useAuth>;
let ctx: Ctx | null = null;

/** Hands the latest context value out after every render (the React
 *  Compiler lint forbids assigning an outer variable during render). */
function Consumer({ onCtx }: { onCtx: (c: Ctx) => void }) {
  const c = useAuth();
  useEffect(() => {
    onCtx(c);
  });
  return null;
}
const captureCtx = (c: Ctx) => { ctx = c; };

function firebaseError(code: string): Error & { code: string } {
  return Object.assign(new Error(`Firebase: Error (${code}).`), { code });
}

function mount() {
  render(
    <AuthProvider>
      <Consumer onCtx={captureCtx} />
    </AuthProvider>,
  );
}

/** Boot with no pending redirect and a signed-out user, so `loading` is false. */
async function bootSettled() {
  mount();
  await act(async () => {
    redirect.resolve(null);
    authStateCallback?.(null);
    await redirect.promise;
  });
  expect(ctx?.loading).toBe(false);
}

beforeEach(() => {
  standalone = false;
  redirect = deferred();
  authStateCallback = null;
  ctx = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AuthContext sign-in flow by display mode (#372 ruling 1)', () => {
  it('standalone: Apple goes through signInWithRedirect, no popup, start without done', async () => {
    standalone = true;
    await bootSettled();
    await act(async () => { await ctx!.signInWithApple(); });
    expect(signInWithRedirect).toHaveBeenCalledTimes(1);
    expect(vi.mocked(signInWithRedirect).mock.calls[0][1]).toMatchObject({ kind: 'apple' });
    expect(signInWithPopup).not.toHaveBeenCalled();
    expect(trackSigninStart).toHaveBeenCalledWith('apple');
    expect(trackSigninDone).not.toHaveBeenCalled();
  });

  it('standalone: Google goes through signInWithRedirect too', async () => {
    standalone = true;
    await bootSettled();
    await act(async () => { await ctx!.signInWithGoogle(); });
    expect(signInWithRedirect).toHaveBeenCalledTimes(1);
    expect(vi.mocked(signInWithRedirect).mock.calls[0][1]).toMatchObject({ kind: 'google' });
    expect(signInWithPopup).not.toHaveBeenCalled();
    expect(trackSigninStart).toHaveBeenCalledWith('google');
    expect(trackSigninDone).not.toHaveBeenCalled();
  });

  it('browser tab: Apple and Google keep the popup and bracket start with done', async () => {
    await bootSettled();
    await act(async () => { await ctx!.signInWithApple(); });
    await act(async () => { await ctx!.signInWithGoogle(); });
    expect(signInWithRedirect).not.toHaveBeenCalled();
    expect(signInWithPopup).toHaveBeenCalledTimes(2);
    expect(vi.mocked(signInWithPopup).mock.calls[0][1]).toMatchObject({ kind: 'apple' });
    expect(vi.mocked(signInWithPopup).mock.calls[1][1]).toMatchObject({ kind: 'google' });
    expect(trackSigninDone).toHaveBeenCalledWith('apple');
    expect(trackSigninDone).toHaveBeenCalledWith('google');
  });

  it('standalone: email sign-in is unchanged', async () => {
    standalone = true;
    await bootSettled();
    await act(async () => { await ctx!.signInWithEmail('a@b.c', 'secret1'); });
    expect(signInWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(signInWithRedirect).not.toHaveBeenCalled();
    expect(signInWithPopup).not.toHaveBeenCalled();
    expect(trackSigninStart).toHaveBeenCalledWith('email');
    expect(trackSigninDone).toHaveBeenCalledWith('email');
  });
});

describe('AuthContext boot: the redirect result is consumed once (#372 rulings 2 and 3)', () => {
  it('calls getRedirectResult once with the app auth', () => {
    mount();
    expect(getRedirectResult).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getRedirectResult).mock.calls[0][0]).toMatchObject({ name: 'auth' });
  });

  it('loading stays true until both the redirect result and the first auth state have settled', async () => {
    mount();
    expect(ctx?.loading).toBe(true);

    act(() => authStateCallback?.(null));
    expect(ctx?.loading).toBe(true);

    await act(async () => {
      redirect.resolve(null);
      await redirect.promise;
    });
    expect(ctx?.loading).toBe(false);
  });

  it('loading stays true when the redirect settles first and the auth state has not', async () => {
    mount();
    await act(async () => {
      redirect.resolve(null);
      await redirect.promise;
    });
    expect(ctx?.loading).toBe(true);

    act(() => authStateCallback?.({ uid: 'u1', getIdToken: async () => 't' }));
    expect(ctx?.loading).toBe(false);
    expect(ctx?.user).toMatchObject({ uid: 'u1' });
  });

  it('a redirect that yields a user fires signin_done with the provider read from the result', async () => {
    mount();
    await act(async () => {
      redirect.resolve({ providerId: 'apple.com', user: { uid: 'u1' } });
      authStateCallback?.({ uid: 'u1', getIdToken: async () => 't' });
      await redirect.promise;
    });
    expect(trackSigninDone).toHaveBeenCalledTimes(1);
    expect(trackSigninDone).toHaveBeenCalledWith('apple');
    expect(trackSigninStart).not.toHaveBeenCalled();
    expect(ctx?.signInError).toBeNull();
  });

  it('a null redirect result (the user backed out) fires no signin_done', async () => {
    await bootSettled();
    expect(trackSigninDone).not.toHaveBeenCalled();
    expect(ctx?.signInError).toBeNull();
  });

  it('a redirect error lands in context as the user-facing message and clears on the next attempt', async () => {
    mount();
    await act(async () => {
      redirect.reject(firebaseError('auth/user-cancelled'));
      authStateCallback?.(null);
      await redirect.promise.catch(() => undefined);
    });
    expect(ctx?.loading).toBe(false);
    expect(ctx?.signInError).toBe(SIGN_IN_COPY.didNotFinish);
    expect(trackSigninDone).not.toHaveBeenCalled();

    await act(async () => { await ctx!.signInWithGoogle(); });
    expect(ctx?.signInError).toBeNull();
  });

  it('a redirect error that is not one of the two codes keeps its message', async () => {
    mount();
    await act(async () => {
      redirect.reject(firebaseError('auth/network-request-failed'));
      authStateCallback?.(null);
      await redirect.promise.catch(() => undefined);
    });
    expect(ctx?.signInError).toBe('Firebase: Error (auth/network-request-failed).');
  });
});
