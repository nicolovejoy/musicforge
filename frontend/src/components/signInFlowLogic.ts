/**
 * Sign-in flow helpers (#372).
 *
 * The installed app signs Apple and Google in through a redirect; a browser
 * tab keeps the popup (AuthContext picks). Whatever the flow, a failure
 * reaches the person through one line under the sign-in buttons, and two
 * Firebase codes that both mean "the sheet closed before the provider
 * finished" read as one sentence instead of a raw code.
 */
import type { SignInProvider } from '../services/telemetry';

export const SIGN_IN_COPY = {
  /** Apple's sheet or the popup closed before the provider answered. */
  didNotFinish: "Sign-in didn't finish. Try again.",
  /** A throw that is not an Error at all. */
  failed: 'Authentication failed',
};

/** Firebase codes that mean the person backed out (or the sheet closed on them). */
export const SIGN_IN_DID_NOT_FINISH_CODES: ReadonlySet<string> = new Set([
  'auth/user-cancelled',
  'auth/popup-closed-by-user',
]);

function errorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** The line shown under the sign-in buttons for a failed attempt. */
export function signInErrorMessage(err: unknown): string {
  const code = errorCode(err);
  if (code && SIGN_IN_DID_NOT_FINISH_CODES.has(code)) return SIGN_IN_COPY.didNotFinish;
  return err instanceof Error ? err.message : SIGN_IN_COPY.failed;
}

/** The telemetry provider for a redirect result's `providerId` (the IdP id), or null. */
export function providerFromRedirectResult(providerId: string | null | undefined): SignInProvider | null {
  switch (providerId) {
    case 'google.com':
      return 'google';
    case 'apple.com':
      return 'apple';
    default:
      return null;
  }
}
