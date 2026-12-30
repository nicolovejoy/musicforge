import { describe, expect, it } from 'vitest';
import { OWN_SWITCH_DEFAULT, type GlobalSwitches } from '@/contexts/globalSwitchLogic';
import {
  accountsSeen,
  buildDeviceRenderAccounts,
  drawnByAccount,
  edgesOf,
  noticeOf,
  ownFlagFromDoc,
  pacificDateTime,
  SIGN_UP_STAMP_MS,
  type AccountProfile,
  type DeviceRenderInput,
} from './deviceRenderAccountsLogic';
import type { TelemetryDoc } from './usageDashboardLogic';

const row = (event: TelemetryDoc['event'], iso: string, extra: Partial<TelemetryDoc> = {}): TelemetryDoc => ({
  event,
  receivedAt: new Date(iso),
  ...extra,
});

const ON: GlobalSwitches = { renderOnDevice: true, deviceLibrary: true, heldCopyRefresh: true };
const OFF_FOR_EVERYONE: GlobalSwitches = { renderOnDevice: false, deviceLibrary: true, heldCopyRefresh: true };
const CREATED = new Date('2026-09-01T00:00:00Z');
const FLAG_ON = { on: true, set: true };
const FLAG_OFF = { on: false, set: true };

const profile = (extra: Partial<Extract<AccountProfile, { kind: 'read' }>> = {}): AccountProfile => ({
  kind: 'read',
  createdAt: CREATED,
  noticeSeenAt: undefined,
  lastImportedRelease: undefined,
  ...extra,
});
const held = (importedAt = '2026-11-18T00:00:00Z') => ({ ordinal: 12, tag: 'bundle-12', importedAt });
const drew = (iso: string) => new Map([['u1', { here: 1, server: 0, lastOnDevicePath: new Date(iso) }]]);

/** One account, u1, with the default passed in: no test here pins today's OWN_SWITCH_DEFAULT. */
const build = (extra: Partial<DeviceRenderInput> = {}) =>
  buildDeviceRenderAccounts({
    accounts: [{ uid: 'u1', lastSeen: new Date('2026-11-21T20:00:00Z') }],
    profiles: { u1: profile() },
    ownFlags: {},
    global: ON,
    drawn: new Map(),
    ownDefault: false,
    ...extra,
  });

const only = (extra: Partial<DeviceRenderInput> = {}) => build(extra).rows[0];

it('pacificDateTime shows the Pacific day, not the UTC one', () => {
  expect(pacificDateTime(new Date('2026-11-22T04:30:00Z'))).toBe('2026-11-21 8:30 PM');
});

it('accountsSeen lists each verified account once, latest first', () => {
  expect(accountsSeen([
    row('app_open', '2026-11-20T10:00:00Z', { uid: 'a' }),
    row('app_open', '2026-11-21T10:00:00Z', { uid: 'b' }),
    row('song_open', '2026-11-19T10:00:00Z', { uid: 'b' }),
    row('app_open', '2026-11-21T11:00:00Z', { anonId: 'x' }),
    row('app_open', '2026-11-21T11:00:00Z', { uid: ' ' }),
    row('app_open', '2026-11-21T12:00:00Z', { uid: 'c', matchedByDevice: true }),
  ])).toEqual([
    { uid: 'b', lastSeen: new Date('2026-11-21T10:00:00Z') },
    { uid: 'a', lastSeen: new Date('2026-11-20T10:00:00Z') },
  ]);
});

it('drawnByAccount counts charts drawn here and by the server, and dates the device path: a chart drawn here, or a fallback', () => {
  const out = drawnByAccount([
    row('pdf_load_ok', '2026-11-21T10:00:00Z', { uid: 'a', engravedHere: true }),
    row('pdf_load_ok', '2026-11-21T09:00:00Z', { uid: 'a' }),
    row('engrave_fallback', '2026-11-21T11:00:00Z', { uid: 'a', reason: 'compile' }),
    row('pdf_load_ok', '2026-11-21T12:00:00Z', { uid: 'b', cached: 'true' }),
    row('song_open', '2026-11-21T12:00:00Z', { uid: 'c' }),
    row('pdf_load_ok', '2026-11-21T10:00:00Z', { uid: 'd', engravedHere: true, matchedByDevice: true }),
  ]);
  expect([...out]).toEqual([
    ['a', { here: 1, server: 1, lastOnDevicePath: new Date('2026-11-21T11:00:00Z') }],
    ['b', { here: 0, server: 1, lastOnDevicePath: undefined }],
  ]);
});

it('ownFlagFromDoc keeps whether the doc held a boolean; without one it reads as the default', () => {
  expect(ownFlagFromDoc({ renderOnDevice: false }, true)).toEqual({ on: false, set: true });
  expect(ownFlagFromDoc({ renderOnDevice: true }, false)).toEqual({ on: true, set: true });
  expect(ownFlagFromDoc(undefined, false)).toEqual({ on: false, set: false });
  expect(ownFlagFromDoc({ renderOnDevice: 'false' }, true)).toEqual({ on: true, set: false });
  expect(ownFlagFromDoc(undefined)).toEqual({ on: OWN_SWITCH_DEFAULT, set: false });
});

it('ownFlagFromDoc keeps the set time from a Timestamp or a Date, and drops one that is not a date', () => {
  const at = new Date('2026-11-23T20:00:00Z');
  expect(ownFlagFromDoc({ renderOnDevice: false, setAt: { toDate: () => at } })).toEqual({ on: false, set: true, setAt: at });
  expect(ownFlagFromDoc({ renderOnDevice: false, setAt: at })).toEqual({ on: false, set: true, setAt: at });
  expect(ownFlagFromDoc({ renderOnDevice: false, setAt: 'yesterday' })).toEqual({ on: false, set: true });
  expect(ownFlagFromDoc({ renderOnDevice: false, setAt: { toDate: () => new Date('x') } })).toEqual({ on: false, set: true });
});

describe('edges: an own flag that says off, against what came after it was set (#1051)', () => {
  const setAt = new Date('2026-11-23T20:00:00Z');
  const off = { on: false, set: true, setAt };
  const drawnAt = (iso: string) => ({ here: 1, server: 0, lastOnDevicePath: new Date(iso) });
  const seen = (iso: string) => ({ kind: 'seen' as const, at: new Date(iso) });

  it('marks a device-path row and a notice closed after the flag was set', () => {
    expect(edgesOf(off, drawnAt('2026-11-23T20:00:05Z'), seen('2026-11-23T21:00:00Z'))).toEqual([
      { kind: 'drewWhileOff', at: new Date('2026-11-23T20:00:05Z') },
      { kind: 'noticeWhileOff', at: new Date('2026-11-23T21:00:00Z') },
    ]);
  });

  it('nothing before the flag was set, at the same instant, or with no device-path row', () => {
    expect(edgesOf(off, drawnAt('2026-11-23T19:59:00Z'), seen('2026-11-23T20:00:00Z'))).toEqual([]);
    expect(edgesOf(off, { here: 0, server: 3, lastOnDevicePath: undefined }, { kind: 'notSeen' })).toEqual([]);
    expect(edgesOf(off, undefined, { kind: 'seen', at: undefined })).toEqual([]);
  });

  it('nothing for a flag that is on, not set, not read, or has no set time: the order is not known', () => {
    const late = drawnAt('2026-11-24T00:00:00Z');
    const lateSeen = seen('2026-11-24T00:00:00Z');
    expect(edgesOf({ on: true, set: true, setAt }, late, lateSeen)).toEqual([]);
    expect(edgesOf({ on: false, set: false, setAt }, late, lateSeen)).toEqual([]);
    expect(edgesOf(undefined, late, lateSeen)).toEqual([]);
    expect(edgesOf({ on: false, set: true }, late, lateSeen)).toEqual([]);
  });

  it('a row carries its edges and the summary counts the rows that have one', () => {
    const out = build({
      profiles: { u1: profile({ noticeSeenAt: '2026-11-23T21:00:00.000Z' }) },
      ownFlags: { u1: off },
      drawn: new Map([['u1', drawnAt('2026-11-23T20:30:00Z')]]),
    });
    expect(out.rows[0].edges.map((e) => e.kind)).toEqual(['drewWhileOff', 'noticeWhileOff']);
    expect(out.summary.withEdges).toBe(1);
    expect(build({ ownFlags: { u1: off } }).summary.withEdges).toBe(0);
  });
});

it('noticeOf', () => {
  const at = (ms: number) => noticeOf(profile({ noticeSeenAt: new Date(CREATED.getTime() + ms).toISOString() })).kind;
  expect(noticeOf(undefined)).toEqual({ kind: 'unread' });
  expect(noticeOf({ kind: 'failed' })).toEqual({ kind: 'unread' });
  expect(noticeOf({ kind: 'none' })).toEqual({ kind: 'noProfile' });
  expect(noticeOf(profile())).toEqual({ kind: 'notSeen' });
  expect(noticeOf(profile({ noticeSeenAt: '2026-11-22T04:30:00.000Z' }))).toEqual({ kind: 'seen', at: new Date('2026-11-22T04:30:00Z') });
  expect(noticeOf(profile({ noticeSeenAt: 'soon' }))).toEqual({ kind: 'seen', at: undefined });
  expect([at(-SIGN_UP_STAMP_MS), at(SIGN_UP_STAMP_MS), at(SIGN_UP_STAMP_MS + 1)]).toEqual(['signUp', 'signUp', 'seen']);
});

describe('the own switch', () => {
  it('is the flag when it was read, even against newer evidence, which stays beside it', () => {
    const r = only({ ownFlags: { u1: FLAG_OFF }, drawn: drew('2026-11-21T10:00:00Z'), ownDefault: true });
    expect([r.switchState, r.expected.path, r.drawn?.here]).toEqual([{ kind: 'own', on: false, set: true }, 'server', 1]);
  });

  it('is on as of the newest of: the device path, a seen notice, a recorded import', () => {
    const drawn = drew('2026-11-20T10:00:00Z');
    expect(only({ drawn, profiles: { u1: profile({ lastImportedRelease: held() }) } }).switchState)
      .toEqual({ kind: 'onAsOf', at: new Date('2026-11-20T10:00:00Z'), by: 'path' });
    expect(only({ drawn, profiles: { u1: profile({ noticeSeenAt: '2026-11-21T10:00:00Z' }) } }).switchState)
      .toEqual({ kind: 'onAsOf', at: new Date('2026-11-21T10:00:00Z'), by: 'notice' });
    expect(only({ profiles: { u1: profile({ lastImportedRelease: held() }) } }).switchState)
      .toEqual({ kind: 'onAsOf', at: new Date('2026-11-18T00:00:00Z'), by: 'import' });
  });

  it('takes the default from OWN_SWITCH_DEFAULT when none is passed', () => {
    expect(only({ ownDefault: undefined }).switchState).toEqual({ kind: 'default', on: OWN_SWITCH_DEFAULT });
  });
});

describe.each([false, true])('with nothing known of the own flag, the default being %s', (ownDefault) => {
  const path = ownDefault ? 'device' : 'server';

  it('reads as the default, and the path says it is by the default', () => {
    const r = only({ ownDefault });
    expect(r.switchState).toEqual({ kind: 'default', on: ownDefault });
    expect(r.expected).toEqual({ path, rest: path, byDefault: true });
  });

  it('a sign-up stamp, a release with no date and a missing profile are no sign of the switch', () => {
    for (const p of [
      profile({ noticeSeenAt: CREATED.toISOString() }),
      profile({ lastImportedRelease: held('') }),
      { kind: 'none' } as const,
    ]) expect(only({ ownDefault, profiles: { u1: p } }).switchState.kind).toBe('default');
  });

  // I1: signs that were never read are not signs that are absent.
  it.each([['failed', { kind: 'failed' } as const], ['not finished', undefined]])(
    'a profile read that %s is not read and not known, never a value', (_name, p) => {
      const r = only({ ownDefault, profiles: { u1: p } });
      expect([r.switchState, r.notice, r.library]).toEqual([{ kind: 'unread' }, { kind: 'unread' }, { kind: 'unread' }]);
      expect(r.expected).toMatchObject({ path: 'unknown', byDefault: false });
    });

  it('with the profile not read, a flag or a chart drawn here still decides the switch', () => {
    const profiles = { u1: { kind: 'failed' } as const };
    expect(only({ ownDefault, profiles, ownFlags: { u1: FLAG_OFF } }).expected.path).toBe('server');
    expect(only({ ownDefault, profiles, ownFlags: { u1: FLAG_ON } }).expected.path).toBe('unknown'); // a release in Drive decides
    expect(only({ ownDefault, profiles, drawn: drew('2026-11-21T10:00:00Z') }).switchState.kind).toBe('onAsOf');
  });

  it('off for everyone: the server for every row, and the own switch still reads as the own switch', () => {
    const off = { ownDefault, global: OFF_FOR_EVERYONE };
    const server = { path: 'server', rest: 'server', byDefault: false };
    expect([only({ ...off, ownFlags: { u1: FLAG_ON } }).switchState, only({ ...off, ownFlags: { u1: FLAG_ON } }).expected])
      .toEqual([{ kind: 'own', on: true, set: true }, server]);
    expect([only(off).switchState, only(off).expected]).toEqual([{ kind: 'default', on: ownDefault }, server]);
    expect(only({ ...off, profiles: {} }).expected).toEqual(server);
  });

  it('counts the accounts known to be on and not seen, the ones that may be, and the profiles missing or not read', () => {
    const profiles: Record<string, AccountProfile> = {
      seen: profile({ noticeSeenAt: '2026-11-21T10:00:00Z' }),
      flagged: profile(),
      signed: profile({ lastImportedRelease: held() }),
      viewerNoDoc: profile(),
      unsure: profile(),
      unsure2: profile(),
      born: profile({ noticeSeenAt: CREATED.toISOString() }),
      none: { kind: 'none' },
      failed: { kind: 'failed' },
    };
    const accounts = [...Object.keys(profiles), 'notFinished'].map((uid) => ({ uid, lastSeen: CREATED }));
    const ownFlags = { flagged: FLAG_ON, viewerNoDoc: { on: ownDefault, set: false } };
    const base = { accounts, profiles, ownFlags, ownDefault };
    // The viewer's own missing flag doc is known: it is the default.
    expect(build(base).summary).toEqual({ knownOnNotSeen: ownDefault ? 3 : 2, maybeOnNotSeen: 2, profilesUnread: 1, noProfile: 1, withEdges: 0 });
    expect(build({ ...base, global: OFF_FOR_EVERYONE }).summary)
      .toEqual({ knownOnNotSeen: 0, maybeOnNotSeen: 0, profilesUnread: 1, noProfile: 1, withEdges: 0 });
  });
});

describe('the path an account should be on', () => {
  const ownFlags = { u1: FLAG_ON };
  const profiles = { u1: profile({ lastImportedRelease: held() }) };
  const libraryOff = { renderOnDevice: true, deviceLibrary: false, heldCopyRefresh: true };

  it.each([
    ['on, nothing in Drive', { ownFlags }, 'device', 'device'],
    ['on, a release in Drive', { ownFlags, profiles }, 'drive', 'device'],
    ['on, no profile', { ownFlags, profiles: { u1: { kind: 'none' } as const } }, 'device', 'device'],
    ['on, the device library off', { ownFlags, global: libraryOff }, 'server', 'server'],
    ['on, the device library off, a release in Drive', { ownFlags, profiles, global: libraryOff }, 'drive', 'server'],
    ['off, a release in Drive', { ownFlags: { u1: FLAG_OFF }, profiles }, 'server', 'server'],
    ['on, the switches not readable (on, as in the app)', { ownFlags, global: null }, 'device', 'device'],
  ])('%s', (_name, input, path, rest) => {
    expect(only(input).expected).toEqual({ path, rest, byDefault: false });
  });
});

it('the library in Drive names the release and when it was imported', () => {
  const library = (p: AccountProfile) => only({ profiles: { u1: p } }).library;
  expect(library(profile({ lastImportedRelease: held('2026-11-22T04:30:00Z') })))
    .toEqual({ kind: 'held', tag: 'bundle-12', at: new Date('2026-11-22T04:30:00Z') });
  expect(library(profile({ lastImportedRelease: held('') }))).toEqual({ kind: 'held', tag: 'bundle-12', at: undefined });
  expect(library(profile())).toEqual({ kind: 'none' });
  expect(library({ kind: 'none' })).toEqual({ kind: 'noProfile' });
});
