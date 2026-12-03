// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOCUS_CHECK_INTERVAL_MS,
  LINK_SENT_WINDOW_MS,
  RESEND_COOLDOWN_MS,
  accountNeedsEmailConfirm,
  canResend,
  confirmLineKey,
  confirmScreenDue,
  confirmedToastStep,
  emailConfirmScreenUp,
  fillEmail,
  focusCheckDue,
  justConfirmed,
  linkKnownSent,
  loadContinuedUids,
  needsEmailConfirm,
  resendCooldownSeed,
  resendCopyKeys,
  saveContinuedUid,
} from './emailConfirmLogic';

const KEY = 'musicforge.emailConfirm.continued';

const passwordUser = {
  email: 'a@example.com',
  emailVerified: false,
  providerData: [{ providerId: 'password' }],
};

describe('needsEmailConfirm', () => {
  it('is true for an unverified email-and-password account', () => {
    expect(needsEmailConfirm(passwordUser)).toBe(true);
  });

  it('is false for a null user', () => {
    expect(needsEmailConfirm(null)).toBe(false);
  });

  it('is false when the email is verified', () => {
    expect(needsEmailConfirm({ ...passwordUser, emailVerified: true })).toBe(false);
  });

  it('is false for an empty or missing email', () => {
    expect(needsEmailConfirm({ ...passwordUser, email: '' })).toBe(false);
    expect(needsEmailConfirm({ ...passwordUser, email: null })).toBe(false);
  });

  it('is false for an unverified Google account', () => {
    expect(needsEmailConfirm({ ...passwordUser, providerData: [{ providerId: 'google.com' }] })).toBe(false);
  });

  it('is false for an Apple account', () => {
    expect(needsEmailConfirm({ ...passwordUser, providerData: [{ providerId: 'apple.com' }] })).toBe(false);
  });

  it('is false when password is linked with Google', () => {
    expect(
      needsEmailConfirm({
        ...passwordUser,
        providerData: [{ providerId: 'password' }, { providerId: 'google.com' }],
      }),
    ).toBe(false);
  });

  it('is false when password is linked with Apple', () => {
    expect(
      needsEmailConfirm({
        ...passwordUser,
        providerData: [{ providerId: 'apple.com' }, { providerId: 'password' }],
      }),
    ).toBe(false);
  });

  it('is false with no password provider', () => {
    expect(needsEmailConfirm({ ...passwordUser, providerData: [] })).toBe(false);
  });

  it('is false for an Apple relay address', () => {
    expect(needsEmailConfirm({ ...passwordUser, email: 'x1y2@privaterelay.appleid.com' })).toBe(false);
  });
});

describe('confirmScreenDue', () => {
  it('is due when needed and the uid has not continued', () => {
    expect(confirmScreenDue({ needs: true, uid: 'u1', continuedUids: ['u2'] })).toBe(true);
  });

  it('is not due once the uid has continued', () => {
    expect(confirmScreenDue({ needs: true, uid: 'u1', continuedUids: ['u1'] })).toBe(false);
  });

  it('is not due when not needed', () => {
    expect(confirmScreenDue({ needs: false, uid: 'u1', continuedUids: [] })).toBe(false);
  });
});

describe('accountNeedsEmailConfirm (the one answer the app reads)', () => {
  const user = { email: 'a@example.com', providerData: [{ providerId: 'password' }] };

  it('is true for an unconfirmed email-and-password account', () => {
    expect(accountNeedsEmailConfirm({ user, emailVerified: false })).toBe(true);
  });

  it('is false with no user', () => {
    expect(accountNeedsEmailConfirm({ user: null, emailVerified: false })).toBe(false);
  });

  it('is false once the address is confirmed', () => {
    expect(accountNeedsEmailConfirm({ user, emailVerified: true })).toBe(false);
  });

  it('is false for a Google account', () => {
    expect(
      accountNeedsEmailConfirm({ user: { ...user, providerData: [{ providerId: 'google.com' }] }, emailVerified: false }),
    ).toBe(false);
  });

  it('reads an unknown confirmation state as confirmed', () => {
    expect(accountNeedsEmailConfirm({ user, emailVerified: undefined })).toBe(false);
  });

  it('reads a user with no provider list as not asked', () => {
    expect(accountNeedsEmailConfirm({ user: { email: 'a@example.com' }, emailVerified: false })).toBe(false);
  });
});

describe('emailConfirmScreenUp', () => {
  const base = { uid: 'u1', needs: true as boolean | undefined, onboarded: false, continuedUids: [] as string[] };

  it('is up for an account that needs confirmation, before onboarding', () => {
    expect(emailConfirmScreenUp(base)).toBe(true);
  });

  it('is not up with no user', () => {
    expect(emailConfirmScreenUp({ ...base, uid: null })).toBe(false);
  });

  it('is not up for an account that is not asked', () => {
    expect(emailConfirmScreenUp({ ...base, needs: false })).toBe(false);
  });

  it('is not up once the uid has continued', () => {
    expect(emailConfirmScreenUp({ ...base, continuedUids: ['u1'] })).toBe(false);
  });

  it('is not up for an account that has finished onboarding (it meets the line instead)', () => {
    expect(emailConfirmScreenUp({ ...base, onboarded: true })).toBe(false);
  });

  it('reads an unknown answer (a `{ user }`-only context) as not asked', () => {
    expect(emailConfirmScreenUp({ ...base, needs: undefined })).toBe(false);
  });
});

describe('confirmLineKey', () => {
  const now = Date.parse('2026-11-26T18:00:00Z');
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toUTCString();

  it('does not claim a link was sent to an account made long ago with no send this load', () => {
    expect(confirmLineKey({ linkSent: false, createdAt: hoursAgo(24 * 30), now })).toBe('lineUnsent');
  });

  it('says a link was sent once a send succeeded in this page load', () => {
    expect(confirmLineKey({ linkSent: true, createdAt: hoursAgo(24 * 30), now })).toBe('line');
  });

  it('says a link was sent to an account made in the last 24 hours (its sign-up sent one)', () => {
    expect(confirmLineKey({ linkSent: false, createdAt: hoursAgo(23), now })).toBe('line');
  });

  it('the 24 hours end exactly at the window', () => {
    expect(LINK_SENT_WINDOW_MS).toBe(24 * 3_600_000);
    expect(confirmLineKey({ linkSent: false, createdAt: new Date(now - LINK_SENT_WINDOW_MS).toUTCString(), now })).toBe('lineUnsent');
  });

  it('reads a missing or unreadable creation time as long ago', () => {
    expect(confirmLineKey({ linkSent: false, createdAt: undefined, now })).toBe('lineUnsent');
    expect(confirmLineKey({ linkSent: false, createdAt: 'not a date', now })).toBe('lineUnsent');
  });
});

describe('linkKnownSent (the rule the line and the screen share)', () => {
  const now = Date.parse('2026-11-26T18:00:00Z');
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toUTCString();

  it('is false for an account made long ago with no send this load', () => {
    expect(linkKnownSent({ linkSent: false, createdAt: hoursAgo(24 * 30), now })).toBe(false);
  });

  it('is true once a send succeeded in this page load', () => {
    expect(linkKnownSent({ linkSent: true, createdAt: undefined, now })).toBe(true);
  });

  it('is true for an account made in the last 24 hours', () => {
    expect(linkKnownSent({ linkSent: false, createdAt: hoursAgo(1), now })).toBe(true);
  });

  it('agrees with confirmLineKey', () => {
    for (const args of [
      { linkSent: false, createdAt: hoursAgo(48), now },
      { linkSent: false, createdAt: hoursAgo(2), now },
      { linkSent: true, createdAt: hoursAgo(48), now },
    ]) {
      expect(confirmLineKey(args) === 'line').toBe(linkKnownSent(args));
    }
  });
});

describe('resendCopyKeys (the button and its result, on the screen and the line)', () => {
  it('with no link known sent, the button offers a first send', () => {
    expect(resendCopyKeys({ linkKnown: false, status: 'idle', sentWasFirst: false }))
      .toEqual({ button: 'send', result: null });
  });

  it('with a link known sent, the button offers to send again', () => {
    expect(resendCopyKeys({ linkKnown: true, status: 'idle', sentWasFirst: false }))
      .toEqual({ button: 'resend', result: null });
  });

  it('shows the pending text while a send is out, either way', () => {
    expect(resendCopyKeys({ linkKnown: false, status: 'sending', sentWasFirst: false }).button).toBe('resending');
    expect(resendCopyKeys({ linkKnown: true, status: 'sending', sentWasFirst: false }).button).toBe('resending');
  });

  it('a first send that succeeds says Sent, and the button turns to Resend', () => {
    expect(resendCopyKeys({ linkKnown: true, status: 'sent', sentWasFirst: true }))
      .toEqual({ button: 'resend', result: 'sentFirst' });
  });

  it('a send after a known one says Sent again', () => {
    expect(resendCopyKeys({ linkKnown: true, status: 'sent', sentWasFirst: false }))
      .toEqual({ button: 'resend', result: 'resent' });
  });

  it('a failed send says so and keeps the button wording', () => {
    expect(resendCopyKeys({ linkKnown: false, status: 'failed', sentWasFirst: false }))
      .toEqual({ button: 'send', result: 'resendFailed' });
    expect(resendCopyKeys({ linkKnown: true, status: 'failed', sentWasFirst: false }))
      .toEqual({ button: 'resend', result: 'resendFailed' });
  });
});

describe('focusCheckDue (the focus and tab-return throttle)', () => {
  it('is 60 seconds', () => {
    expect(FOCUS_CHECK_INTERVAL_MS).toBe(60_000);
  });

  it('is due when no focus check has run', () => {
    expect(focusCheckDue(null, 1000)).toBe(true);
  });

  it('is not due inside the interval', () => {
    expect(focusCheckDue(1000, 1000)).toBe(false);
    expect(focusCheckDue(1000, 1000 + FOCUS_CHECK_INTERVAL_MS - 1)).toBe(false);
  });

  it('is due once the interval has passed', () => {
    expect(focusCheckDue(1000, 1000 + FOCUS_CHECK_INTERVAL_MS)).toBe(true);
  });

  it('is due when the clock went back past the last check', () => {
    expect(focusCheckDue(10_000, 5_000)).toBe(true);
  });
});

describe('resendCooldownSeed', () => {
  const now = Date.parse('2026-11-26T18:00:00Z');

  it('treats a sign-up inside the cooldown as the last send', () => {
    const created = now - 5_000;
    expect(resendCooldownSeed(new Date(created).toUTCString(), now)).toBe(created);
  });

  it('seeds nothing once the cooldown has passed since sign-up', () => {
    expect(resendCooldownSeed(new Date(now - RESEND_COOLDOWN_MS).toUTCString(), now)).toBeNull();
  });

  it('seeds nothing with no or an unreadable creation time', () => {
    expect(resendCooldownSeed(undefined, now)).toBeNull();
    expect(resendCooldownSeed('garbage', now)).toBeNull();
  });

  it('never holds the button past the cooldown on a creation time slightly ahead of this clock', () => {
    expect(resendCooldownSeed(new Date(now + 10_000).toUTCString(), now)).toBe(now);
  });
});

describe('justConfirmed', () => {
  it('is true when the same account goes from asked to confirmed', () => {
    expect(justConfirmed({ uid: 'u1', needs: true }, { uid: 'u1', needs: false, emailVerified: true })).toBe(true);
  });

  it('is false on the first look', () => {
    expect(justConfirmed(null, { uid: 'u1', needs: false, emailVerified: true })).toBe(false);
  });

  it('is false for a different account (a switch, or a confirmed account signing in)', () => {
    expect(justConfirmed({ uid: 'u1', needs: true }, { uid: 'u2', needs: false, emailVerified: true })).toBe(false);
    expect(justConfirmed({ uid: undefined, needs: false }, { uid: 'u1', needs: false, emailVerified: true })).toBe(false);
  });

  it('is false while still asked, or when the answer was never known', () => {
    expect(justConfirmed({ uid: 'u1', needs: true }, { uid: 'u1', needs: true, emailVerified: false })).toBe(false);
    expect(justConfirmed({ uid: 'u1', needs: undefined }, { uid: 'u1', needs: false, emailVerified: true })).toBe(false);
  });

  it('is false when it stops asking without a confirmation', () => {
    expect(justConfirmed({ uid: 'u1', needs: true }, { uid: 'u1', needs: false, emailVerified: false })).toBe(false);
  });
});

describe('confirmedToastStep', () => {
  it('shows at once when the app is up at the moment of confirmation', () => {
    expect(confirmedToastStep({ pendingUid: null, uid: 'u1', confirmedNow: true, appUp: true }))
      .toEqual({ show: true, pendingUid: null });
  });

  it('holds the toast for the uid while the screen, onboarding or the gate is up', () => {
    expect(confirmedToastStep({ pendingUid: null, uid: 'u1', confirmedNow: true, appUp: false }))
      .toEqual({ show: false, pendingUid: 'u1' });
    expect(confirmedToastStep({ pendingUid: 'u1', uid: 'u1', confirmedNow: false, appUp: false }))
      .toEqual({ show: false, pendingUid: 'u1' });
  });

  it('shows the held toast once the app is up for that uid, and then holds nothing', () => {
    expect(confirmedToastStep({ pendingUid: 'u1', uid: 'u1', confirmedNow: false, appUp: true }))
      .toEqual({ show: true, pendingUid: null });
  });

  it('drops the held toast on a sign-out or an account switch', () => {
    expect(confirmedToastStep({ pendingUid: 'u1', uid: undefined, confirmedNow: false, appUp: false }))
      .toEqual({ show: false, pendingUid: null });
    expect(confirmedToastStep({ pendingUid: 'u1', uid: 'u2', confirmedNow: false, appUp: true }))
      .toEqual({ show: false, pendingUid: null });
  });

  it('shows nothing with nothing held and no confirmation', () => {
    expect(confirmedToastStep({ pendingUid: null, uid: 'u1', confirmedNow: false, appUp: true }))
      .toEqual({ show: false, pendingUid: null });
  });
});

describe('continued uids storage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  });

  it('reads empty when nothing is stored', () => {
    expect(loadContinuedUids()).toEqual([]);
  });

  it('saves and loads a uid', () => {
    saveContinuedUid('u1');
    expect(loadContinuedUids()).toEqual(['u1']);
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual(['u1']);
  });

  it('keeps earlier uids and does not duplicate', () => {
    saveContinuedUid('u1');
    saveContinuedUid('u2');
    saveContinuedUid('u1');
    expect(loadContinuedUids()).toEqual(['u1', 'u2']);
  });

  it('reads empty from a broken value', () => {
    localStorage.setItem(KEY, '{not json');
    expect(loadContinuedUids()).toEqual([]);
  });

  it('reads empty from a value that is not an array of strings', () => {
    localStorage.setItem(KEY, '{"a":1}');
    expect(loadContinuedUids()).toEqual([]);
    localStorage.setItem(KEY, '[1,"u1"]');
    expect(loadContinuedUids()).toEqual(['u1']);
  });

  it('does not throw when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadContinuedUids()).toEqual([]);
    expect(() => saveContinuedUid('u1')).not.toThrow();
  });
});

describe('canResend', () => {
  it('is 30 seconds', () => {
    expect(RESEND_COOLDOWN_MS).toBe(30_000);
  });

  it('is true when nothing was sent yet', () => {
    expect(canResend(null, 1000)).toBe(true);
  });

  it('is false inside the cooldown', () => {
    expect(canResend(1000, 1000 + RESEND_COOLDOWN_MS - 1)).toBe(false);
  });

  it('is true once the cooldown has passed', () => {
    expect(canResend(1000, 1000 + RESEND_COOLDOWN_MS)).toBe(true);
  });
});

describe('fillEmail', () => {
  it('replaces the placeholder', () => {
    expect(fillEmail('We sent a link to {email}.', 'a@example.com')).toBe('We sent a link to a@example.com.');
  });

  it('replaces every placeholder', () => {
    expect(fillEmail('{email} and {email}', 'a@b.c')).toBe('a@b.c and a@b.c');
  });

  it('inserts an address with dollar signs literally', () => {
    expect(fillEmail('to {email}', "a$&b@example.com")).toBe('to a$&b@example.com');
  });
});
