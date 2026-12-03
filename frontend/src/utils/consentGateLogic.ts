// Pure logic for the sign-up consent gate (#580). The screen, the write and
// the mount live elsewhere; every copy string is in content/consentGate.json.

import terms from '@/content/terms.json';
import gate from '@/content/consentGate.json';

/** The terms version a person agrees to; bump in terms.json (see its _readme). */
export const TERMS_VERSION: string = terms.consentVersion;

export type ConsentNeed = 'none' | 'first' | 'renew';

/** `null` profile: onboarding owns the screen, the gate stays out of the way.
 *  `passedThisSession`: the person just agreed; the profile snapshot may lag.
 *  A stored version at or above the build's counts as accepted, so a device
 *  still on an older cached build does not ask again (and write the older
 *  version back). Versions are whole numbers as strings (terms.json _readme);
 *  anything that does not parse falls back to strict equality. */
export function consentNeed(
  profile: { acceptedTermsVersion?: unknown } | null,
  passedThisSession: boolean,
): ConsentNeed {
  if (!profile || passedThisSession) return 'none';
  const stored = profile.acceptedTermsVersion;
  if (typeof stored !== 'string') return 'first';
  return isAccepted(stored) ? 'none' : 'renew';
}

/**
 * May the catalog owner's charts be fetched to this device (ruled 2026-11-21:
 * the fetch waits for the consent gate)? Only for a signed-in account whose
 * profile has loaded and is past the gate. `need` alone is not enough: it
 * reads 'none' for a null profile (while the profile loads, and through
 * onboarding), when nobody has agreed to anything yet.
 */
export function deviceLibraryFetchAllowed({ signedIn, profileLoading, hasProfile, need }: {
  signedIn: boolean;
  profileLoading: boolean;
  hasProfile: boolean;
  need: ConsentNeed;
}): boolean {
  return signedIn && !profileLoading && hasProfile && need === 'none';
}

function isAccepted(stored: string): boolean {
  const s = Number(stored);
  const build = Number(TERMS_VERSION);
  if (stored.trim() !== '' && Number.isFinite(s) && Number.isFinite(build)) return s >= build;
  return stored === TERMS_VERSION;
}

export interface HeardAbout {
  choice: string;
  detail: string;
}

export const HEARD_CHOICES: readonly { id: string; label: string; detailLabel?: string }[] =
  gate.choices;

const MAX_DETAIL = 200;

/** `null` when no known choice is picked. The detail is kept only for a
 *  choice that shows a detail box. */
export function buildHeardAbout(choice: string | null, detail: string): HeardAbout | null {
  const picked = HEARD_CHOICES.find((c) => c.id === choice);
  if (!picked) return null;
  if (!picked.detailLabel) return { choice: picked.id, detail: '' };
  return { choice: picked.id, detail: detail.trim().slice(0, MAX_DETAIL) };
}

/** Email is opt-in: only a stored literal `true` counts as on. */
export function initialEmailOptIn(
  mailingLists: { productUpdates?: unknown } | undefined,
): boolean {
  return mailingLists?.productUpdates === true;
}
