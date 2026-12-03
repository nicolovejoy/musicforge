/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  type User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  type AuthProvider as FirebaseAuthProvider,
  signOut as firebaseSignOut,
  GoogleAuthProvider,
  OAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
} from 'firebase/auth';
import { auth } from '../firebase';
import { setTelemetryTokenProvider } from '../services/usageBeacon';
import { IS_E2E, e2eUser, isE2eForcedSignedOut } from '../e2e/seam';
import { trackSigninStart, trackSigninDone } from '../services/telemetry';
import { clearFeedbackContext } from '@/utils/feedbackContext';
import { isStandaloneDisplayMode } from '@/utils/displayMode';
import { providerFromRedirectResult, signInErrorMessage } from '../components/signInFlowLogic';
import { accountNeedsEmailConfirm, focusCheckDue } from '../components/emailConfirmLogic';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  /** The message from a sign-in redirect that came back failed (#372); null
   *  otherwise, and cleared by the next attempt. */
  signInError: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** #1097: whether the signed-in account's address is confirmed. Held as
   *  state because Firebase mutates the User in place on reload(), which
   *  React would not see. Always true in e2e mode. */
  emailVerified: boolean;
  /** #1097: whether this account is asked to confirm its email (an
   *  email-and-password account, unconfirmed). The one answer the screen,
   *  the line, the share sheet and Settings read. Always false in e2e mode. */
  needsEmailConfirmation: boolean;
  /** #1097: a confirmation link to this account went out in this page load,
   *  from sign-up or a resend. */
  confirmationSentThisLoad: boolean;
  /** #1097: sends the confirmation link again. Throws when the send fails. */
  resendVerification: () => Promise<void>;
  /** #1097: reloads the user; once the address reads confirmed, refreshes
   *  the ID token, sets `emailVerified` and resolves true. */
  refreshVerification: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType | null>(null);

/** #1097: where the confirmation link returns the person once confirmed: the
 *  origin the mail was sent from, read at send time, so the preview host and
 *  localhost (staging Firebase) send their own links, never production's. */
const verificationSettings = () => ({ url: `${window.location.origin}/` });

const googleProvider = new GoogleAuthProvider();
const appleProvider = new OAuthProvider('apple.com');
appleProvider.addScope('email');
appleProvider.addScope('name');

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => (IS_E2E && !isE2eForcedSignedOut() ? e2eUser : null));
  const [loading, setLoading] = useState(!IS_E2E);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [emailVerified, setEmailVerified] = useState(IS_E2E);
  // #1097: the uid a link went to in this page load, so an account switch
  // never inherits it.
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null);
  // The signed-in user right now, for awaits that settle after a switch.
  const currentUserRef = useRef<User | null>(user);

  useEffect(() => {
    if (IS_E2E) return; // e2e: skip Firebase auth, use mock user (compile-stripped in real builds)
    // #372: `loading` holds until BOTH the first auth state and the redirect
    // result have settled, so nothing downstream (the pending join, the
    // sign-in wall) runs against a signed-out user that is about to become
    // signed in by a redirect that is still being consumed.
    let authSettled = false;
    let redirectSettled = false;
    let unmounted = false;
    const settle = () => {
      if (authSettled && redirectSettled && !unmounted) setLoading(false);
    };
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      // #391 finding 7: the feedback-context ring buffer has no user
      // boundary of its own (module-level state) — clear it here so a
      // sign-out, or a fresh unauthenticated load, never lets a later
      // submission carry a previous account's recent activity.
      if (!user) clearFeedbackContext();
      setTelemetryTokenProvider(user ? () => user.getIdToken() : null);
      currentUserRef.current = user;
      setUser(user);
      setEmailVerified(user?.emailVerified ?? false);
      authSettled = true;
      settle();
    });
    // The redirect result is consumed once, here. A user means the installed
    // app came back from Apple or Google: close the telemetry bracket the
    // sign-in opened before the page left. Null means no redirect was pending
    // or the person backed out: nothing fires (a start without a done is the
    // signal). An error is held for the sign-in surfaces to show.
    getRedirectResult(auth)
      .then((result) => {
        const provider = providerFromRedirectResult(result?.providerId);
        if (provider) trackSigninDone(provider);
      })
      .catch((err: unknown) => {
        if (!unmounted) setSignInError(signInErrorMessage(err));
      })
      .finally(() => {
        redirectSettled = true;
        settle();
      });
    return () => { unmounted = true; unsubscribe(); setTelemetryTokenProvider(null); };
  }, []);

  // Join funnel: signin_start/signin_done bracket each attempt at the one
  // chokepoint every sign-in surface (SignIn, JoinLandingScreen) flows
  // through. Fire-and-forget — trackEvent never throws, and a start without
  // a done IS the signal (abandoned popup, wrong password).
  //
  // #372: in standalone display mode (the installed app) Apple and Google go
  // through the redirect flow; the page leaves, and the boot effect above
  // closes the bracket when it comes back. Everywhere else the popup stays.
  const signInWithIdp = async (name: 'google' | 'apple', provider: FirebaseAuthProvider) => {
    setSignInError(null);
    trackSigninStart(name);
    if (isStandaloneDisplayMode()) {
      await signInWithRedirect(auth, provider);
      return;
    }
    await signInWithPopup(auth, provider);
    trackSigninDone(name);
  };

  const signInWithGoogle = () => signInWithIdp('google', googleProvider);

  const signInWithApple = () => signInWithIdp('apple', appleProvider);

  const signInWithEmail = async (email: string, password: string) => {
    setSignInError(null);
    trackSigninStart('email');
    await signInWithEmailAndPassword(auth, email, password);
    trackSigninDone('email');
  };

  const signUpWithEmail = async (email: string, password: string) => {
    setSignInError(null);
    trackSigninStart('email');
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    trackSigninDone('email');
    // #1097: the account exists either way; a send that fails is resent from
    // the confirm screen or Settings, so it never fails the sign-up.
    try {
      await sendEmailVerification(credential.user, verificationSettings());
      setLinkSentTo(credential.user.uid);
    } catch (err) {
      console.error('[auth] the confirmation email was not sent', err);
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const resendVerification = async () => {
    if (IS_E2E) return;
    if (!user) throw new Error('No signed-in account to confirm');
    await sendEmailVerification(user, verificationSettings());
    setLinkSentTo(user.uid);
  };

  // One check in flight at a time, per account: each successful reload makes
  // Firebase notify its token listeners, and Firestore restarts its streams.
  const checkInFlight = useRef<{ user: User; promise: Promise<boolean> } | null>(null);

  // A failed reload (offline, say) reads as not confirmed yet: the next
  // focus asks again. A reload that settles after an account switch sets
  // nothing: the answer is the old account's. A call while a check for the
  // same account is out shares it.
  const refreshVerification = useCallback((): Promise<boolean> => {
    if (IS_E2E) return Promise.resolve(true);
    if (!user) return Promise.resolve(false);
    const pending = checkInFlight.current;
    if (pending && pending.user === user) return pending.promise;
    const promise = (async () => {
      try {
        await user.reload();
        if (currentUserRef.current !== user || !user.emailVerified) return false;
        // The token carries email_verified; refresh it so the rules see it now.
        await user.getIdToken(true);
      } catch {
        return false;
      }
      if (currentUserRef.current !== user) return false;
      setEmailVerified(true);
      return true;
    })().finally(() => {
      if (checkInFlight.current?.promise === promise) checkInFlight.current = null;
    });
    checkInFlight.current = { user, promise };
    return promise;
  }, [user]);

  const needsEmailConfirmation =
    !IS_E2E && accountNeedsEmailConfirm({ user, emailVerified });

  // While asked: check once now (a tab opened fresh from the link gets no
  // focus event), then on a focus or a return to the tab, at most once a
  // minute (a tab return fires both events). A focus while a check is out
  // starts nothing and does not use up the minute.
  useEffect(() => {
    if (!needsEmailConfirmation || !user) return;
    let lastFocusCheckAt: number | null = null;
    const onFocus = () => {
      if (checkInFlight.current?.user === user) return;
      const now = Date.now();
      if (!focusCheckDue(lastFocusCheckAt, now)) return;
      lastFocusCheckAt = now;
      void refreshVerification();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    void refreshVerification();
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [needsEmailConfirmation, refreshVerification, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signInError,
        signInWithGoogle,
        signInWithApple,
        signInWithEmail,
        signUpWithEmail,
        signOut,
        emailVerified,
        needsEmailConfirmation,
        confirmationSentThisLoad: !!user && linkSentTo === user.uid,
        resendVerification,
        refreshVerification,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
