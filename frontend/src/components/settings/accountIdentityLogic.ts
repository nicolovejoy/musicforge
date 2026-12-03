// #628: how the signed-in account is named to its owner. Sign in with Apple
// with Hide My Email gives us only a private-relay address; it stays what we
// store, but it is
// never presented as the person's email.

export const ACCOUNT_IDENTITY_COPY = {
  signedInWithApple: 'Signed in with Apple',
  appleUser: 'Apple user',
  unknown: 'Unknown',
} as const;

const APPLE_RELAY_SUFFIX = '@privaterelay.appleid.com';

export function isAppleRelayEmail(email: string | null | undefined): boolean {
  return !!email && email.trim().toLowerCase().endsWith(APPLE_RELAY_SUFFIX);
}

type AccountUser = { displayName?: string | null; email?: string | null } | null | undefined;

/**
 * The account card's two lines. A relay account leads with its display name
 * (or "Apple user") over "Signed in with Apple"; any other account is name
 * over email, or the email alone when there is no name, shown once.
 */
export function accountIdentity(user: AccountUser): { primary: string; secondary: string | null } {
  const name = user?.displayName?.trim() || '';
  const email = user?.email?.trim() || '';
  if (isAppleRelayEmail(email)) {
    return { primary: name || ACCOUNT_IDENTITY_COPY.appleUser, secondary: ACCOUNT_IDENTITY_COPY.signedInWithApple };
  }
  if (name) return { primary: name, secondary: email || null };
  return { primary: email || ACCOUNT_IDENTITY_COPY.unknown, secondary: null };
}
