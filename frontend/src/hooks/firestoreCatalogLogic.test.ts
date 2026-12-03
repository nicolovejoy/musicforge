import { describe, expect, it } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { CachedCatalog } from '@/services/catalogCache';
import type { CatalogStatus } from './catalogStatusLogic';
import {
  CACHE_GRACE_MS,
  LATER_SNAPSHOT_DEBOUNCE_MS,
  firestoreCatalogStatus,
  firestoreSourceReducer,
  initialFirestoreSourceState,
  needsFallbackCopy,
  rowsToApply,
  shouldWriteCopy,
  shownCatalog,
  snapshotApplyTiming,
  stateFor,
  type CopyRead,
  type FirestoreCatalogSignals,
  type IncomingRows,
  type SnapshotSource,
} from './firestoreCatalogLogic';

const song = (title: string) => ({ title }) as unknown as SongSummary;
const A = song('A');
const B = song('B');
const C = song('C');
const X = song('X');
const Y = song('Y');

const P0 = { core: { include_version: 'p0' } } as unknown as ChartProviders;
const P1 = { core: { include_version: 'p1' } } as unknown as ChartProviders;
const copyOf = (providers?: ChartProviders): CachedCatalog => ({ songs: [X], providers });

interface Row {
  n: number;
  latest: SnapshotSource;
  rows: number;
  error: boolean;
  online: boolean;
  grace: boolean;
  copy: CopyRead;
  /** The meta doc's providers are in hand (providersKnown). */
  known: boolean;
  status: CatalogStatus;
  needsCopy: boolean;
}

const row = (
  n: number,
  latest: SnapshotSource,
  rows: number,
  error: boolean,
  online: boolean,
  grace: boolean,
  copy: CopyRead,
  known: boolean,
  status: CatalogStatus,
  needsCopy = false,
): Row => ({ n, latest, rows, error, online, grace, copy, known, status, needsCopy });

// "any" columns of the plan's table are pinned at one value here and flipped in
// the "any" test below. `known` is pinned false (no meta doc yet); with it false,
// rows 8, 9, 15 and 16 (rows held, settled, copy unread) read the copy for its
// providers. The `known` test below flips it.
const TABLE: Row[] = [
  row(1, 'none', 0, false, true, false, 'unread', false, 'loading'),
  row(2, 'none', 0, false, true, true, 'found', false, 'cached'),
  row(3, 'none', 0, false, true, true, 'missing', false, 'loading'),
  row(4, 'none', 0, false, false, false, 'found', false, 'cached'),
  row(5, 'none', 0, false, false, false, 'missing', false, 'unavailable'),
  row(6, 'none', 0, false, false, false, 'unread', false, 'loading', true),
  row(7, 'cache', 3, false, true, false, 'unread', false, 'loading'),
  row(8, 'cache', 3, false, true, true, 'unread', false, 'cached', true),
  row(9, 'cache', 3, false, false, false, 'unread', false, 'cached', true),
  row(10, 'cache', 0, false, true, false, 'unread', false, 'loading'),
  row(11, 'cache', 0, false, true, true, 'found', false, 'cached'),
  row(12, 'cache', 0, false, false, false, 'missing', false, 'unavailable'),
  row(13, 'server', 3, false, true, false, 'unread', false, 'live'),
  row(14, 'server', 0, false, true, false, 'unread', false, 'live'),
  row(15, 'server', 3, true, true, false, 'unread', false, 'cached', true),
  row(16, 'cache', 3, true, true, false, 'unread', false, 'cached', true),
  row(17, 'none', 0, true, true, false, 'found', false, 'cached'),
  row(18, 'none', 0, true, true, false, 'missing', false, 'unavailable'),
];

const signals = (r: Row): FirestoreCatalogSignals => ({
  latest: r.latest,
  latestRows: r.rows,
  error: r.error,
  online: r.online,
  graceElapsed: r.grace,
  copy: r.copy,
  providersKnown: r.known,
});

describe('constants', () => {
  it('pins the grace and the debounce', () => {
    expect(CACHE_GRACE_MS).toBe(5000);
    expect(LATER_SNAPSHOT_DEBOUNCE_MS).toBe(2000);
  });
});

describe('firestoreCatalogStatus and needsFallbackCopy, the 18 rows', () => {
  it.each(TABLE)('row $n: $status', (r) => {
    expect(firestoreCatalogStatus(signals(r))).toBe(r.status);
    expect(needsFallbackCopy(signals(r))).toBe(r.needsCopy);
  });

  it('the "any" columns of rows 12 to 14 do not change the result', () => {
    for (const grace of [false, true]) {
      expect(firestoreCatalogStatus({ ...signals(TABLE[11]), graceElapsed: grace })).toBe('unavailable');
      for (const online of [false, true]) {
        for (const r of [TABLE[12], TABLE[13]]) {
          expect(firestoreCatalogStatus({ ...signals(r), online, graceElapsed: grace })).toBe('live');
        }
        expect(firestoreCatalogStatus({ ...signals(TABLE[14]), online, graceElapsed: grace })).toBe('cached');
      }
    }
  });

  it('a settled device with nothing held asks for the copy; one holding rows and the meta providers does not', () => {
    expect(needsFallbackCopy({ ...signals(TABLE[0]), graceElapsed: true })).toBe(true);
    expect(needsFallbackCopy({ ...signals(TABLE[6]), graceElapsed: true, providersKnown: true })).toBe(false);
    expect(needsFallbackCopy({ ...signals(TABLE[6]), graceElapsed: true, providersKnown: false })).toBe(true);
  });

  it('known providers never change the status, and stop the copy read only when rows are held', () => {
    for (const r of TABLE) {
      const known = { ...signals(r), providersKnown: true };
      expect(firestoreCatalogStatus(known)).toBe(r.status);
      // Rows held: the copy is read only for its providers, so known providers stop it.
      // Nothing held: the copy is read for its rows too, so known providers do not.
      const holdsRows = r.latest === 'server' || r.rows > 0;
      expect(needsFallbackCopy(known)).toBe(holdsRows ? false : r.needsCopy);
    }
    // Rows 8, 9, 15, 16 by name: true with the providers unknown, false with them known.
    for (const n of [8, 9, 15, 16]) {
      const r = TABLE[n - 1];
      expect(needsFallbackCopy(signals(r))).toBe(true);
      expect(needsFallbackCopy({ ...signals(r), providersKnown: true })).toBe(false);
    }
    // Row 6, nothing held: still true with the providers known.
    expect(needsFallbackCopy({ ...signals(TABLE[5]), providersKnown: true })).toBe(true);
  });

  it('a copy already read is never read again, whatever the providers', () => {
    for (const copy of ['found', 'missing'] as const) {
      expect(needsFallbackCopy({ ...signals(TABLE[7]), copy, providersKnown: false })).toBe(false);
      expect(needsFallbackCopy({ ...signals(TABLE[5]), copy, providersKnown: false })).toBe(false);
    }
  });
});

describe('shownCatalog', () => {
  const copy = copyOf(P0);
  const show = (latest: SnapshotSource, rows: SongSummary[], metaProviders?: ChartProviders) =>
    shownCatalog({ latest, rows, copy, metaProviders });

  it('row 2: no rows, a copy, shows the copy', () => {
    expect(show('none', [])).toEqual({ songs: [X], providers: P0 });
  });
  it('row 7: cache rows show the snapshot', () => {
    expect(show('cache', [A, B, C]).songs).toEqual([A, B, C]);
  });
  it('row 13: server rows show the snapshot', () => {
    expect(show('server', [A, B, C]).songs).toEqual([A, B, C]);
  });
  it('row 14: a real empty server answer shows no rows, not the copy', () => {
    expect(show('server', []).songs).toEqual([]);
  });
  it('row 15: the last server rows stay after an error', () => {
    expect(show('server', [A, B, C]).songs).toEqual([A, B, C]);
  });
  it("the snapshot's own array is returned", () => {
    const rows = [A, B, C];
    expect(show('cache', rows).songs).toBe(rows);
  });
  it("the copy's providers stand in only while the meta doc is unknown", () => {
    expect(show('none', [], P1).providers).toBe(P1);
    expect(show('none', []).providers).toBe(P0);
    expect(show('server', [A], P1).providers).toBe(P1);
    expect(show('server', [A]).providers).toBe(P0);
  });
  it("rows held: the snapshot's own rows, with the meta providers or else the copy's", () => {
    const rows = [A, B];
    const withMeta = show('cache', rows, P1);
    expect(withMeta.songs).toBe(rows);
    expect(withMeta.providers).toBe(P1);
    const withoutMeta = show('cache', rows);
    expect(withoutMeta.songs).toBe(rows);
    expect(withoutMeta.providers).toBe(P0);
  });
  it('rows held, no copy and no meta: no providers', () => {
    const rows = [A];
    const out = shownCatalog({ latest: 'cache', rows, copy: null, metaProviders: undefined });
    expect(out.songs).toBe(rows);
    expect(out.providers).toBeUndefined();
  });
  it('no rows and no copy gives the (empty) rows and the meta providers', () => {
    const rows: SongSummary[] = [];
    const out = shownCatalog({ latest: 'none', rows, copy: null, metaProviders: P1 });
    expect(out.songs).toBe(rows);
    expect(out.providers).toBe(P1);
  });
});

describe('snapshotApplyTiming', () => {
  const CASES: [SnapshotSource, IncomingRows, 'now' | 'debounce'][] = [
    ['none', { fromCache: true, rows: [A] }, 'now'],
    ['cache', { fromCache: false, rows: [A] }, 'now'],
    ['cache', { fromCache: false, rows: null }, 'now'],
    ['server', { fromCache: false, rows: [A] }, 'debounce'],
    ['server', { fromCache: true, rows: [A] }, 'debounce'],
    ['server', { fromCache: true, rows: null }, 'now'],
  ];
  it.each(CASES)('applied %s, incoming %j: %s', (applied, incoming, want) => {
    expect(snapshotApplyTiming(applied, incoming)).toBe(want);
  });

  it('a later cache snapshot after a cache snapshot is debounced', () => {
    expect(snapshotApplyTiming('cache', { fromCache: true, rows: [A] })).toBe('debounce');
  });
});

describe('rowsToApply', () => {
  const R1 = [A];
  const R2 = [B];
  it('incoming rows win', () => {
    expect(rowsToApply({ fromCache: false, rows: R1 }, null)).toBe(R1);
    expect(rowsToApply({ fromCache: false, rows: R1 }, { fromCache: false, rows: R2 })).toBe(R1);
  });
  it('a metadata-only snapshot does not drop a pending data change', () => {
    expect(rowsToApply({ fromCache: false, rows: null }, { fromCache: false, rows: R2 })).toBe(R2);
  });
  it('nothing incoming and nothing pending gives null', () => {
    expect(rowsToApply({ fromCache: false, rows: null }, null)).toBeNull();
    expect(rowsToApply({ fromCache: false, rows: null }, { fromCache: false, rows: null })).toBeNull();
  });
});

describe('shouldWriteCopy', () => {
  it('is true only for a server snapshot, no error, providers known', () => {
    expect(shouldWriteCopy({ latest: 'server', error: false, providers: P0 })).toBe(true);
  });
  it('is false for a cache or absent snapshot, an error, or unknown providers', () => {
    expect(shouldWriteCopy({ latest: 'cache', error: false, providers: P0 })).toBe(false);
    expect(shouldWriteCopy({ latest: 'none', error: false, providers: P0 })).toBe(false);
    expect(shouldWriteCopy({ latest: 'server', error: true, providers: P0 })).toBe(false);
    expect(shouldWriteCopy({ latest: 'server', error: false, providers: undefined })).toBe(false);
  });
});

describe('firestoreSourceReducer', () => {
  it('starts empty, with one shared frozen rows array', () => {
    const a = initialFirestoreSourceState('a');
    const b = initialFirestoreSourceState('b');
    expect(a).toEqual({
      key: 'a',
      latest: 'none',
      rows: [],
      error: false,
      graceElapsed: false,
      copyRead: 'unread',
      copy: null,
      metaProviders: undefined,
    });
    expect(a.rows).toBe(b.rows);
    expect(Object.isFrozen(a.rows)).toBe(true);
  });

  it("an action for another key starts from that key's initial state", () => {
    const old = { ...initialFirestoreSourceState('a'), rows: [X], error: true };
    const next = firestoreSourceReducer(old, { type: 'rows', key: 'b', fromCache: true, rows: [Y] });
    expect(next.key).toBe('b');
    expect(next.latest).toBe('cache');
    expect(next.rows).toEqual([Y]);
    expect(next.error).toBe(false);
  });

  it('a rows action from the server sets latest to server', () => {
    const next = firestoreSourceReducer(initialFirestoreSourceState('a'), {
      type: 'rows',
      key: 'a',
      fromCache: false,
      rows: [A],
    });
    expect(next.latest).toBe('server');
    expect(next.rows).toEqual([A]);
  });

  it('rows null keeps the same array', () => {
    const held = [A, B];
    const s = { ...initialFirestoreSourceState('a'), latest: 'cache' as const, rows: held };
    const next = firestoreSourceReducer(s, { type: 'rows', key: 'a', fromCache: false, rows: null });
    expect(next.rows).toBe(held);
    expect(next.latest).toBe('server');
  });

  it('an error keeps rows and latest', () => {
    const held = [A];
    const s = { ...initialFirestoreSourceState('a'), latest: 'server' as const, rows: held };
    const next = firestoreSourceReducer(s, { type: 'rowsError', key: 'a' });
    expect(next.error).toBe(true);
    expect(next.rows).toBe(held);
    expect(next.latest).toBe('server');
  });

  it('grace sets only graceElapsed', () => {
    const s = initialFirestoreSourceState('a');
    expect(firestoreSourceReducer(s, { type: 'grace', key: 'a' })).toEqual({ ...s, graceElapsed: true });
  });

  it('copyRead found sets the copy and found', () => {
    const s = initialFirestoreSourceState('a');
    const copy = copyOf(P0);
    expect(firestoreSourceReducer(s, { type: 'copyRead', key: 'a', copy })).toEqual({
      ...s,
      copy,
      copyRead: 'found',
    });
  });

  it('copyRead missing sets null and missing', () => {
    const s = initialFirestoreSourceState('a');
    expect(firestoreSourceReducer(s, { type: 'copyRead', key: 'a', copy: null })).toEqual({
      ...s,
      copy: null,
      copyRead: 'missing',
    });
  });

  it('metaProviders sets only its field', () => {
    const s = initialFirestoreSourceState('a');
    expect(firestoreSourceReducer(s, { type: 'metaProviders', key: 'a', providers: P0 })).toEqual({
      ...s,
      metaProviders: P0,
    });
  });

  it('metaProviders with equal content returns the same state', () => {
    const s = firestoreSourceReducer(initialFirestoreSourceState('a'), {
      type: 'metaProviders',
      key: 'a',
      providers: P0,
    });
    const again = firestoreSourceReducer(s, {
      type: 'metaProviders',
      key: 'a',
      providers: JSON.parse(JSON.stringify(P0)) as ChartProviders,
    });
    expect(again).toBe(s);
  });

  it('metaProviders with different content makes a new state', () => {
    const s = firestoreSourceReducer(initialFirestoreSourceState('a'), {
      type: 'metaProviders',
      key: 'a',
      providers: P0,
    });
    const next = firestoreSourceReducer(s, { type: 'metaProviders', key: 'a', providers: P1 });
    expect(next).not.toBe(s);
    expect(next.metaProviders).toBe(P1);
  });

  it('stateFor returns the state for its key and the initial state for another', () => {
    const s = { ...initialFirestoreSourceState('a'), rows: [A], latest: 'server' as const };
    expect(stateFor(s, 'a')).toBe(s);
    expect(stateFor(s, 'b')).toEqual(initialFirestoreSourceState('b'));
  });
});
