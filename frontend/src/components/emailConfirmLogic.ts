// #1097: when an account is asked to confirm its email. Only an account that
// signs in with email and password is ever asked: never Google or Apple, never
// an Apple relay address. The app is never locked behind it.

import { isAppleRelayEmail } from './settings/accountIdentityLogic';

const CONTINUED_KEY = 'musicforge.emailConfirm.continued';

export const RESEND_COOLDOWN_MS = 30_000;

export type EmailConfirmUser = {
  email?: string | null;
  emailVerified: boolean;
  providerData: ReadonlyArray<{ providerId: string }>;
};

export function needsEmailConfirm(user: EmailConfirmUser | null | undefined): boolean {
  if (!user) return false;
  if (!user.email || !user.email.trim()) return false;
  if (user.emailVerified) return false;
  const ids = user.providerData.map((p) => p.providerId);
  if (!ids.includes('password')) return false;
  if (ids.includes('google.com') || ids.includes('apple.com')) return false;
  return !isAppleRelayEmail(user.email);
}

export function confirmScreenDue(args: {
  needs: boolean;
  uid: string;
  continuedUids: readonly string[];
}): boolean {
  return args.needs && !args.continuedUids.includes(args.uid);
}

/**
 * Whether the signed-in account is asked to confirm its email: the one answer
 * the context gives as `needsEmailConfirmation`, read by the screen, the line,
 * the share sheet and Settings. `emailVerified` is the context's state, never
 * the Firebase User's (which reload() mutates in place). An unknown
 * `emailVerified` or a missing provider list reads as not asked.
 */
export function accountNeedsEmailConfirm(args: {
  user: { email?: string | null; providerData?: ReadonlyArray<{ providerId: string }> } | null | undefined;
  emailVerified: boolean | undefined;
}): boolean {
  const { user } = args;
  if (!user || args.emailVerified !== false || !user.providerData) return false;
  return needsEmailConfirm({ email: user.email, emailVerified: false, providerData: user.providerData });
}

/**
 * Whether App returns "Confirm your email" in place of onboarding. Only before
 * onboarding is done: the screen follows sign-up, and an account that is past
 * onboarding (one made before this screen existed) meets the line in Settings
 * and at Share instead. `needs` is the context's `needsEmailConfirmation`;
 * undefined (a `{ user }`-only test mock) reads as not asked.
 */
export function emailConfirmScreenUp(args: {
  uid: string | null | undefined;
  needs: boolean | undefined;
  onboarded: boolean;
  continuedUids: readonly string[];
}): boolean {
  if (!args.uid || args.onboarded || args.needs !== true) return false;
  return confirmScreenDue({ needs: true, uid: args.uid, continuedUids: args.continuedUids });
}

/** How long after sign-up the line may say the sign-up's link was sent. */
export const LINK_SENT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Milliseconds since the account was made, or null when `createdAt` (the
 *  Firebase `metadata.creationTime` string) is missing or unreadable. */
function ageMs(createdAt: string | undefined, now: number): number | null {
  if (!createdAt) return null;
  const at = Date.parse(createdAt);
  return Number.isNaN(at) ? null : now - at;
}

/**
 * Whether a link is known to have gone to this account: a send succeeded in
 * this page load, or the account was made in the last 24 hours (its sign-up
 * sent one). An account made before this feature was never sent a link. The
 * one rule the screen and the line both follow.
 */
export function linkKnownSent(args: {
  linkSent: boolean;
  createdAt: string | undefined;
  now: number;
}): boolean {
  if (args.linkSent) return true;
  const age = ageMs(args.createdAt, args.now);
  return age !== null && age < LINK_SENT_WINDOW_MS;
}

/**
 * Which line to show: `line` says "We sent a link to {email}", true only when
 * `linkKnownSent`; otherwise `lineUnsent` until a send succeeds.
 */
export function confirmLineKey(args: {
  linkSent: boolean;
  createdAt: string | undefined;
  now: number;
}): 'line' | 'lineUnsent' {
  return linkKnownSent(args) ? 'line' : 'lineUnsent';
}

export type ResendStatus = 'idle' | 'sending' | 'sent' | 'failed';

/**
 * The copy keys for the send button and the status line under it, on the
 * screen and the line alike. With no link known sent the button offers the
 * first send (`send`), and its success says `sentFirst`; once a link is known
 * sent it offers `resend`, and a success says `resent`. `sentWasFirst` is
 * whether the send that just succeeded went out while no link was known.
 */
export function resendCopyKeys(args: {
  linkKnown: boolean;
  status: ResendStatus;
  sentWasFirst: boolean;
}): {
  button: 'send' | 'resend' | 'resending';
  result: 'sentFirst' | 'resent' | 'resendFailed' | null;
} {
  const button = args.status === 'sending' ? 'resending' : args.linkKnown ? 'resend' : 'send';
  const result =
    args.status === 'sent' ? (args.sentWasFirst ? 'sentFirst' : 'resent')
      : args.status === 'failed' ? 'resendFailed'
        : null;
  return { button, result };
}

/** The least time between two checks a focus or a tab return triggers. */
export const FOCUS_CHECK_INTERVAL_MS = 60_000;

/**
 * Whether a focus or a return to the tab may reload the user now. `lastAt` is
 * when the last such check started (null: none yet). A clock that went back
 * past it counts as due.
 */
export function focusCheckDue(lastAt: number | null, now: number): boolean {
  return lastAt === null || now < lastAt || now - lastAt >= FOCUS_CHECK_INTERVAL_MS;
}

/**
 * The last send to start the resend cooldown from: the sign-up's own send,
 * when the account was made less than a cooldown ago. A creation time ahead of
 * this clock counts as now, so the button is never held past one cooldown.
 */
export function resendCooldownSeed(createdAt: string | undefined, now: number): number | null {
  const age = ageMs(createdAt, now);
  if (age === null || age >= RESEND_COOLDOWN_MS) return null;
  return now - Math.max(age, 0);
}

/** Whether the same signed-in account just went from asked to confirmed: the
 *  moment for the one "Email confirmed" toast. */
export function justConfirmed(
  prev: { uid: string | undefined; needs: boolean | undefined } | null,
  next: { uid: string | undefined; needs: boolean | undefined; emailVerified: boolean | undefined },
): boolean {
  if (!prev || prev.needs !== true || !next.uid || prev.uid !== next.uid) return false;
  return next.needs === false && next.emailVerified === true;
}

/**
 * The "Email confirmed" toast's next step. A confirmation that lands while the
 * confirm screen, onboarding or the consent gate is up (`appUp` false: the
 * toast dock is drawn only in the app) is held for that uid and shown when the
 * app first draws for it. A sign-out or an account switch drops what is held.
 */
export function confirmedToastStep(args: {
  pendingUid: string | null;
  uid: string | undefined;
  confirmedNow: boolean;
  appUp: boolean;
}): { show: boolean; pendingUid: string | null } {
  const held = args.confirmedNow && args.uid ? args.uid : args.pendingUid === args.uid ? args.pendingUid : null;
  if (held && args.appUp) return { show: true, pendingUid: null };
  return { show: false, pendingUid: held };
}

export function loadContinuedUids(): string[] {
  try {
    const raw = localStorage.getItem(CONTINUED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

export function saveContinuedUid(uid: string): void {
  try {
    const uids = loadContinuedUids();
    if (uids.includes(uid)) return;
    localStorage.setItem(CONTINUED_KEY, JSON.stringify([...uids, uid]));
  } catch {
    // Storage blocked: the screen shows again next load, which is harmless.
  }
}

export function canResend(lastSentAt: number | null, now: number): boolean {
  return lastSentAt === null || now - lastSentAt >= RESEND_COOLDOWN_MS;
}

export function fillEmail(template: string, email: string): string {
  return template.split('{email}').join(email);
}
