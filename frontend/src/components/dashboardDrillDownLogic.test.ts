// Drill-down selectors (#399): a person's detail and a timing bucket's rows,
// and the plain-text copies of both. Pure functions over TelemetryDoc.
import { describe, it, expect } from 'vitest';
import {
  BUCKET_ROW_CAP,
  PERSON_RECENT_ROWS,
  formatBucketForCopy,
  formatPersonDetailForCopy,
  latencyBucketRows,
  personDetail,
} from './dashboardDrillDownLogic';
import { DRILL_DOWN_COPY } from './dashboardShared';
import { pdfLatencyRows, type TelemetryDoc } from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'song_open', receivedAt: at('2026-10-19T18:00:00Z'), ...over });

const EDGE_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.56';
const SAFARI_IPAD =
  'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IOS_APP = 'MusicForge/94 CFNetwork/1568.300.101 Darwin/24.2.0';

// Two people. Dana uses a Mac (Edge) and an iPad; Sam uses the same Mac
// browser as Dana ('shared-mac') and the iPad app. Rows are name-enriched, as
// the dashboard passes them (activityKey is displayName, else uid, else anonId).
const weekRows: TelemetryDoc[] = [
  doc({ displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', event: 'app_open', receivedAt: at('2026-10-19T17:00:00Z') }),
  doc({ displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'All of Me', concertKey: 'C', instrumentId: 'Piano', receivedAt: at('2026-10-19T17:05:00Z') }),
  doc({ displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'All of Me', concertKey: 'Eb', instrumentId: 'Piano', receivedAt: at('2026-10-19T17:10:00Z') }),
  doc({ displayName: 'Dana', uid: 'd1', anonId: 'dana-ipad', userAgent: SAFARI_IPAD, platform: 'web', songTitle: 'Con Alma', concertKey: 'C', instrumentId: 'Trumpet', receivedAt: at('2026-10-19T18:00:00Z') }),
  doc({ displayName: 'Sam', uid: 's1', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'Sunny', concertKey: 'F', instrumentId: 'Bass', receivedAt: at('2026-10-19T19:00:00Z') }),
  doc({ displayName: 'Sam', uid: 's1', anonId: 'sam-app', userAgent: IOS_APP, platform: 'ios', event: 'app_open', receivedAt: at('2026-10-19T20:00:00Z') }),
];

const loadRows: TelemetryDoc[] = [
  doc({ event: 'pdf_load_ok', displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', songTitle: 'All of Me', source: 'tap', cached: 'true', ms: '700', receivedAt: at('2026-10-19T17:05:01Z') }),
  doc({ event: 'pdf_load_ok', displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', songTitle: 'Con Alma', source: 'tap', cached: 'false', ms: '8400', receivedAt: at('2026-10-19T18:00:09Z') }),
  doc({ event: 'pdf_load_ok', displayName: 'Dana', uid: 'd1', anonId: 'dana-ipad', songTitle: 'Sunny', source: 'follow', cached: 'true', ms: '1200', receivedAt: at('2026-10-19T18:30:00Z') }),
  // Sam's, and a row with a non-numeric ms: neither is Dana's timing.
  doc({ event: 'pdf_load_ok', displayName: 'Sam', uid: 's1', anonId: 'shared-mac', songTitle: 'Sunny', source: 'tap', cached: 'true', ms: '300', receivedAt: at('2026-10-19T19:00:01Z') }),
  doc({ event: 'pdf_load_ok', displayName: 'Dana', uid: 'd1', anonId: 'shared-mac', songTitle: 'Sunny', source: 'tap', cached: 'true', ms: '1e3', receivedAt: at('2026-10-19T19:10:00Z') }),
];

describe('personDetail with sign-in rows in the stream (#815)', () => {
  it('does not count a signin_done row as a row, a device sighting or a recent event', () => {
    const withSignin = [
      ...weekRows,
      doc({ event: 'signin_done', provider: 'google', displayName: 'Dana', uid: 'd1', anonId: 'brand-new-device', userAgent: EDGE_MAC, platform: 'web', receivedAt: at('2026-10-19T21:00:00Z') }),
    ];
    expect(personDetail(withSignin, loadRows, 'Dana')).toEqual(personDetail(weekRows, loadRows, 'Dana'));
  });
});

describe('personDetail (#399, ruling 8)', () => {
  const dana = personDetail(weekRows, loadRows, 'Dana');

  it('counts songs opened with the keys seen, most opens first', () => {
    expect(dana.songs.map((s) => [s.title, s.opens, s.keys])).toEqual([
      ['All of Me', 2, ['C', 'Eb']],
      ['Con Alma', 1, ['C']],
    ]);
  });

  it("counts instruments across the person's rows", () => {
    expect(dana.instruments).toEqual([
      { instrumentId: 'Piano', count: 2 },
      { instrumentId: 'Trumpet', count: 1 },
    ]);
  });

  it("lists one device per anonId with its platform label and browser; a shared device shows only this person's rows", () => {
    expect(dana.devices.map((d) => [d.deviceId, d.label, d.browser, d.rows])).toEqual([
      ['shared-mac', 'Web / Mac', 'Edge', 3],
      ['dana-ipad', 'Web / iPad', 'Safari', 1],
    ]);
    const sam = personDetail(weekRows, loadRows, 'Sam');
    expect(sam.devices.map((d) => [d.deviceId, d.label, d.browser, d.rows])).toEqual([
      ['sam-app', 'iOS app', undefined, 1],
      ['shared-mac', 'Web / Mac', 'Edge', 1],
    ]);
  });

  it('never prints a whole anonId: the short form is its first eight characters', () => {
    expect(dana.devices[0].short).toBe('shared-m');
  });

  it("computes p50 and p95 from this person's pdf_load_ok rows only, skipping a non-numeric ms", () => {
    // Dana: 700, 8400, 1200 -> sorted 700, 1200, 8400. Nearest rank: p50 = 1200, p95 = 8400.
    expect(dana.timings).toEqual({ count: 3, p50Ms: 1200, p95Ms: 8400 });
    expect(personDetail(weekRows, loadRows, 'Sam').timings).toEqual({ count: 1, p50Ms: 300, p95Ms: 300 });
  });

  it('has no timings when the person has no pdf_load_ok rows', () => {
    expect(personDetail(weekRows, [], 'Dana').timings).toBeNull();
  });

  it('lists the newest rows first as time, event, song and key', () => {
    expect(dana.recent.map((r) => [r.at.toISOString(), r.event, r.song, r.key])).toEqual([
      ['2026-10-19T18:00:00.000Z', 'song_open', 'Con Alma', 'C'],
      ['2026-10-19T17:10:00.000Z', 'song_open', 'All of Me', 'Eb'],
      ['2026-10-19T17:05:00.000Z', 'song_open', 'All of Me', 'C'],
      ['2026-10-19T17:00:00.000Z', 'app_open', '', ''],
    ]);
  });

  it('caps the recent list at twenty rows', () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      doc({ displayName: 'Dana', songTitle: `S${i}`, receivedAt: new Date(Date.UTC(2026, 9, 19, 12, i)) })
    );
    const detail = personDetail(many, [], 'Dana');
    expect(PERSON_RECENT_ROWS).toBe(20);
    expect(detail.recent).toHaveLength(20);
    expect(detail.recent[0].song).toBe('S24');
    expect(detail.totalRows).toBe(25);
  });

  it('follows activityKey: a uid-only person and an anonId-only visitor are found by their own key', () => {
    const rows = [
      doc({ uid: 'u9', songTitle: 'A' }),
      doc({ anonId: 'a9', songTitle: 'B' }),
      doc({ displayName: 'Dana', uid: 'u9', songTitle: 'C' }),
    ];
    expect(personDetail(rows, [], 'u9').songs.map((s) => s.title)).toEqual(['A']);
    expect(personDetail(rows, [], 'a9').songs.map((s) => s.title)).toEqual(['B']);
    expect(personDetail(rows, [], 'Dana').songs.map((s) => s.title)).toEqual(['C']);
  });
});

describe('latencyBucketRows (#399, ruling 9)', () => {
  const rows: TelemetryDoc[] = [
    doc({ event: 'pdf_load_ok', songTitle: 'A', source: 'tap', cached: 'true', ms: '700', receivedAt: at('2026-10-19T10:00:00Z') }),
    doc({ event: 'pdf_load_ok', songTitle: 'B', source: 'tap', cached: 'false', ms: '9000', receivedAt: at('2026-10-19T12:00:00Z') }),
    doc({ event: 'pdf_load_ok', songTitle: 'C', source: 'tap', status: '200', ms: '800', receivedAt: at('2026-10-19T11:00:00Z') }),
    doc({ event: 'pdf_load_ok', songTitle: 'D', source: 'follow', cached: 'true', ms: '100', receivedAt: at('2026-10-19T11:30:00Z') }),
    // Not part of tap's p50/p95: no numeric ms, wrong event.
    doc({ event: 'pdf_load_ok', songTitle: 'E', source: 'tap', ms: '', receivedAt: at('2026-10-19T13:00:00Z') }),
    doc({ event: 'pdf_load_failed', songTitle: 'F', source: 'tap', ms: '500', receivedAt: at('2026-10-19T13:30:00Z') }),
  ];

  it("lists the rows the bucket's percentiles were computed from, newest first", () => {
    const tap = latencyBucketRows(rows, 'tap');
    expect(tap.rows.map((r) => r.song)).toEqual(['B', 'C', 'A']);
    expect(tap.total).toBe(3);
    expect(tap.more).toBe(0);
    expect(tap.rows[0]).toMatchObject({ source: 'tap', ms: 9000, status: 'compiled' });
  });

  it('agrees with pdfLatencyRows on how many rows are in each bucket and on its percentiles', () => {
    for (const r of pdfLatencyRows(rows)) {
      const bucket = latencyBucketRows(rows, r.source);
      expect(bucket.total).toBe(r.count);
      expect(bucket.p50Ms).toBe(r.p50Ms);
      expect(bucket.p95Ms).toBe(r.p95Ms);
    }
  });

  it("names a row's status: the beacon's own status, else cached or compiled, else a dash", () => {
    const tap = latencyBucketRows(rows, 'tap').rows;
    expect(tap.map((r) => r.status)).toEqual(['compiled', '200', 'cached']);
    const bare = latencyBucketRows([doc({ event: 'pdf_load_ok', source: 'tap', ms: '5' })], 'tap').rows;
    expect(bare[0].status).toBe('—');
    expect(bare[0].song).toBe('Unknown song');
  });

  it('labels a browser-engraved open "engraved here", not compiled, though it sends cached=false', () => {
    const engraved = latencyBucketRows(
      [doc({ event: 'pdf_load_ok', songTitle: 'G', source: 'tap', cached: 'false', engravedHere: true, ms: '1100' })],
      'tap',
    ).rows;
    expect(engraved[0].status).toBe(DRILL_DOWN_COPY.statusEngraved);
    expect(engraved[0].status).not.toBe(DRILL_DOWN_COPY.statusCompiled);
  });

  it('caps the list at fifty and says how many more', () => {
    const many = Array.from({ length: 53 }, (_, i) =>
      doc({ event: 'pdf_load_ok', songTitle: `S${i}`, source: 'prefetch', ms: String(100 + i), receivedAt: new Date(Date.UTC(2026, 9, 19, 0, i)) })
    );
    const bucket = latencyBucketRows(many, 'prefetch');
    expect(BUCKET_ROW_CAP).toBe(50);
    expect(bucket.shown).toHaveLength(50);
    expect(bucket.shown[0].song).toBe('S52');
    expect(bucket.total).toBe(53);
    expect(bucket.more).toBe(3);
    // The full list stays available for the copy.
    expect(bucket.rows).toHaveLength(53);
  });

  it('is empty, not broken, for a source with no rows', () => {
    const none = latencyBucketRows(rows, 'switch');
    expect(none).toMatchObject({ total: 0, more: 0, rows: [], shown: [] });
  });
});

describe('copy as text (#399, ruling 10)', () => {
  it("writes a person's detail one row per line, in Pacific time", () => {
    const text = formatPersonDetailForCopy('Dana', personDetail(weekRows, loadRows, 'Dana'));
    const lines = text.split('\n');
    expect(lines[0]).toBe('Dana');
    expect(lines).toContain('Song\tAll of Me\t2 opens\tkeys C, Eb');
    expect(lines).toContain('Instrument\tPiano\t2');
    expect(lines).toContain('Device\tshared-m\tWeb / Mac\tEdge\t3 rows');
    expect(lines).toContain('Chart load\t3 opens\tp50 1.2s\tp95 8.4s');
    // 2026-10-19T18:00:00Z is 11:00 PDT.
    expect(lines).toContain('Row\t2026-10-19 11:00:00 PDT\tsong_open\tCon Alma\tC');
    // No line is empty, and none carries a stray carriage return.
    expect(lines.every((l) => l.length > 0 && !l.includes('\r'))).toBe(true);
  });

  it('builds the p50 and p95 words from DRILL_DOWN_COPY in both copies', () => {
    const person = formatPersonDetailForCopy('Dana', personDetail(weekRows, loadRows, 'Dana')).split('\n');
    expect(person).toContain(
      ['Chart load', '3 opens', DRILL_DOWN_COPY.p50('1.2s'), DRILL_DOWN_COPY.p95('8.4s')].join('\t')
    );
    const bucket = latencyBucketRows(loadRows, 'tap');
    expect(formatBucketForCopy('tap', bucket).split('\n')[0]).toBe(
      ['Chart load times', 'tap', '3 opens', DRILL_DOWN_COPY.p50('700ms'), DRILL_DOWN_COPY.p95('8.4s')].join('\t')
    );
  });

  it('leaves the browser out of a device line that has none, and says when there are no timings', () => {
    const text = formatPersonDetailForCopy('Sam', personDetail(weekRows, [], 'Sam'));
    expect(text.split('\n')).toContain('Device\tsam-app\tiOS app\t1 row');
    expect(text.split('\n')).toContain('Chart load\tnone reported in the last 48h');
  });

  it('writes Pacific standard time in winter, never a UTC slice', () => {
    const winter = [doc({ displayName: 'Dana', songTitle: 'X', concertKey: 'C', receivedAt: at('2026-12-01T03:30:00Z') })];
    const text = formatPersonDetailForCopy('Dana', personDetail(winter, [], 'Dana'));
    expect(text).toContain('Row\t2026-11-30 19:30:00 PST\tsong_open\tX\tC');
  });

  it('keeps a tab or newline in a title from breaking its row', () => {
    const odd = [doc({ displayName: 'Dana', songTitle: 'A\tB\nC', concertKey: 'C' })];
    const text = formatPersonDetailForCopy('Dana', personDetail(odd, [], 'Dana'));
    expect(text).toContain('Song\tA B C\t1 open\tkeys C');
    expect(text.split('\n').filter((l) => l.startsWith('Row\t'))).toHaveLength(1);
  });

  it('writes a bucket: a summary line, then every row newest first, past the display cap', () => {
    const many = Array.from({ length: 53 }, (_, i) =>
      doc({ event: 'pdf_load_ok', songTitle: `S${i}`, source: 'prefetch', cached: 'true', ms: '1500', receivedAt: new Date(Date.UTC(2026, 9, 19, 0, i)) })
    );
    const text = formatBucketForCopy('prefetch', latencyBucketRows(many, 'prefetch'));
    const lines = text.split('\n');
    expect(lines[0]).toBe('Chart load times\tprefetch\t53 opens\tp50 1.5s\tp95 1.5s');
    expect(lines).toHaveLength(1 + 53);
    // 2026-10-19T00:52:00Z is 17:52 PDT on the 18th.
    expect(lines[1]).toBe('2026-10-18 17:52:00 PDT\tS52\tprefetch\tcached\t1.5s');
  });
});
