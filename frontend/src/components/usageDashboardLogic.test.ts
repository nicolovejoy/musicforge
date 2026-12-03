import { normalizeTelemetryDoc, enrichTelemetryNames } from './usageDashboardLogic';
import { describe, it, expect } from 'vitest';
import {
  deviceBreakdown,
  buildFeed,
  topSongs,
  pacificDay,
  bucketByHourPacific,
  grooveSyncCounts,
  errorIdentityLabel,
  pdfFailureLabel,
  pdfFailureRows,
  pdfLatencyRows,
  percentile,
  formatMs,
  computeActivity,
  activityKey,
  activityPeople,
  docPlatform,
  filterByPlatform,
  SESSION_GAP_MS,
  peoplePerDay,
  grooveSessions,
  groovePersonLabel,
  iosBuildFromUserAgent,
  resolveBuild,
  buildsInField,
  type TelemetryDoc,
} from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'page_view', receivedAt: at('2026-08-30T18:00:00Z'), ...over });

describe('deviceBreakdown', () => {
  it('classifies iPad, Android, and Other', () => {
    const docs = [
      doc({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit' }),
      doc({ userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X510) AppleWebKit' }),
      doc({ userAgent: 'curl/8.0' }),
    ];
    const labels = Object.fromEntries(deviceBreakdown(docs).map(s => [s.label, s.count]));
    expect(labels['iPad']).toBe(1);
    expect(labels['Android']).toBe(1);
    expect(labels['Other']).toBe(1);
  });

  it('dedupes by visitor, not by event', () => {
    const docs = [
      doc({ anonId: 'a', userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0) X' }),
      doc({ anonId: 'a', userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0) X' }),
    ];
    expect(deviceBreakdown(docs)).toEqual([{ label: 'iPad', count: 1 }]);
  });
});

describe('buildFeed', () => {
  it('renders newest first with readable text', () => {
    const docs = [
      doc({ event: 'song_open', songTitle: 'All of Me', receivedAt: at('2026-08-30T18:00:00Z') }),
      doc({ event: 'band_join', bandCode: 'friday-band-2026', receivedAt: at('2026-08-30T19:00:00Z') }),
    ];
    const feed = buildFeed(docs);
    expect(feed[0].text).toContain('friday-band-2026');
    expect(feed[1].text).toContain('All of Me');
  });

  it('leads with the display name when present', () => {
    const docs = [
      doc({ event: 'song_open', songTitle: 'All of Me', displayName: 'Nico' }),
      doc({ event: 'band_join', bandCode: 'friday-band-2026', displayName: 'Nico' }),
    ];
    const feed = buildFeed(docs);
    expect(feed.map(r => r.text)).toContain('Nico opened "All of Me"');
    expect(feed.map(r => r.text)).toContain('Nico joined friday-band-2026');
  });

  it('falls back to the unnamed wording without a display name', () => {
    const docs = [
      doc({ event: 'song_open', songTitle: 'All of Me' }),
      doc({ event: 'band_join', bandCode: 'friday-band-2026' }),
    ];
    const feed = buildFeed(docs);
    expect(feed.map(r => r.text)).toContain('Opened "All of Me"');
    expect(feed.map(r => r.text)).toContain('Joined friday-band-2026');
  });

  it('leaves sign-in rows out: they feed the newcomers list, not the live feed (#815)', () => {
    const feed = buildFeed([
      doc({ event: 'signin_done', provider: 'google', displayName: 'Nico', receivedAt: at('2026-08-30T20:00:00Z') }),
      doc({ event: 'song_open', songTitle: 'All of Me', receivedAt: at('2026-08-30T18:00:00Z') }),
    ]);
    expect(feed.map(r => r.text)).toEqual(['Opened "All of Me"']);
  });

  it('carries the name and person key only when the text leads with the name', () => {
    const [named] = buildFeed([doc({ event: 'song_open', songTitle: 'All of Me', displayName: 'Nico', uid: 'u1' })]);
    expect(named).toMatchObject({ name: 'Nico', personKey: 'name:Nico', text: 'Nico opened "All of Me"' });

    // page_view never renders the name, so it must not claim one.
    const [view] = buildFeed([doc({ event: 'page_view', path: '/setlists', displayName: 'Nico' })]);
    expect(view.name).toBeUndefined();
    expect(view.personKey).toBeUndefined();

    const [anon] = buildFeed([doc({ event: 'song_open', songTitle: 'All of Me', anonId: 'a1' })]);
    expect(anon.name).toBeUndefined();
  });
});

describe('topSongs', () => {
  it('ranks by opens', () => {
    const docs = [
      doc({ event: 'song_open', songTitle: 'A' }),
      doc({ event: 'song_open', songTitle: 'B' }),
      doc({ event: 'song_open', songTitle: 'B' }),
    ];
    expect(topSongs(docs)[0]).toEqual({ title: 'B', opens: 2 });
  });
});

describe('pacificDay', () => {
  it('buckets a UTC evening into the Pacific calendar day (the 5pm rollover trap)', () => {
    // 2026-08-31T02:30Z is still 2026-08-30 in America/Los_Angeles.
    expect(pacificDay(new Date('2026-08-31T02:30:00Z'))).toBe('2026-08-30');
  });
});

describe('bucketByHourPacific', () => {
  it('renders midnight (hour 00) on the correct Pacific day, not 24 on the prior day', () => {
    // 2026-08-31T07:30Z is 2026-08-31 00:30 in America/Los_Angeles (Pacific midnight hour).
    // This is a regression test for the hour12/hourCycle bug where midnight rendered as "24" on the prior day.
    const docs = [
      doc({ receivedAt: at('2026-08-31T07:30:00Z') }),
    ];
    const buckets = bucketByHourPacific(docs);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].hourLabel).toBe('2026-08-31 00:00');
    expect(buckets[0].count).toBe(1);
  });
});

describe('groove sync', () => {
  const at = new Date('2026-08-30T18:00:00Z');

  it('counts leads and follows separately', () => {
    const docs: TelemetryDoc[] = [
      { event: 'groove_lead', groupId: 'g1', receivedAt: at },
      { event: 'groove_follow', groupId: 'g1', receivedAt: at },
      { event: 'groove_follow', groupId: 'g1', receivedAt: at },
      { event: 'song_open', songTitle: 'All of Me', receivedAt: at },
    ];
    expect(grooveSyncCounts(docs)).toEqual({ leads: 1, follows: 2 });
  });

  it('renders readable feed text for groove events', () => {
    const docs: TelemetryDoc[] = [
      { event: 'groove_lead', songTitle: 'All of Me', displayName: 'Sam', receivedAt: at },
      { event: 'groove_follow', displayName: 'Alex', receivedAt: at },
    ];
    const texts = buildFeed(docs).map(r => r.text);
    expect(texts).toContain('Sam started leading "All of Me"');
    expect(texts).toContain('Alex joined a Groove Sync session');
  });

  it('falls back to anonymous phrasing with no displayName', () => {
    const docs: TelemetryDoc[] = [
      { event: 'groove_lead', songTitle: 'Con Alma', receivedAt: at },
      { event: 'groove_follow', receivedAt: at },
    ];
    const texts = buildFeed(docs).map(r => r.text);
    expect(texts).toContain('Started leading "Con Alma"');
    expect(texts).toContain('Joined a Groove Sync session');
  });

  // #683: a lead on a user-held chart carries no songTitle.
  it('a groove_lead with no songTitle reads cleanly in the feed and the sessions panel', () => {
    const lead: TelemetryDoc = { event: 'groove_lead', groupId: 'g1', displayName: 'Sam', receivedAt: at };
    expect(buildFeed([lead]).map(r => r.text)).toEqual(['Sam started leading']);
    const [row] = grooveSessions([lead]);
    expect(row.leader).toBe('Sam');
    expect(row.firstSong).toBeUndefined();
  });
});

describe('pdfFailureLabel (#363)', () => {
  it('renders an http failure with its status code', () => {
    expect(pdfFailureLabel({ kind: 'http', status: '500' })).toBe('HTTP 500');
  });

  it('renders network as never reached server', () => {
    expect(pdfFailureLabel({ kind: 'network' })).toBe('never reached server');
  });

  it('renders timeout as timed out', () => {
    expect(pdfFailureLabel({ kind: 'timeout' })).toBe('timed out');
  });

  it('falls back to a generic http label when status is missing', () => {
    expect(pdfFailureLabel({ kind: 'http' })).toBe('HTTP error');
  });

  it('falls back to the raw kind, or "unknown", for anything unclassified', () => {
    expect(pdfFailureLabel({ kind: 'something-new' })).toBe('something-new');
    expect(pdfFailureLabel({})).toBe('unknown');
  });
});

describe('pdfFailureRows (#363)', () => {
  const at1 = new Date('2026-08-30T18:00:00Z');
  const at2 = new Date('2026-08-30T19:00:00Z');

  it('extracts pdf_load_failed docs, newest first', () => {
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_failed', songTitle: 'All of Me', kind: 'http', status: '500', ms: '1234', receivedAt: at1 },
      { event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'timeout', ms: '20000', receivedAt: at2 },
    ];
    const rows = pdfFailureRows(docs);
    expect(rows).toEqual([
      { at: at2, songTitle: 'Sunny', label: 'timed out', ms: 20000 },
      { at: at1, songTitle: 'All of Me', label: 'HTTP 500', ms: 1234 },
    ]);
  });

  it('ignores every other event type, including pdf_load_retried', () => {
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_retried', songTitle: 'Sunny', status: '500', receivedAt: at1 },
      { event: 'song_open', songTitle: 'All of Me', receivedAt: at1 },
    ];
    expect(pdfFailureRows(docs)).toEqual([]);
  });

  it('carries source when the row has one, so follow can be told from tap', () => {
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'http', status: '500', source: 'follow', receivedAt: at1 },
      { event: 'pdf_load_failed', songTitle: 'All of Me', kind: 'http', status: '500', receivedAt: at1 },
    ];
    const rows = pdfFailureRows(docs);
    expect(rows[0].source).toBe('follow');
    expect('source' in rows[1]).toBe(false);
  });

  it('omits ms when absent, and falls back to "Unknown song" without a title', () => {
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_failed', kind: 'network', receivedAt: at1 },
    ];
    expect(pdfFailureRows(docs)).toEqual([
      { at: at1, songTitle: 'Unknown song', label: 'never reached server', ms: undefined },
    ]);
  });

  it('respects a limit', () => {
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_failed', songTitle: 'A', kind: 'network', receivedAt: at1 },
      { event: 'pdf_load_failed', songTitle: 'B', kind: 'network', receivedAt: at2 },
    ];
    expect(pdfFailureRows(docs, 1)).toHaveLength(1);
  });
});

describe('buildFeed excludes PDF failure diagnostics (#363)', () => {
  it('does not render pdf_load_failed/pdf_load_retried into the live feed', () => {
    const at1 = new Date('2026-08-30T18:00:00Z');
    const docs: TelemetryDoc[] = [
      { event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'network', receivedAt: at1 },
      { event: 'pdf_load_retried', songTitle: 'Sunny', status: '500', receivedAt: at1 },
      { event: 'song_open', songTitle: 'All of Me', receivedAt: at1 },
    ];
    const feed = buildFeed(docs);
    expect(feed).toHaveLength(1);
    expect(feed[0].text).toContain('All of Me');
  });
});

describe('errorIdentityLabel', () => {
  it('returns "anonymous" when neither uid nor claimedUid is present', () => {
    expect(errorIdentityLabel(undefined, undefined)).toBe('anonymous');
  });

  it('returns the first 8 characters of uid when present', () => {
    expect(errorIdentityLabel('KzlTHsP7Q9YPiRPv7QkgT30S03X2', undefined)).toBe('KzlTHsP7');
  });

  it('falls back to claimedUid when uid is absent', () => {
    expect(errorIdentityLabel(undefined, 'g4BfZQppeWcV1rVyLvvDf5rXka52')).toBe('g4BfZQpp');
  });

  it('prefers uid over claimedUid when both are present', () => {
    expect(errorIdentityLabel('KzlTHsP7Q9YPiRPv7QkgT30S03X2', 'spoofed-claim')).toBe('KzlTHsP7');
  });

  it('handles a uid shorter than 8 characters without padding or throwing', () => {
    expect(errorIdentityLabel('abc', undefined)).toBe('abc');
  });
});

describe('percentile (nearest rank)', () => {
  it('returns the single sample for every percentile', () => {
    expect(percentile([700], 50)).toBe(700);
    expect(percentile([700], 95)).toBe(700);
  });

  it('nearest-rank over a small sorted array', () => {
    const xs = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
    expect(percentile(xs, 50)).toBe(500);
    expect(percentile(xs, 95)).toBe(1000);
    expect(percentile(xs, 0)).toBe(100);
  });

  it('is NaN for an empty array', () => {
    expect(percentile([], 50)).toBeNaN();
  });
});

describe('pdfLatencyRows (follower chart latency, step 4)', () => {
  const ok = (over: Partial<TelemetryDoc>): TelemetryDoc =>
    doc({ event: 'pdf_load_ok', songTitle: 'All of Me', cached: 'true', ms: '900', ...over });

  it('groups pdf_load_ok by source in fixed tap → follow → prefetch → switch order, with p50/p95 and cold count', () => {
    const rows = pdfLatencyRows([
      ok({ source: 'prefetch', ms: '300' }),
      ok({ source: 'follow', ms: '8400', cached: 'false' }),
      ok({ source: 'follow', ms: '1200' }),
      ok({ source: 'follow', ms: '1500' }),
      ok({ source: 'tap', ms: '700' }),
      ok({ source: 'switch', ms: '450' }),
    ]);
    expect(rows).toEqual([
      { source: 'tap', count: 1, p50Ms: 700, p95Ms: 700, coldCount: 0 },
      { source: 'follow', count: 3, p50Ms: 1500, p95Ms: 8400, coldCount: 1 },
      { source: 'prefetch', count: 1, p50Ms: 300, p95Ms: 300, coldCount: 0 },
      { source: 'switch', count: 1, p50Ms: 450, p95Ms: 450, coldCount: 0 },
    ]);
  });

  it('omits sources with no data rather than printing empty rows', () => {
    expect(pdfLatencyRows([ok({ source: 'tap' })]).map((r) => r.source)).toEqual(['tap']);
  });

  it('ignores every other event type, unknown sources, and rows without a numeric ms', () => {
    const rows = pdfLatencyRows([
      doc({ event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'http', status: '500', ms: '1234' }),
      doc({ event: 'song_open', songTitle: 'Sunny' }),
      ok({ source: 'mystery', ms: '100' }),
      ok({ source: 'tap', ms: undefined }),
      ok({ source: 'tap', ms: 'fast' }),
      ok({ source: 'tap', ms: ' ' }),     // Number(' ') is 0 — must not become a 0ms open
      ok({ source: 'tap', ms: '1e3' }),
      ok({ source: 'tap', ms: 'Infinity' }),
      ok({ source: 'tap', ms: '-5' }),
    ]);
    expect(rows).toEqual([]);
  });

  it('counts cold compiles only from an explicit cached=false', () => {
    const rows = pdfLatencyRows([
      ok({ source: 'tap', cached: 'false' }),
      ok({ source: 'tap', cached: 'true' }),
      ok({ source: 'tap', cached: undefined }),
    ]);
    expect(rows[0]).toMatchObject({ count: 3, coldCount: 1 });
  });

  it('does not count a browser-engraved open as a backend compile, though it sends cached=false', () => {
    const rows = pdfLatencyRows([
      ok({ source: 'tap', cached: 'false', engravedHere: true }),
      ok({ source: 'tap', cached: 'false' }),
    ]);
    // The engraved open is still an open (count) and still timed; only the server compile counts as cold.
    expect(rows[0]).toMatchObject({ count: 2, coldCount: 1 });
  });
});

describe('buildFeed excludes pdf_load_ok (success-path timing)', () => {
  it('never prints the raw event name in the live feed', () => {
    const rows = buildFeed([
      doc({ event: 'pdf_load_ok', songTitle: 'Sunny', source: 'tap', ms: '900' }),
      doc({ event: 'song_open', songTitle: 'Sunny' }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain('Sunny');
  });
});

describe('computeActivity (Activity panel, 24h / 7d)', () => {
  it('is all zeros for an empty window', () => {
    expect(computeActivity([])).toEqual({
      users: 0,
      songOpeners: 0,
      songOpens: 0,
      distinctSongs: 0,
    });
  });

  it('dedupes one identity across page_view, app_open and song_open', () => {
    const rows = computeActivity([
      doc({ event: 'page_view', uid: 'u1', path: '/camp' }),
      doc({ event: 'app_open', uid: 'u1' }),
      doc({ event: 'song_open', uid: 'u1', songTitle: 'All of Me' }),
    ]);
    expect(rows.users).toBe(1);
    expect(rows.songOpeners).toBe(1);
    expect(rows.songOpens).toBe(1);
    expect(rows.distinctSongs).toBe(1);
  });

  it('prefers uid over displayName over anonId, blank keys falling through', () => {
    const rows = computeActivity([
      // Same person before and after sign-in: uid wins, so neither the name
      // nor the anonId on the signed-in row is a second identity.
      doc({ event: 'page_view', anonId: 'a', path: '/camp' }),
      doc({ event: 'song_open', uid: 'u1', displayName: 'Nico', anonId: 'a', songTitle: 'All of Me' }),
      // A different signed-out visitor.
      doc({ event: 'app_open', anonId: 'b' }),
      // A BLANK uid and a whitespace-only name fall through to anonId
      // (`||` + trim, not `??`) — this is 'a' again, not a fourth identity
      // and not a dropped one.
      doc({ event: 'app_open', uid: '', displayName: '  ', anonId: 'a' }),
    ]);
    // 'a', 'u1', 'b' — the uid/anonId spaces don't line up.
    expect(rows.users).toBe(3);
    expect(rows.songOpeners).toBe(1);
  });

  it('counts one person on three devices as ONE user, keyed on displayName', () => {
    // What prod actually looks like: uid is never populated by the beacon,
    // and each browser/device has its own anonId. Before 2026-09-03 this
    // counted as 3 users.
    const rows = computeActivity([
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'ipad' }),
      doc({ event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'All of Me' }),
      doc({ event: 'song_open', displayName: 'Nico', anonId: 'phone', songTitle: 'Con Alma' }),
    ]);
    expect(rows.users).toBe(1);
    expect(rows.songOpeners).toBe(1);
    expect(rows.songOpens).toBe(2);
  });

  it('ignores docs with neither key for users, but still counts their song opens', () => {
    const rows = computeActivity([
      doc({ event: 'song_open', songTitle: 'All of Me' }),
      doc({ event: 'song_open', uid: '', anonId: '', songTitle: 'Con Alma' }),
      doc({ event: 'page_view', path: '/camp' }),
    ]);
    expect(rows.users).toBe(0);
    expect(rows.songOpeners).toBe(0);
    expect(rows.songOpens).toBe(2);
    expect(rows.distinctSongs).toBe(2);
  });

  it('counts distinct song titles by exact, case-sensitive match and skips empty titles', () => {
    const rows = computeActivity([
      doc({ event: 'song_open', uid: 'u1', songTitle: 'All of Me' }),
      doc({ event: 'song_open', uid: 'u1', songTitle: 'All of Me' }),
      doc({ event: 'song_open', uid: 'u2', songTitle: 'all of me' }),
      doc({ event: 'song_open', uid: 'u2', songTitle: '' }),
      doc({ event: 'song_open', uid: 'u3' }),
    ]);
    expect(rows.songOpens).toBe(5);
    expect(rows.distinctSongs).toBe(2);
    expect(rows.songOpeners).toBe(3);
  });

  it('ignores every other event type entirely', () => {
    const rows = computeActivity([
      doc({ event: 'band_join', uid: 'u1', bandCode: 'friday-band-2026' }),
      doc({ event: 'groove_lead', uid: 'u2', songTitle: 'All of Me' }),
      doc({ event: 'groove_follow', uid: 'u3' }),
      doc({ event: 'pdf_load_ok', uid: 'u4', songTitle: 'Sunny', source: 'tap', ms: '900' }),
      doc({ event: 'pdf_load_failed', uid: 'u5', songTitle: 'Sunny', kind: 'network' }),
      doc({ event: 'pdf_load_retried', uid: 'u6', songTitle: 'Sunny', status: '500' }),
    ]);
    expect(rows).toEqual({ users: 0, songOpeners: 0, songOpens: 0, distinctSongs: 0 });
  });
});

describe('activityKey', () => {
  it('returns undefined when every candidate is missing or blank', () => {
    expect(activityKey({})).toBeUndefined();
    expect(activityKey({ uid: '', displayName: ' ', anonId: '' })).toBeUndefined();
  });

  it('trims the key it picks', () => {
    expect(activityKey({ displayName: ' Chris ' })).toBe('Chris');
    expect(activityKey({ anonId: ' a ' })).toBe('a');
  });

  it('keys on the name before the uid, so one person spans the #519 transition (2026-09-17)', () => {
    expect(activityKey({ uid: 'u1', displayName: 'Chris', anonId: 'a' })).toBe('Chris');
    expect(activityKey({ uid: 'u1', anonId: 'a' })).toBe('u1');
  });

  it('counts a pre-#519 name row and a name-enriched uid row as one person', () => {
    const docs = enrichTelemetryNames(
      [
        doc({ event: 'song_open', displayName: 'Chris Example', anonId: 'ipad', songTitle: 'A', receivedAt: at('2026-09-10T18:00:00Z') }),
        doc({ event: 'page_view', uid: 'u-chris', receivedAt: at('2026-09-15T18:00:00Z') }),
      ],
      { 'u-chris': 'Chris Example' }
    );
    const people = activityPeople(docs);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ name: 'Chris Example', personKey: 'name:Chris Example' });
    expect(computeActivity(docs).users).toBe(1);
  });
});

describe('activityPeople (Activity panel "Show people")', () => {
  const t = (h: number) => at(`2026-08-30T${String(h).padStart(2, '0')}:00:00Z`);

  it('is empty for an empty window', () => {
    expect(activityPeople([])).toEqual([]);
  });

  it('groups one displayName across devices and counts distinct anonIds', () => {
    const people = activityPeople([
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'ipad', receivedAt: t(1) }),
      doc({ event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'All of Me', receivedAt: t(3) }),
      doc({ event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'Con Alma', receivedAt: t(2) }),
      doc({ event: 'page_view', displayName: 'Nico', anonId: '', path: '/camp', receivedAt: t(4) }),
    ]);
    expect(people).toEqual([
      {
        key: 'Nico',
        name: 'Nico',
        devices: 2,
        // No `platform` field and no userAgent on any of these docs:
        // docPlatform falls through to 'web', so the label is 'Web', not
        // 'Unknown platform' (final review, 2026-09-15).
        platforms: ['Web'],
        songOpens: 2,
        lastSeen: t(4),
        anonymous: false,
        // t(1)..t(4) are all 2026-08-29 Pacific (PDT, UTC-7), and the
        // widest gap between them (1h) doesn't exceed SESSION_GAP_MS.
        activeDays: 1,
        sessions: 1,
        personKey: 'name:Nico',
        // #547: no row here was attributed by device, and none shares a device.
        matchedByDevice: false,
        sharedDeviceAccounts: 0,
      },
    ]);
  });

  it('names signed-out visitors "Anonymous visitor", one row per anonId', () => {
    const people = activityPeople([
      doc({ event: 'page_view', anonId: 'a', path: '/camp', receivedAt: t(1) }),
      doc({ event: 'page_view', anonId: 'b', path: '/camp', receivedAt: t(2) }),
    ]);
    expect(people.map((p) => [p.name, p.key, p.devices, p.anonymous])).toEqual([
      ['Anonymous visitor', 'b', 1, true],
      ['Anonymous visitor', 'a', 1, true],
    ]);
  });

  it('sorts by lastSeen descending, using the max receivedAt per person', () => {
    const people = activityPeople([
      doc({ event: 'app_open', displayName: 'Chris', anonId: 'c1', receivedAt: t(1) }),
      doc({ event: 'app_open', displayName: 'Eric', anonId: 'e1', receivedAt: t(2) }),
      // Chris's later doc moves him ahead of Eric.
      doc({ event: 'song_open', displayName: 'Chris', anonId: 'c1', songTitle: 'Sunny', receivedAt: t(5) }),
      doc({ event: 'page_view', anonId: 'z', path: '/camp', receivedAt: t(3) }),
    ]);
    expect(people.map((p) => p.name)).toEqual(['Chris', 'Anonymous visitor', 'Eric']);
    expect(people[0].lastSeen).toEqual(t(5));
  });

  it('drops docs with no key and ignores non-activity events', () => {
    const people = activityPeople([
      doc({ event: 'song_open', songTitle: 'All of Me' }),
      doc({ event: 'band_join', displayName: 'Nico', anonId: 'a', bandCode: 'friday-band-2026' }),
      doc({ event: 'pdf_load_ok', displayName: 'Nico', anonId: 'a', songTitle: 'Sunny', source: 'tap', ms: '9' }),
    ]);
    expect(people).toEqual([]);
  });

  it('sessions: a gap of exactly SESSION_GAP_MS does not split, one greater does', () => {
    const base = t(1);
    const person = (over: Partial<TelemetryDoc>) =>
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', ...over });

    const noSplit = activityPeople([
      person({ receivedAt: base }),
      person({ receivedAt: new Date(base.getTime() + 30 * 60 * 1000) }),
      person({ receivedAt: new Date(base.getTime() + 30 * 60 * 1000 + SESSION_GAP_MS) }), // gap == threshold
    ]);
    expect(noSplit[0].sessions).toBe(1);

    const split = activityPeople([
      person({ receivedAt: base }),
      person({ receivedAt: new Date(base.getTime() + 30 * 60 * 1000) }),
      person({ receivedAt: new Date(base.getTime() + 30 * 60 * 1000 + SESSION_GAP_MS + 60 * 1000) }), // gap > threshold
    ]);
    expect(split[0].sessions).toBe(2);
  });

  it('sessions: one doc is 1 session; out-of-order docs are sorted before sessionizing', () => {
    const one = activityPeople([doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: t(1) })]);
    expect(one[0].sessions).toBe(1);

    const outOfOrder = activityPeople([
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: t(5) }),
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: t(1) }),
    ]);
    // 4-hour gap regardless of arrival order in the input array -> 2 sessions.
    expect(outOfOrder[0].sessions).toBe(2);
  });

  it('activeDays: same Pacific day across a UTC day boundary counts once; two Pacific days count twice', () => {
    // 2026-09-14T20:00Z and 2026-09-15T05:00Z are different UTC calendar
    // days but the same Pacific (PDT, UTC-7) day: 2026-09-14.
    const sameDay = activityPeople([
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: at('2026-09-14T20:00:00Z') }),
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: at('2026-09-15T05:00:00Z') }),
    ]);
    expect(sameDay[0].activeDays).toBe(1);

    const twoDays = activityPeople([
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: at('2026-09-13T20:00:00Z') }),
      doc({ event: 'app_open', displayName: 'Nico', anonId: 'a', receivedAt: at('2026-09-15T05:00:00Z') }),
    ]);
    expect(twoDays[0].activeDays).toBe(2);
  });
});

describe('docPlatform', () => {
  it('classifies ios by platform field or a MusicForge/ user agent; everything else is web', () => {
    expect(docPlatform({ platform: 'ios' })).toBe('ios');
    expect(docPlatform({ userAgent: 'MusicForge/93' })).toBe('ios');
    expect(docPlatform({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit' })).toBe('web');
    expect(docPlatform({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit', platform: 'web' })).toBe('web');
    expect(docPlatform({})).toBe('web');
  });
});

describe('iosBuildFromUserAgent / resolveBuild (#547)', () => {
  it('extracts the numeric build from a MusicForge/<n> user agent', () => {
    expect(iosBuildFromUserAgent('MusicForge/94 (iPad; iOS 18.0)')).toBe('94');
    expect(iosBuildFromUserAgent('MusicForge/93')).toBe('93');
  });

  it('returns undefined for a UA that does not match', () => {
    expect(iosBuildFromUserAgent('Mozilla/5.0 (Macintosh) AppleWebKit')).toBeUndefined();
    expect(iosBuildFromUserAgent(undefined)).toBeUndefined();
  });

  it('resolves ios docs from the UA and web docs from the build field', () => {
    expect(resolveBuild({ platform: 'ios', userAgent: 'MusicForge/94' })).toBe('94');
    expect(resolveBuild({ userAgent: 'MusicForge/94' })).toBe('94');
    expect(resolveBuild({ build: 'abc1234@2026-09-16T00:00' })).toBe('abc1234@2026-09-16T00:00');
  });

  it("falls back to 'unknown' rather than dropping the row", () => {
    expect(resolveBuild({})).toBe('unknown');
    expect(resolveBuild({ platform: 'ios', userAgent: 'Mozilla/5.0 (iPad)' })).toBe('unknown');
  });
});

describe('buildsInField (#547)', () => {
  it('groups by platform + build, counting rows and distinct people, newest lastSeen first', () => {
    const rows = buildsInField([
      doc({ uid: 'u1', build: 'abc1234@2026-09-16T00:00', receivedAt: at('2026-09-16T01:00:00Z') }),
      doc({ uid: 'u1', build: 'abc1234@2026-09-16T00:00', receivedAt: at('2026-09-16T02:00:00Z') }),
      doc({ uid: 'u2', build: 'abc1234@2026-09-16T00:00', receivedAt: at('2026-09-16T00:30:00Z') }),
      doc({ platform: 'ios', userAgent: 'MusicForge/94', uid: 'u3', receivedAt: at('2026-09-16T03:00:00Z') }),
    ]);
    expect(rows).toEqual([
      { build: '94', platform: 'ios', people: 1, rows: 1, lastSeen: at('2026-09-16T03:00:00Z') },
      {
        build: 'abc1234@2026-09-16T00:00',
        platform: 'web',
        people: 2,
        rows: 3,
        lastSeen: at('2026-09-16T02:00:00Z'),
      },
    ]);
  });

  it("rows with neither an iOS UA nor a web build land under 'unknown'", () => {
    const rows = buildsInField([doc({ anonId: 'a' })]);
    expect(rows).toEqual([
      { build: 'unknown', platform: 'web', people: 1, rows: 1, lastSeen: doc({}).receivedAt },
    ]);
  });

  it('a row with no identity still counts toward rows but not people', () => {
    const rows = buildsInField([doc({ build: 'abc1234@2026-09-16T00:00' })]);
    expect(rows[0]).toMatchObject({ rows: 1, people: 0 });
  });

  it('returns an empty list for no docs', () => {
    expect(buildsInField([])).toEqual([]);
  });
});

describe('filterByPlatform', () => {
  it("returns the same array reference for 'all'", () => {
    const docs = [doc({ platform: 'ios' }), doc({ platform: 'web' })];
    expect(filterByPlatform(docs, 'all')).toBe(docs);
  });

  it('partitions a mixed list into ios and web', () => {
    const docs = [
      doc({ event: 'page_view', platform: 'ios', anonId: 'a' }),
      doc({ event: 'page_view', platform: 'web', anonId: 'b' }),
      doc({ event: 'page_view', userAgent: 'MusicForge/93', anonId: 'c' }),
    ];
    expect(filterByPlatform(docs, 'ios').map((d) => d.anonId)).toEqual(['a', 'c']);
    expect(filterByPlatform(docs, 'web').map((d) => d.anonId)).toEqual(['b']);
  });
});

describe('peoplePerDay', () => {
  // now = 2026-09-15T12:00Z is Pacific day 2026-09-15; days=3 covers
  // 2026-09-13, 2026-09-14, 2026-09-15, oldest first.
  const now = at('2026-09-15T12:00:00Z');

  it('returns one entry per day, oldest first, with gaps filled with 0', () => {
    const result = peoplePerDay([], 3, now);
    expect(result).toEqual([
      { day: '2026-09-13', people: 0 },
      { day: '2026-09-14', people: 0 },
      { day: '2026-09-15', people: 0 },
    ]);
  });

  it('counts distinct activityKeys per day, dedupes devices under one uid, and ignores docs outside the range', () => {
    const docs = [
      // 2026-09-13: two distinct people.
      doc({ event: 'page_view', anonId: 'p1', receivedAt: at('2026-09-13T20:00:00Z') }),
      doc({ event: 'song_open', uid: 'u2', receivedAt: at('2026-09-13T21:00:00Z') }),
      // 2026-09-14: one person (same uid) across two devices.
      doc({ event: 'app_open', uid: 'u3', anonId: 'device-a', receivedAt: at('2026-09-14T20:00:00Z') }),
      doc({ event: 'song_open', uid: 'u3', anonId: 'device-b', receivedAt: at('2026-09-14T21:00:00Z') }),
      // Outside the 3-day range (2026-09-10 Pacific) — must not be counted.
      doc({ event: 'page_view', anonId: 'p9', receivedAt: at('2026-09-10T20:00:00Z') }),
    ];
    expect(peoplePerDay(docs, 3, now)).toEqual([
      { day: '2026-09-13', people: 2 },
      { day: '2026-09-14', people: 1 },
      { day: '2026-09-15', people: 0 },
    ]);
  });

  it('ignores non-activity events and docs with no activityKey', () => {
    const docs = [
      doc({ event: 'band_join', anonId: 'p1', receivedAt: at('2026-09-14T20:00:00Z') }),
      doc({ event: 'page_view', receivedAt: at('2026-09-14T20:00:00Z') }), // no key
    ];
    expect(peoplePerDay(docs, 3, now)).toEqual([
      { day: '2026-09-13', people: 0 },
      { day: '2026-09-14', people: 0 },
      { day: '2026-09-15', people: 0 },
    ]);
  });

  // Final review, 2026-09-15: enumerating days by stepping back from `now` in
  // fixed 24h wall-clock increments landed two steps on the same Pacific day
  // across a DST transition (or skipped one) — 29 nights produced 29 labels
  // instead of 30. Calendar arithmetic on the already-Pacific y/m/d triple
  // (Date.UTC, no further timezone conversion) always returns exactly `days`
  // distinct labels.
  it('returns exactly 30 distinct labels across the fall-back DST transition', () => {
    // 2026-11-02T07:30:00Z is 2026-11-01 23:30 PST (America/Los_Angeles) —
    // the 23:00-00:00 Pacific hour that used to repeat under the old
    // 24h-step algorithm.
    const dstNow = at('2026-11-02T07:30:00Z');
    const result = peoplePerDay([], 30, dstNow);
    expect(result).toHaveLength(30);
    expect(new Set(result.map((r) => r.day)).size).toBe(30);
    expect(result[0].day).toBe('2026-10-03');
    expect(result[29].day).toBe('2026-11-01');
  });

  it('returns exactly 30 distinct labels across the spring-forward DST transition', () => {
    // 2027-03-15T06:30:00Z is 2027-03-14 23:30 PDT (America/Los_Angeles),
    // the day the 2am-3am Pacific hour is skipped entirely.
    const dstNow = at('2027-03-15T06:30:00Z');
    const result = peoplePerDay([], 30, dstNow);
    expect(result).toHaveLength(30);
    expect(new Set(result.map((r) => r.day)).size).toBe(30);
    expect(result[0].day).toBe('2027-02-13');
    expect(result[29].day).toBe('2027-03-14');
  });
});

describe('formatMs', () => {
  it('prints sub-second values in ms and the rest in seconds with one decimal', () => {
    expect(formatMs(700)).toBe('700ms');
    expect(formatMs(999.6)).toBe('1000ms');
    expect(formatMs(1200)).toBe('1.2s');
    expect(formatMs(8400)).toBe('8.4s');
    expect(formatMs(NaN)).toBe('—');
  });
});


describe('usage dashboard transition', () => {
  it('reads historical and new landing events together without mutating stored rows', () => {
    const original = [doc({ event: 'camp_landing_view', anonId: 'old', path: '/camp' }),
      doc({ event: 'landing_view', anonId: 'new', path: '/how-it-works' }),
      doc({ event: 'camp_join_cta' }), doc({ event: 'join_cta' })];
    const rows = original.map(normalizeTelemetryDoc);
    // Both landing aliases fold into page_view, which is still an activity
    // event: the historical rows keep counting after #542 removed the sender.
    expect(rows.filter(row => row.event === 'page_view')).toHaveLength(2);
    expect(computeActivity(rows).users).toBe(2);
    expect(buildFeed(rows).filter(row => row.text === 'Tapped join')).toHaveLength(2);
    expect(original[0].event).toBe('camp_landing_view');
  });

  it('keeps historical names and resolves current UID rows at read time', () => {
    const original = [doc({ event: 'app_open', displayName: 'Historical', anonId: 'old' }),
      doc({ event: 'song_open', uid: 'u1', anonId: 'new', songTitle: 'Sunny', platform: 'ios', userAgent: 'iPad' }),
      doc({ event: 'app_open', uid: 'u1', platform: 'web', userAgent: 'Macintosh' })];
    const rows = enrichTelemetryNames(original, { u1: 'Current' });
    const people = activityPeople(rows);
    expect(people.map(p => p.name).sort()).toEqual(['Current', 'Historical']);
    expect(people.find(p => p.key === 'Current')?.platforms).toEqual(['Web / Mac', 'iOS app / iPad']);
    expect(buildFeed(rows).map(row => row.text)).toContain('Current opened "Sunny"');
    expect(original[1]).not.toHaveProperty('displayName');
  });
});

describe('grooveSessions (Groove Sync sessions panel, #542)', () => {
  const g = (over: Partial<TelemetryDoc>): TelemetryDoc =>
    ({ event: 'groove_lead', groupId: 'g1', receivedAt: at('2026-09-15T20:00:00Z'), ...over });

  it("makes one row per lead, newest first, with the lead's song and band code", () => {
    const rows = grooveSessions([
      g({ displayName: 'Sam', bandCode: 'swing-band', songTitle: 'All of Me', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ displayName: 'Sam', bandCode: 'swing-band', songTitle: 'Con Alma', receivedAt: at('2026-09-15T21:00:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.band, r.firstSong])).toEqual([
      ['Sam', 'swing-band', 'Con Alma'],
      ['Sam', 'swing-band', 'All of Me'],
    ]);
    expect(rows[0].at).toEqual(at('2026-09-15T21:00:00Z'));
    expect(rows[0].key).not.toBe(rows[1].key);
  });

  it('pairs each follow to the latest lead at or before it in the same group', () => {
    const rows = grooveSessions([
      g({ uid: 'lead', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ uid: 'lead', displayName: 'Sam', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Alex', receivedAt: at('2026-09-15T20:30:00Z') }),
      g({ event: 'groove_follow', displayName: 'Bo', receivedAt: at('2026-09-15T21:30:00Z') }),
    ]);
    expect(rows.map((r) => r.participants)).toEqual([['Bo'], ['Alex']]);
  });

  it('window boundaries: a follow AT the lead time joins that lead; AT the next lead it moves on', () => {
    const rows = grooveSessions([
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Exact-first', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Just-before', receivedAt: at('2026-09-15T20:59:59.999Z') }),
      g({ event: 'groove_follow', displayName: 'Exact-second', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'After-end', receivedAt: at('2026-09-16T09:00:00Z') }),
    ]);
    expect(rows[1].participants).toEqual(['Exact-first', 'Just-before']);
    expect(rows[0].participants).toEqual(['Exact-second', 'After-end']);
  });

  it('multi-leader in one band: a takeover starts its own row and inherits the follows from then on', () => {
    const rows = grooveSessions([
      g({ displayName: 'Sam', songTitle: 'All of Me', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Alex', receivedAt: at('2026-09-15T20:10:00Z') }),
      g({ displayName: 'Dana', songTitle: 'Sunny', receivedAt: at('2026-09-15T20:20:00Z') }),
      g({ event: 'groove_follow', displayName: 'Sam', receivedAt: at('2026-09-15T20:21:00Z') }),
      g({ event: 'groove_follow', displayName: 'Alex', receivedAt: at('2026-09-15T20:22:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.firstSong, r.participants])).toEqual([
      ['Dana', 'Sunny', ['Sam', 'Alex']],
      ['Sam', 'All of Me', ['Alex']],
    ]);
  });

  it('keeps groups apart: a follow in another group never lands on this lead', () => {
    const rows = grooveSessions([
      g({ groupId: 'g1', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ groupId: 'g2', displayName: 'Dana', receivedAt: at('2026-09-15T20:05:00Z') }),
      g({ event: 'groove_follow', groupId: 'g2', displayName: 'Alex', receivedAt: at('2026-09-15T20:10:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.participants])).toEqual([
      ['Dana', ['Alex']],
      ['Sam', []],
    ]);
  });

  it('drops a follow with no matching lead: before the first lead, unknown group, or no groupId', () => {
    const rows = grooveSessions([
      g({ event: 'groove_follow', displayName: 'Early', receivedAt: at('2026-09-15T19:00:00Z') }),
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', groupId: 'nobody-led', displayName: 'Lost', receivedAt: at('2026-09-15T20:30:00Z') }),
      g({ event: 'groove_follow', groupId: undefined, displayName: 'Groupless', receivedAt: at('2026-09-15T20:30:00Z') }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].participants).toEqual([]);
  });

  it('dedupes participants by person (uid first, then anonId), keeping first-seen order', () => {
    const rows = grooveSessions([
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', uid: 'u1', anonId: 'a1', displayName: 'Alex', receivedAt: at('2026-09-15T20:01:00Z') }),
      g({ event: 'groove_follow', uid: 'u1', anonId: 'a2', displayName: 'Alex', receivedAt: at('2026-09-15T20:02:00Z') }),
      g({ event: 'groove_follow', anonId: 'a3', receivedAt: at('2026-09-15T20:03:00Z') }),
      g({ event: 'groove_follow', anonId: 'a3', receivedAt: at('2026-09-15T20:04:00Z') }),
      g({ event: 'groove_follow', displayName: 'Bo', receivedAt: at('2026-09-15T20:05:00Z') }),
    ]);
    expect(rows[0].participants).toEqual(['Alex', 'Device a3', 'Bo']);
  });

  it('name fallbacks: displayName, else User <uid prefix>, else Device <anonId prefix>, else Unknown', () => {
    expect(groovePersonLabel({ displayName: ' Sam ', uid: 'u-1234567890' })).toBe('Sam');
    expect(groovePersonLabel({ uid: 'u-1234567890', anonId: 'anon-1234567890' })).toBe('User u-123456');
    expect(groovePersonLabel({ anonId: 'anon-1234567890' })).toBe('Device anon-123');
    expect(groovePersonLabel({})).toBe('Unknown');
    expect(groovePersonLabel({ displayName: '   ' })).toBe('Unknown');
  });

  it('applies the fallbacks to the leader and collapses nameless, idless followers into one Unknown', () => {
    const rows = grooveSessions([
      g({ uid: 'u-lead-abcdef', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', receivedAt: at('2026-09-15T20:01:00Z') }),
      g({ event: 'groove_follow', receivedAt: at('2026-09-15T20:02:00Z') }),
    ]);
    expect(rows[0].leader).toBe('User u-lead-a');
    expect(rows[0].participants).toEqual(['Unknown']);
  });

  it('band label: bandCode, else a short groupId, else a dash for a groupless lead', () => {
    const rows = grooveSessions([
      g({ bandCode: 'swing-band', groupId: 'abcdefghijkl', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ groupId: 'abcdefghijkl', receivedAt: at('2026-09-15T20:01:00Z') }),
      g({ groupId: undefined, receivedAt: at('2026-09-15T20:02:00Z') }),
    ]);
    expect(rows.map((r) => r.band)).toEqual(['—', 'Group abcdefgh', 'swing-band']);
  });

  it('ignores every other event and returns [] with no leads', () => {
    expect(grooveSessions([doc({ event: 'song_open', songTitle: 'Sunny' })])).toEqual([]);
    expect(grooveSessions([])).toEqual([]);
  });

  it('does not depend on input order', () => {
    const shuffled = [
      g({ event: 'groove_follow', displayName: 'Bo', receivedAt: at('2026-09-15T21:30:00Z') }),
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Alex', receivedAt: at('2026-09-15T20:30:00Z') }),
      g({ displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
    ];
    expect(grooveSessions(shuffled).map((r) => r.participants)).toEqual([['Bo'], ['Alex']]);
  });
});

describe('grooveSessions pairs by leaderId when the follow carries one (multi-leader groups)', () => {
  const g = (over: Partial<TelemetryDoc>): TelemetryDoc =>
    ({ event: 'groove_lead', groupId: 'g1', receivedAt: at('2026-09-15T20:00:00Z'), ...over });

  it('concurrent leaders in one group: a follow lands on the leader it names, not the latest lead', () => {
    const rows = grooveSessions([
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ uid: 'dana', leaderId: 'dana', displayName: 'Dana', receivedAt: at('2026-09-15T20:05:00Z') }),
      // After Dana's lead, but following Sam.
      g({ event: 'groove_follow', leaderId: 'sam', displayName: 'Alex', receivedAt: at('2026-09-15T20:10:00Z') }),
      g({ event: 'groove_follow', leaderId: 'dana', displayName: 'Bo', receivedAt: at('2026-09-15T20:11:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.participants])).toEqual([
      ['Dana', ['Bo']],
      ['Sam', ['Alex']],
    ]);
  });

  it("another leader's lead does not end this leader's window; the same leader's next lead does", () => {
    const rows = grooveSessions([
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', songTitle: 'One', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ uid: 'dana', leaderId: 'dana', displayName: 'Dana', receivedAt: at('2026-09-15T20:05:00Z') }),
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', songTitle: 'Two', receivedAt: at('2026-09-15T20:30:00Z') }),
      g({ event: 'groove_follow', leaderId: 'sam', displayName: 'Alex', receivedAt: at('2026-09-15T20:20:00Z') }),
      g({ event: 'groove_follow', leaderId: 'sam', displayName: 'Bo', receivedAt: at('2026-09-15T20:30:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.firstSong, r.participants])).toEqual([
      ['Sam', 'Two', ['Bo']],
      ['Dana', undefined, []],
      ['Sam', 'One', ['Alex']],
    ]);
  });

  it('matches a lead by its own uid when the lead row has no leaderId', () => {
    const rows = grooveSessions([
      g({ uid: 'sam', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', leaderId: 'sam', displayName: 'Alex', receivedAt: at('2026-09-15T20:10:00Z') }),
    ]);
    expect(rows[0].participants).toEqual(['Alex']);
  });

  it('falls back to the latest lead in the group when the follow has no leaderId', () => {
    const rows = grooveSessions([
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ uid: 'dana', leaderId: 'dana', displayName: 'Dana', receivedAt: at('2026-09-15T20:05:00Z') }),
      g({ event: 'groove_follow', displayName: 'Old-client', receivedAt: at('2026-09-15T20:10:00Z') }),
    ]);
    expect(rows.map((r) => [r.leader, r.participants])).toEqual([
      ['Dana', ['Old-client']],
      ['Sam', []],
    ]);
  });

  it('falls back to the latest lead in the group when the named leader has no lead in the docs', () => {
    const rows = grooveSessions([
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', leaderId: 'ghost', displayName: 'Alex', receivedAt: at('2026-09-15T20:10:00Z') }),
    ]);
    expect(rows[0].participants).toEqual(['Alex']);
  });

  it('a follow naming a leader whose only lead is later than the follow is dropped, not re-homed', () => {
    const rows = grooveSessions([
      g({ uid: 'sam', leaderId: 'sam', displayName: 'Sam', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ uid: 'dana', leaderId: 'dana', displayName: 'Dana', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', leaderId: 'dana', displayName: 'Alex', receivedAt: at('2026-09-15T20:30:00Z') }),
    ]);
    expect(rows.map((r) => r.participants)).toEqual([[], []]);
  });
});
