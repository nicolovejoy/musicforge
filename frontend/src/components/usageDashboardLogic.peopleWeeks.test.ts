// #479: the people panel's remainder — people per Pacific week beside the
// people-per-day strip, and the "First seen in the last 30 days" list under
// the people table. Both read the Activity panel's own 30d stream.
import { describe, it, expect } from 'vitest';
import {
  activityPeople,
  computeActivity,
  filterByPlatform,
  keepActivity,
  newcomers,
  peoplePerDay,
  peoplePerWeek,
  SESSION_GAP_MS,
  type TelemetryDoc,
} from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'app_open', receivedAt: at('2026-10-20T18:00:00Z'), ...over });

describe('peoplePerWeek', () => {
  // now = Tue 2026-11-03 12:00 PST. Ten days cover 2026-10-25 (a Sunday) to
  // 2026-11-03, so three Monday-to-Sunday weeks intersect the window: the
  // one ending 10-25 (one day in the window), 10-26 to 11-01 (whole), and
  // 11-02 to 11-08 (the current week). 2026-11-01 is the fall-back Sunday.
  const now = at('2026-11-03T20:00:00Z');

  it('lists the weeks that intersect the window, oldest first, with the edge weeks partial', () => {
    expect(peoplePerWeek([], 10, now)).toEqual([
      { weekStart: '2026-10-19', weekEnd: '2026-10-25', people: 0, partial: true },
      { weekStart: '2026-10-26', weekEnd: '2026-11-01', people: 0, partial: false },
      { weekStart: '2026-11-02', weekEnd: '2026-11-08', people: 0, partial: true },
    ]);
  });

  it('buckets by the Pacific calendar week, not the UTC date, across the DST change', () => {
    const docs = [
      // Sun 10-25 23:00 PDT — Monday 10-26 in UTC.
      doc({ displayName: 'Ana', receivedAt: at('2026-10-26T06:00:00Z') }),
      // Sun 11-01 23:30 PST — Monday 11-02 in UTC.
      doc({ displayName: 'Ben', receivedAt: at('2026-11-02T07:30:00Z') }),
      // Mon 11-02 00:30 PST.
      doc({ displayName: 'Cy', receivedAt: at('2026-11-02T08:30:00Z') }),
      // 01:30 on 11-01, twice: once in PDT, once in the repeated hour in PST.
      doc({ displayName: 'Dana', receivedAt: at('2026-11-01T08:30:00Z') }),
      doc({ displayName: 'Dana', receivedAt: at('2026-11-01T09:30:00Z') }),
    ];
    expect(peoplePerWeek(docs, 10, now).map((w) => [w.weekStart, w.people])).toEqual([
      ['2026-10-19', 1],
      ['2026-10-26', 2],
      ['2026-11-02', 1],
    ]);
  });

  it('counts one person once a week, and in every week they were active', () => {
    const docs = [
      doc({ displayName: 'Ana', receivedAt: at('2026-10-27T18:00:00Z') }),
      doc({ displayName: 'Ana', receivedAt: at('2026-10-29T18:00:00Z') }),
      doc({ displayName: 'Ana', receivedAt: at('2026-11-03T18:00:00Z') }),
    ];
    expect(peoplePerWeek(docs, 10, now).map((w) => w.people)).toEqual([0, 1, 1]);
  });

  it('ignores rows outside the window and events the panel does not count', () => {
    const docs = [
      doc({ displayName: 'Old', receivedAt: at('2026-10-24T18:00:00Z') }),
      doc({ event: 'band_join', displayName: 'Joiner', receivedAt: at('2026-10-27T18:00:00Z') }),
      doc({ event: 'signin_done', displayName: 'Signer', provider: 'apple', receivedAt: at('2026-10-27T18:00:00Z') }),
      doc({ receivedAt: at('2026-10-27T18:00:00Z') }), // no identity at all
    ];
    expect(peoplePerWeek(docs, 10, now).map((w) => w.people)).toEqual([0, 0, 0]);
  });

  it('marks the current week partial even on its Sunday', () => {
    // Sun 2026-11-01 12:00 PST: the week 10-26 to 11-01 is not over yet.
    const weeks = peoplePerWeek([], 7, at('2026-11-01T20:00:00Z'));
    expect(weeks).toEqual([{ weekStart: '2026-10-26', weekEnd: '2026-11-01', people: 0, partial: true }]);
  });

  it('does not mark an oldest week partial when the window starts on its Monday', () => {
    // Sun 2026-11-01 12:00 PST, 14 days: 10-19 (a Monday) to 11-01.
    expect(peoplePerWeek([], 14, at('2026-11-01T20:00:00Z')).map((w) => [w.weekStart, w.partial])).toEqual([
      ['2026-10-19', false],
      ['2026-10-26', true],
    ]);
  });

  it('keeps the current week after 5pm Pacific on a Sunday, when UTC is already Monday', () => {
    // Sun 2026-10-25 18:30 PDT is Mon 2026-10-26 01:30 UTC.
    const evening = at('2026-10-26T01:30:00Z');
    expect(peoplePerWeek([doc({ displayName: 'Ana', receivedAt: evening })], 7, evening)).toEqual([
      { weekStart: '2026-10-19', weekEnd: '2026-10-25', people: 1, partial: true },
    ]);
  });

  it('marks the current week partial on its Monday and covers a 30-day window in five or six weeks', () => {
    const weeks = peoplePerWeek([], 30, at('2026-11-02T20:00:00Z')); // Mon 11-02
    expect(weeks[weeks.length - 1]).toEqual({ weekStart: '2026-11-02', weekEnd: '2026-11-08', people: 0, partial: true });
    expect(weeks[0].weekStart).toBe('2026-09-28');
    expect(weeks[0].partial).toBe(true);
    expect(weeks).toHaveLength(6);
    expect(weeks.slice(1, -1).every((w) => !w.partial)).toBe(true);
  });
});

describe('newcomers', () => {
  const windowStart = at('2026-10-01T00:00:00Z').getTime();

  it('lists a person whose earliest row is inside the window, and leaves out one seen before it', () => {
    const docs = [
      doc({ displayName: 'Returning', receivedAt: at('2026-09-30T23:00:00Z') }),
      doc({ displayName: 'Returning', receivedAt: at('2026-10-10T18:00:00Z') }),
      doc({ displayName: 'New', receivedAt: at('2026-10-05T18:00:00Z') }),
      doc({ event: 'song_open', displayName: 'New', songTitle: 'Sunny', receivedAt: at('2026-10-06T18:00:00Z') }),
    ];
    const rows = newcomers(docs, windowStart);
    expect(rows.map((r) => r.name)).toEqual(['New']);
    expect(rows[0].firstSeen).toEqual(at('2026-10-05T18:00:00Z'));
    expect(rows[0].lastSeen).toEqual(at('2026-10-06T18:00:00Z'));
    expect(rows[0].personKey).toBe('name:New');
  });

  it('counts sessions over the one-hour gap, as the people table does', () => {
    const t0 = at('2026-10-05T18:00:00Z').getTime();
    const docs = [
      doc({ displayName: 'New', receivedAt: new Date(t0) }),
      doc({ displayName: 'New', receivedAt: new Date(t0 + SESSION_GAP_MS) }),
      doc({ displayName: 'New', receivedAt: new Date(t0 + 3 * SESSION_GAP_MS) }),
    ];
    expect(newcomers(docs, windowStart)[0].sessions).toBe(2);
  });

  it('takes the provider from the most recent signin_done row, and has none without one', () => {
    const docs = [
      doc({ displayName: 'Two', receivedAt: at('2026-10-05T18:00:00Z') }),
      doc({ event: 'signin_done', displayName: 'Two', provider: 'apple', receivedAt: at('2026-10-09T18:00:00Z') }),
      doc({ event: 'signin_done', displayName: 'Two', provider: 'google', receivedAt: at('2026-10-07T18:00:00Z') }),
      doc({ displayName: 'None', receivedAt: at('2026-10-04T18:00:00Z') }),
    ];
    const rows = newcomers(docs, windowStart);
    expect(rows.find((r) => r.name === 'Two')?.provider).toBe('apple');
    expect(rows.find((r) => r.name === 'None')?.provider).toBeUndefined();
  });

  it('joins the provider on the same key as the activity rows, uid when there is no name (#815)', () => {
    // The beacon row carries only the verified uid, like every activity row,
    // so before name enrichment both sides key on the uid.
    const docs = [
      doc({ uid: 'u-1', receivedAt: at('2026-10-05T18:00:00Z') }),
      doc({ event: 'signin_done', uid: 'u-1', provider: 'google', receivedAt: at('2026-10-05T17:59:00Z') }),
      doc({ uid: 'u-2', receivedAt: at('2026-10-06T18:00:00Z') }),
    ];
    const rows = newcomers(docs, windowStart);
    expect(rows.find((r) => r.key === 'u-1')?.provider).toBe('google');
    expect(rows.find((r) => r.key === 'u-2')?.provider).toBeUndefined();
  });

  it('does not list someone whose only row is a sign-in', () => {
    const docs = [
      doc({ event: 'signin_done', displayName: 'Signer', provider: 'email', receivedAt: at('2026-10-05T18:00:00Z') }),
    ];
    expect(newcomers(docs, windowStart)).toEqual([]);
  });

  it('orders newest first seen first', () => {
    const docs = [
      doc({ displayName: 'Early', receivedAt: at('2026-10-02T18:00:00Z') }),
      doc({ displayName: 'Early', receivedAt: at('2026-10-20T18:00:00Z') }),
      doc({ displayName: 'Late', receivedAt: at('2026-10-15T18:00:00Z') }),
      doc({ displayName: 'Middle', receivedAt: at('2026-10-08T18:00:00Z') }),
    ];
    expect(newcomers(docs, windowStart).map((r) => r.name)).toEqual(['Late', 'Middle', 'Early']);
  });

  it('follows the platform toggle: an iPad first row counts only under iPad app', () => {
    const docs = [
      doc({ displayName: 'Both', platform: 'ios', receivedAt: at('2026-09-30T20:00:00Z') }),
      doc({ displayName: 'Both', platform: 'web', receivedAt: at('2026-10-12T18:00:00Z') }),
    ];
    expect(newcomers(filterByPlatform(docs, 'all'), windowStart)).toEqual([]);
    expect(newcomers(filterByPlatform(docs, 'ios'), windowStart)).toEqual([]);
    expect(newcomers(filterByPlatform(docs, 'web'), windowStart).map((r) => r.name)).toEqual(['Both']);
  });

  it('is empty for an empty stream', () => {
    expect(newcomers([], windowStart)).toEqual([]);
  });
});

describe('signin_done rows in the 30d stream (#815)', () => {
  const now = at('2026-10-21T21:00:00Z');
  const only = [doc({ event: 'signin_done', uid: 'u-1', provider: 'google', receivedAt: at('2026-10-20T18:00:00Z') })];

  it('keepActivity keeps them beside the three activity events and still drops the diagnostics', () => {
    const keeps = (event: TelemetryDoc['event']) => keepActivity(doc({ event }));
    expect(keeps('signin_done')).toBe(true);
    expect(keeps('page_view')).toBe(true);
    expect(keeps('app_open')).toBe(true);
    expect(keeps('song_open')).toBe(true);
    expect(keeps('pdf_load_ok')).toBe(false);
    expect(keeps('groove_lead')).toBe(false);
  });

  it('a stream of one sign-in row lists nobody and counts zero users', () => {
    expect(activityPeople(only)).toEqual([]);
    expect(computeActivity(only).users).toBe(0);
    expect(peoplePerDay(only, 30, now).every((d) => d.people === 0)).toBe(true);
    expect(peoplePerWeek(only, 30, now).every((w) => w.people === 0)).toBe(true);
    expect(newcomers(only, at('2026-09-21T00:00:00Z').getTime())).toEqual([]);
  });

  it('a sign-in row beside a person\'s activity adds no person and no session', () => {
    const docs = [
      doc({ uid: 'u-1', receivedAt: at('2026-10-20T18:00:00Z') }),
      ...only,
      doc({ event: 'signin_done', uid: 'u-2', provider: 'apple', receivedAt: at('2026-10-20T19:00:00Z') }),
    ];
    expect(computeActivity(docs).users).toBe(1);
    const people = activityPeople(docs);
    expect(people.map((p) => [p.key, p.sessions])).toEqual([['u-1', 1]]);
    expect(peoplePerDay(docs, 30, now).reduce((n, d) => n + d.people, 0)).toBe(1);
  });
});
