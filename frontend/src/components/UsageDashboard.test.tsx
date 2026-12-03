// @vitest-environment happy-dom
//
// Camp dashboard (2026-08-29). The behavior pinned here is the ACCESS GATE:
// only the owner's account may see the page, and a non-matching (or signed-out)
// account must get "Not available" AND must never open a Firestore
// subscription. firestore.rules enforces the same address server-side, but a
// regression here would put the read attempt on the wire and paint a shell of
// a dashboard, so it is worth a test of its own.
//
// Also pinned: a failing telemetry stream degrades to the inline note instead
// of throwing, since the beacon work's whole premise is that it can never
// break the app.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { UsageDashboard } from './UsageDashboard';
import { DEVICE_RENDER_COPY, PEOPLE_PANEL_COPY, WEEK_LIMIT, stampFormatter } from './dashboardShared';

/** The people list and the grouped error/failure chips link into the person
 *  view (#542), so the page needs a router. */
function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <UsageDashboard />
    </MemoryRouter>
  );
}

// --- Mocks -----------------------------------------------------------------

// Nico's uid — the "owning account" used throughout the rest of this file's
// tests. Matches DASHBOARD_UIDS in dashboardShared.ts.
const mockUser: { uid: string } | null = { uid: 'KzlTHsP7Q9YPiRPv7QkgT30S03X2' };
let currentUser: { uid: string; getIdToken?: () => Promise<string> } | null = mockUser;

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: currentUser }),
}));

vi.mock('../firebase', () => ({ db: {} }));

// onSnapshot handles: capture the callbacks so a test can drive the stream.
type Handlers = { next: (snap: unknown) => void; error: (e: unknown) => void };
let handlers: Handlers[] = [];
const unsubscribe = vi.fn();

// Query-builder calls are recorded so a test can assert the telemetry stream is
// actually windowed rather than reading the whole collection.
const whereCalls: unknown[][] = [];
const limitCalls: number[] = [];

// The Groove Sync panel's band-name lookup (#547) reads `groups/{id}` with
// getDoc. `groupDocs` is the fixture: a `{ name }` resolves, `null` (or an
// id not in the map) is a band that no longer exists, and `groupLookupFails`
// makes every read reject the way a rules denial would.
let groupDocs: Record<string, { name: string } | null> = {};
let groupLookupFails = false;
const getDocIds: string[] = [];
/** When true, each getDoc stays pending until `releaseGroupReads()`. */
let holdGroupReads = false;
let heldGroupReads: (() => void)[] = [];
function releaseGroupReads() {
  const held = heldGroupReads;
  heldGroupReads = [];
  held.forEach((release) => release());
}

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn((n: number) => {
    limitCalls.push(n);
    return {};
  }),
  where: vi.fn((...args: unknown[]) => {
    whereCalls.push(args);
    return {};
  }),
  doc: vi.fn((_db: unknown, _collection: string, id: string) => ({ id })),
  getDoc: vi.fn(async (ref: { id: string }) => {
    getDocIds.push(ref.id);
    if (holdGroupReads) await new Promise<void>((resolve) => heldGroupReads.push(resolve));
    if (groupLookupFails) throw new Error('Missing or insufficient permissions.');
    const data = groupDocs[ref.id] ?? null;
    return { exists: () => data !== null, data: () => data ?? undefined, metadata: { fromCache: false } };
  }),
  Timestamp: {
    fromDate: (d: Date) => ({ __ts: d.getTime(), toDate: () => d }),
  },
  onSnapshot: vi.fn((_q: unknown, next: Handlers['next'], error: Handlers['error']) => {
    handlers.push({ next, error });
    return unsubscribe;
  }),
}));

afterEach(() => {
  cleanup();
  handlers = [];
  whereCalls.length = 0;
  limitCalls.length = 0;
  groupDocs = {};
  groupLookupFails = false;
  getDocIds.length = 0;
  holdGroupReads = false;
  heldGroupReads = [];
  currentUser = mockUser;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  // Idempotent when a test never faked timers; restores real ones for tests
  // that did (final review, 2026-09-15 — see the two `vi.useFakeTimers()`
  // tests below).
  vi.useRealTimers();
});

/**
 * A stat tile's rendered value. The tile is label + value siblings inside one
 * div, and some labels (e.g. "PDF failures") are also a panel heading, so a
 * bare getByText on either the label or the number is ambiguous.
 */
function tileValue(label: string): string | undefined {
  const tile = screen
    .getAllByText(label)
    .map((el) => el.parentElement)
    .find((parent) => parent?.className.includes('flex-col'));
  return tile?.children[1]?.textContent ?? undefined;
}

/** A snapshot shaped like Firestore's, with Timestamp-ish receivedAt. */
function snapshotOf(docs: Record<string, unknown>[]) {
  return {
    docs: docs.map((data, i) => ({
      id: `doc-${i}`,
      data: () => data,
    })),
  };
}

const ts = (d: Date) => ({ toDate: () => d });

/** The Activity panel's people table, once "Show people" is open. Scoped
 *  because the newcomers list under it (#479) repeats the same names. */
const peopleTable = () => screen.getByTestId('people-table');

// --- Tests -----------------------------------------------------------------

describe('UsageDashboard access gate', () => {
  it('renders "Not available" and opens NO subscription for another account', () => {
    currentUser = { uid: 'some-other-uid' };
    renderDashboard();

    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.queryByText('Usage Dashboard')).toBeNull();
    expect(handlers).toHaveLength(0);
  });

  it('renders "Not available" and opens NO subscription when signed out', () => {
    currentUser = null;
    renderDashboard();

    expect(screen.getByText('Not available')).toBeTruthy();
    expect(handlers).toHaveLength(0);
  });

  it('renders the dashboard and subscribes for the owning account (Nico)', () => {
    renderDashboard();

    expect(screen.getByText('Usage Dashboard')).toBeTruthy();
    // One stream for telemetry, one for clientErrors, one for the 30d activity
    // window — in that effect order (the tests below index into `handlers`
    // by it).
    expect(handlers).toHaveLength(3);

    // And every one of them lets go on unmount.
    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(3);
  });

  it('renders the dashboard and subscribes for the second allowed account (Eric)', () => {
    // Eric signs in with Apple, whose token email is a rotatable
    // private-relay address — the gate is uid-based specifically so his
    // access doesn't depend on that email staying stable.
    currentUser = { uid: 'g4BfZQppeWcV1rVyLvvDf5rXka52' };
    renderDashboard();

    expect(screen.getByText('Usage Dashboard')).toBeTruthy();
    expect(handlers).toHaveLength(3);
  });
});

describe('UsageDashboard render on device, by account (#1051)', () => {
  it('counts the accounts of both streams and reads no profile until it is opened', () => {
    renderDashboard();
    const now = new Date();
    act(() => handlers[2].next(snapshotOf([{ event: 'app_open', uid: 'u-30d', receivedAt: ts(now) }])));
    // The 48h stream says what was drawn: the panel waits for it, or for its failure.
    expect(screen.queryByRole('button', { name: DEVICE_RENDER_COPY.show(1) })).toBeNull();
    act(() => handlers[0].error(new Error('denied')));
    expect(screen.getByRole('button', { name: DEVICE_RENDER_COPY.show(1) })).toBeTruthy();
    act(() => handlers[0].next(snapshotOf([{ event: 'pdf_load_ok', uid: 'only-48h', receivedAt: ts(now) }])));
    const toggle = screen.getByRole('button', { name: DEVICE_RENDER_COPY.show(2) });
    expect(getDocIds).toEqual([]);
    act(() => {
      fireEvent.click(toggle);
    });
    // Each account's profile and its own flag are two reads with one id (the viewer's flag is read with theirs).
    expect([...getDocIds].sort()).toEqual([mockUser!.uid, 'only-48h', 'only-48h', 'switches', 'u-30d', 'u-30d'].sort());
  });
});

describe('UsageDashboard telemetry query window', () => {
  it('scopes the telemetry query to the 48h window it claims to show', () => {
    const before = Date.now();
    renderDashboard();
    const after = Date.now();

    // Two `where`s: the telemetry range filter (first) and the 30d activity
    // range filter (second). Both are on receivedAt only — a `where('event',
    // 'in', …)` would demand a composite index. (clientErrors is deliberately
    // unwindowed — "newest 20" is its own contract.)
    expect(whereCalls).toHaveLength(2);
    const [field, op, value] = whereCalls[0] as [string, string, { __ts: number }];
    expect(field).toBe('receivedAt');
    expect(op).toBe('>=');

    // The cutoff is 48h back from subscribe time.
    const WINDOW_MS = 48 * 60 * 60 * 1000;
    expect(value.__ts).toBeGreaterThanOrEqual(before - WINDOW_MS);
    expect(value.__ts).toBeLessThanOrEqual(after - WINDOW_MS);

    const [weekField, weekOp, weekValue] = whereCalls[1] as [string, string, { __ts: number }];
    expect(weekField).toBe('receivedAt');
    expect(weekOp).toBe('>=');
    const WEEK_MS = 30 * 24 * 60 * 60 * 1000;
    expect(weekValue.__ts).toBeGreaterThanOrEqual(before - WEEK_MS);
    expect(weekValue.__ts).toBeLessThanOrEqual(after - WEEK_MS);
  });

  it('keeps the limit as a safety ceiling on all three streams', () => {
    renderDashboard();
    expect(limitCalls).toContain(2000); // telemetry
    expect(limitCalls).toContain(20); // clientErrors
    expect(limitCalls).toContain(WEEK_LIMIT); // 30d activity
  });

  it('says so instead of narrowing silently when the doc cap is hit', () => {
    renderDashboard();
    const now = new Date();

    // A full 2000-doc page means older in-window events fell off the end.
    act(() => {
      handlers[0].next(
        snapshotOf(
          Array.from({ length: 2000 }, () => ({
            event: 'page_view',
            anonId: 'a',
            path: '/camp',
            receivedAt: ts(now),
          }))
        )
      );
    });

    expect(screen.getByText(/some older events not shown/)).toBeTruthy();
    expect(screen.queryByText(/last 48 hours/)).toBeNull();
  });

  it('claims the plain 48h window when under the cap', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) },
        ])
      );
    });

    expect(screen.getByText(/last 48 hours/)).toBeTruthy();
    expect(screen.queryByText(/some older events not shown/)).toBeNull();
  });

  it('never asks Firestore for more than its structured-query limit cap', () => {
    // Firestore rejects any `limit` over 10,000 with invalid-argument — see
    // the WEEK_LIMIT comment in UsageDashboard.tsx. Regressing this raised
    // the constant to 20000 in PR #519 and broke the 30d stream on every load.
    expect(WEEK_LIMIT).toBeLessThanOrEqual(10_000);
  });
});

describe('UsageDashboard streams', () => {
  it('aggregates a telemetry snapshot into the 48h tiles and the feed', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) },
          { event: 'page_view', anonId: 'b', path: '/camp', receivedAt: ts(now) },
          { event: 'band_join', uid: 'u1', bandCode: 'friday-band-2026', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u1', songTitle: 'All of Me', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u1', songTitle: 'Con Alma', receivedAt: ts(now) },
        ])
      );
    });

    // One person opened two songs; the feed rendered the newest rows.
    expect(tileValue('Active users')).toBe('1');
    expect(tileValue('Song opens')).toBe('2');
    expect(screen.getByText('Opened "All of Me"')).toBeTruthy();
    expect(screen.getByText('Joined friday-band-2026')).toBeTruthy();
  });

  it('#547: renders a "Builds in the field" row for a web build and an iOS build', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', uid: 'u1', build: 'abc1234@2026-09-16T00:00', receivedAt: ts(now) },
          { event: 'app_open', platform: 'ios', userAgent: 'MusicForge/94 (iPad; iOS 18.0)', uid: 'u2', receivedAt: ts(now) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Builds in the field' }).closest('section')!;
    expect(within(panel).getByText('Web · abc1234@2026-09-16T00:00')).toBeTruthy();
    expect(within(panel).getByText('iOS · 94')).toBeTruthy();
  });

  it('explains Builds in the field on hover over the whole card', () => {
    renderDashboard();
    act(() => {
      handlers[0].next(snapshotOf([]));
    });
    const panel = screen.getByRole('heading', { name: 'Builds in the field' }).closest('section')!;
    expect(panel.getAttribute('title')).toMatch(/People: how many different people/);
  });

  it('links a named Live feed row to that person view', () => {
    renderDashboard();
    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', displayName: 'Dana', anonId: 'a1', songTitle: 'Con Alma', receivedAt: ts(new Date()) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Live feed' }).closest('section')!;
    const link = within(panel).getByRole('link', { name: 'Dana' });
    expect(link.getAttribute('href')).toBe('/dashboard/person/name%3ADana');
    expect(link.parentElement?.textContent).toBe('Dana opened "Con Alma"');
  });

  it('#547: shows a subdued zero state for Builds in the field when there is nothing yet', () => {
    renderDashboard();
    act(() => {
      handlers[0].next(snapshotOf([]));
    });
    const panel = screen.getByRole('heading', { name: 'Builds in the field' }).closest('section')!;
    expect(within(panel).getByText('No beacons yet in this window.')).toBeTruthy();
  });

  it('no longer renders the camp tiles or the adoption funnel (#542)', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'page_view', anonId: 'a', path: '/join/abc', receivedAt: ts(now) },
          { event: 'band_join', uid: 'u1', bandCode: 'friday-band-2026', receivedAt: ts(now) },
        ])
      );
    });

    expect(screen.queryByText('Page views')).toBeNull();
    expect(screen.queryByText('Unique visitors')).toBeNull();
    expect(screen.queryByText('Joins')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Adoption funnel' })).toBeNull();
    // The historical page_view row is still readable in the feed, though.
    expect(screen.getByText('Viewed /join/abc')).toBeTruthy();
  });

  it('skips docs whose server timestamp has not resolved yet', () => {
    renderDashboard();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', uid: 'u1', songTitle: 'Pending', receivedAt: null },
        ])
      );
    });

    // The pending-write doc is dropped rather than throwing on .toDate().
    expect(screen.queryByText('Opened "Pending"')).toBeNull();
    expect(screen.getByText('Nothing yet in this window.')).toBeTruthy();
  });

  it('shows an inline note when the telemetry stream fails', () => {
    renderDashboard();

    act(() => {
      handlers[0].error(new Error('permission-denied'));
    });

    expect(
      screen.getByText(/Telemetry stream unavailable/)
    ).toBeTruthy();
    // The page itself is still standing.
    expect(screen.getByText('Usage Dashboard')).toBeTruthy();
  });

  it('shows an inline note when the client-errors stream fails', () => {
    renderDashboard();

    act(() => {
      handlers[1].error(new Error('permission-denied'));
    });

    expect(screen.getByText(/Client errors stream unavailable/)).toBeTruthy();
    expect(screen.getByText('Usage Dashboard')).toBeTruthy();
  });

  it('renders a PDF failures row with its kind/status chip and time — #363', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          {
            event: 'pdf_load_failed',
            songTitle: 'Blue in Green',
            stage: 'generate',
            kind: 'http',
            status: '500',
            ms: '1234',
            source: 'follow',
            receivedAt: ts(now),
          },
        ])
      );
    });

    // "PDF failures" is BOTH a stat-tile label and the panel heading, so the
    // queries below have to distinguish them — a bare getByText matches two
    // nodes and throws.
    const panel = screen.getByRole('heading', { name: 'PDF failures' }).closest('section');
    expect(panel).toBeTruthy();
    expect(within(panel!).getByText('Blue in Green')).toBeTruthy();
    expect(within(panel!).getByText('HTTP 500')).toBeTruthy();
    expect(within(panel!).getByText(/1,234ms · follow/)).toBeTruthy();
    expect(within(panel!).getByText(/^1 in \d+h$/)).toBeTruthy();
    // Stat tile shows the same count, alongside the other always-shown tiles.
    expect(tileValue('PDF failures')).toBe('1');
  });

  it('does not surface pdf_load_failed as a raw event name in the live feed', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'network', receivedAt: ts(now) },
        ])
      );
    });

    expect(screen.queryByText('pdf_load_failed')).toBeNull();
  });

  it('renders a Chart load times row per source with p50/p95 and the compiled share', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'pdf_load_ok', songTitle: 'Blue in Green', source: 'follow', cached: 'false', serverMs: '5120', ms: '8400', receivedAt: ts(now) },
          { event: 'pdf_load_ok', songTitle: 'All of Me', source: 'follow', cached: 'true', serverMs: '9', ms: '1200', receivedAt: ts(now) },
          { event: 'pdf_load_ok', songTitle: 'Sunny', source: 'tap', cached: 'true', serverMs: '9', ms: '700', receivedAt: ts(now) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Chart load times' }).closest('section');
    expect(panel).toBeTruthy();
    expect(within(panel!).getByText(/^3 opens in \d+h$/)).toBeTruthy();
    const follow = within(panel!).getByTestId('pdf-latency-follow');
    expect(follow.textContent).toContain('follow');
    expect(follow.textContent).toContain('1 (50%)');
    expect(follow.textContent).toContain('8.4s'); // p95
    const tap = within(panel!).getByTestId('pdf-latency-tap');
    expect(tap.textContent).toContain('0 (0%)');
    expect(within(panel!).queryByTestId('pdf-latency-prefetch')).toBeNull();
    // Not a failure, so the failures tile stays at zero.
    expect(tileValue('PDF failures')).toBe('0');
    // And never as a raw event name in the feed.
    expect(screen.queryByText('pdf_load_ok')).toBeNull();
  });

  it('explains the Chart load times sources under the table (#542)', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'pdf_load_ok', songTitle: 'Sunny', source: 'tap', cached: 'true', serverMs: '9', ms: '700', receivedAt: ts(now) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Chart load times' }).closest('section');
    const explainer = within(panel!).getByTestId('pdf-latency-explainer');
    expect(explainer.textContent).toContain('tap = a person opened a chart and waited');
    expect(explainer.textContent).toContain('prefetch = the app fetched the next setlist chart ahead; nobody was waiting');
    expect(explainer.textContent).toContain("follow = a Groove Sync follower's chart arriving from the leader");
    expect(explainer.textContent).toContain('switch = the app re-rendered the open chart itself after its key changed');
    // Sits under the table, not above it.
    const table = within(panel!).getByRole('table');
    expect(table.compareDocumentPosition(explainer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows a subdued zero state for Chart load times, with no explainer to read', () => {
    renderDashboard();
    act(() => {
      handlers[0].next(snapshotOf([]));
    });
    expect(screen.getByText('No chart opens reported in this window.')).toBeTruthy();
    expect(screen.queryByTestId('pdf-latency-explainer')).toBeNull();
  });

  it('shows a subdued zero state for PDF failures, matching the other panels', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[0].next(
        snapshotOf([{ event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) }])
      );
    });

    expect(screen.getByText('No PDF failures in this window.')).toBeTruthy();
  });

  it('shows an identity chip on each error card: uid prefix, or anonymous', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[1].next(
        snapshotOf([
          {
            message: 'signed-in error',
            uid: 'KzlTHsP7Q9YPiRPv7QkgT30S03X2',
            receivedAt: ts(now),
          },
          {
            message: 'anonymous error',
            receivedAt: ts(now),
          },
        ])
      );
    });

    expect(screen.getByText('KzlTHsP7')).toBeTruthy();
    expect(screen.getByText('anonymous')).toBeTruthy();
  });
});

// The Activity panel (2026-09-03) reads its OWN 30d stream — the third
// onSnapshot — and cuts both columns from it client-side, so the 48h
// telemetry stream never has to grow past its cap.
describe('UsageDashboard activity panel', () => {
  /** The panel's row cells by row label: [24h, 30d] as rendered text. */
  function activityRow(label: string): [string, string] {
    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section');
    expect(panel).toBeTruthy();
    const row = within(panel!).getByText(label).closest('tr');
    expect(row).toBeTruthy();
    const cells = Array.from(row!.querySelectorAll('td'));
    return [cells[0].textContent ?? '', cells[1].textContent ?? ''];
  }

  it('renders the four rows, counting a 20-day-old doc in 30d but not 24h', () => {
    renderDashboard();
    const now = new Date();
    const twentyDaysAgo = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000);

    act(() => {
      handlers[2].next(
        snapshotOf([
          // Today: two people, one of whom opened two songs (one twice).
          { event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) },
          { event: 'app_open', uid: 'u1', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u1', songTitle: 'All of Me', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u1', songTitle: 'All of Me', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u1', songTitle: 'Con Alma', receivedAt: ts(now) },
          // Twenty days ago: a third person who opened one song.
          { event: 'song_open', uid: 'u2', songTitle: 'Sunny', receivedAt: ts(twentyDaysAgo) },
          // Never counted here.
          { event: 'band_join', uid: 'u3', bandCode: 'friday-band-2026', receivedAt: ts(now) },
        ])
      );
    });

    expect(activityRow('Users')).toEqual(['2', '3']);
    expect(activityRow('Opened a song')).toEqual(['1', '2']);
    expect(activityRow('Song opens')).toEqual(['3', '4']);
    expect(activityRow('Distinct songs')).toEqual(['2', '3']);
  });

  it('counts people, not devices: one displayName on three anonIds is one user', () => {
    renderDashboard();
    const now = new Date();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Nico', anonId: 'ipad', receivedAt: ts(now) },
          { event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'All of Me', receivedAt: ts(now) },
          { event: 'song_open', displayName: 'Nico', anonId: 'phone', songTitle: 'Con Alma', receivedAt: ts(now) },
          { event: 'page_view', anonId: 'stranger', path: '/camp', receivedAt: ts(now) },
        ])
      );
    });
    expect(activityRow('Users')).toEqual(['2', '2']);
    expect(activityRow('Opened a song')).toEqual(['1', '1']);
  });

  it('hides the people list by default and reveals it from the toggle', () => {
    // Fixed at a mid-afternoon Pacific instant (final review, 2026-09-15):
    // `earlier` is 1h before `now`, which crossed into the *previous*
    // Pacific calendar day whenever the suite ran between 00:00 and 01:00
    // Pacific, splitting the four docs across two "days" and failing the
    // activeDays assertions below.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T21:00:00Z')); // 2pm PDT
    renderDashboard();
    const now = new Date();
    const earlier = new Date(now.getTime() - 60 * 60 * 1000);
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Nico', anonId: 'ipad', receivedAt: ts(earlier) },
          { event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'All of Me', receivedAt: ts(now) },
          { event: 'song_open', displayName: 'Chris', anonId: 'c1', songTitle: 'Sunny', receivedAt: ts(earlier) },
          { event: 'page_view', anonId: 'stranger', path: '/camp', receivedAt: ts(earlier) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    // Hidden by default: the button carries the count, no rows are rendered.
    const toggle = within(panel).getByRole('button', { name: 'Show people (3)' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByText('Chris')).toBeNull();

    fireEvent.click(toggle);
    expect(within(panel).getByRole('button', { name: 'Hide people' })).toBeTruthy();

    const rowOf = (name: string) => {
      const row = within(peopleTable()).getByText(name).closest('tr')!;
      return Array.from(row.querySelectorAll('td')).map((c) => c.textContent);
    };
    // [platform/device, devices, active days, sessions, song opens, last
    // seen]; Nico first (latest activity). All four docs land in the same
    // Pacific day and no gap exceeds SESSION_GAP_MS, so every row is 1/1.
    // None of these docs carry a `platform` field or userAgent, so
    // docPlatform falls through to 'web' — label is 'Web' (final review,
    // 2026-09-15), not 'Unknown platform'.
    expect(rowOf('Nico').slice(0, 5)).toEqual(['Web', '2', '1', '1', '1']);
    expect(rowOf('Chris').slice(0, 5)).toEqual(['Web', '1', '1', '1', '1']);
    expect(rowOf('Anonymous visitor').slice(0, 5)).toEqual(['Web', '1', '1', '1', '0']);
    expect(within(peopleTable()).getByText('Anonymous visitor').closest('tr')!.className).toContain('text-ink-muted');
    const names = Array.from(peopleTable().querySelectorAll('tbody tr th[scope="row"]'))
      .map((th) => th.textContent)
      .filter((t) => t === 'Nico' || t === 'Chris' || t === 'Anonymous visitor');
    expect(names[0]).toBe('Nico');

    fireEvent.click(within(panel).getByRole('button', { name: 'Hide people' }));
    expect(within(panel).queryByText('Chris')).toBeNull();
  });

  it('says so when the 30d snapshot is exactly at the cap', () => {
    renderDashboard();
    const now = new Date();

    // Half the page is events the panel does NOT count, so the kept docs are
    // well under the cap while the raw page is exactly at it — the cap check
    // has to read snap.docs.length, not the filtered length.
    act(() => {
      handlers[2].next(
        snapshotOf(
          Array.from({ length: WEEK_LIMIT }, (_, i) =>
            i % 2
              ? { event: 'pdf_load_ok', songTitle: 'Sunny', source: 'tap', ms: '900', receivedAt: ts(now) }
              : { event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) }
          )
        )
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section');
    expect(within(panel!).getByText(/30d capped at 10,000 events/)).toBeTruthy();
  });

  it('shows no cap note under the cap', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[2].next(
        snapshotOf([{ event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) }])
      );
    });

    expect(screen.queryByText(/30d capped at/)).toBeNull();
  });

  it('shows a subdued zero state when the week is empty', () => {
    renderDashboard();
    act(() => {
      handlers[2].next(snapshotOf([]));
    });
    expect(screen.getByText('No activity yet in the last 30 days.')).toBeTruthy();
  });

  it('shows an inline note when the 30d stream fails, and keeps the page standing', () => {
    renderDashboard();
    act(() => {
      handlers[2].error(new Error('permission-denied'));
    });
    expect(screen.getByText(/30-day activity stream unavailable/)).toBeTruthy();
    expect(screen.getByText('Usage Dashboard')).toBeTruthy();
  });

  it('surfaces the listener error message as a second line in the banner', () => {
    renderDashboard();
    act(() => {
      handlers[2].error(new Error('boom'));
    });
    expect(screen.getByText(/30-day activity stream unavailable/)).toBeTruthy();
    expect(screen.getByText('boom')).toBeTruthy();
  });

  // --- Platform toggle, active days/sessions columns, people-per-day (#479) -

  it('renders the platform toggle with All pressed by default', () => {
    renderDashboard();
    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    const all = within(panel).getByRole('button', { name: 'All' });
    const web = within(panel).getByRole('button', { name: 'Web' });
    const ios = within(panel).getByRole('button', { name: 'iPad app' });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(web.getAttribute('aria-pressed')).toBe('false');
    expect(ios.getAttribute('aria-pressed')).toBe('false');
    expect(all.classList.contains('outline-accent-strong')).toBe(true);
    expect(web.classList.contains('outline-accent-strong')).toBe(false);
    expect(ios.classList.contains('outline-accent-strong')).toBe(false);
  });

  it('filters the Users 30d count to the platform selected, leaving other panels alone', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'page_view', anonId: 'web1', platform: 'web', path: '/camp', receivedAt: ts(now) },
          { event: 'page_view', anonId: 'web2', platform: 'web', path: '/camp', receivedAt: ts(now) },
          { event: 'app_open', uid: 'ios1', platform: 'ios', receivedAt: ts(now) },
        ])
      );
    });

    expect(activityRow('Users')).toEqual(['3', '3']);

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: 'iPad app' }));
    expect(activityRow('Users')).toEqual(['1', '1']);

    fireEvent.click(within(panel).getByRole('button', { name: 'Web' }));
    expect(activityRow('Users')).toEqual(['2', '2']);

    fireEvent.click(within(panel).getByRole('button', { name: 'All' }));
    expect(activityRow('Users')).toEqual(['3', '3']);
  });

  it('shows Active days and Sessions columns in the people list, sourced from ActivityPerson', () => {
    // Fixed at a mid-afternoon Pacific instant (final review, 2026-09-15):
    // `threeHoursAgo` crossed into the previous Pacific calendar day whenever
    // the suite ran between 00:00 and 03:00 Pacific, which would make
    // activeDays 2 instead of the 1 asserted below.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T21:00:00Z')); // 2pm PDT
    renderDashboard();
    const now = new Date();
    const threeHoursAgo = new Date(now.getTime() - 3 * 60 * 60 * 1000);

    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'All of Me', receivedAt: ts(threeHoursAgo) },
          { event: 'song_open', displayName: 'Nico', anonId: 'laptop', songTitle: 'Con Alma', receivedAt: ts(now) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));

    expect(within(peopleTable()).getByText('Active days')).toBeTruthy();
    expect(within(peopleTable()).getByText('Sessions')).toBeTruthy();

    const row = within(peopleTable()).getByText('Nico').closest('tr')!;
    const cells = Array.from(row.querySelectorAll('td')).map((c) => c.textContent);
    // [platform/device, devices, active days, sessions, song opens, last seen].
    // One Pacific day, but a 3h gap exceeds SESSION_GAP_MS: 1 day, 2 sessions.
    expect(cells[2]).toBe('1');
    expect(cells[3]).toBe('2');
    expect(cells[4]).toBe('2');
  });

  it('renders 30 people-per-day bars, labeled with the first and last day', () => {
    renderDashboard();
    const now = new Date();

    act(() => {
      handlers[2].next(
        snapshotOf([{ event: 'page_view', anonId: 'a', path: '/camp', receivedAt: ts(now) }])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    expect(within(panel).getByText('People per day')).toBeTruthy();
    expect(within(panel).getAllByTestId('people-per-day-bar')).toHaveLength(30);
  });

  // --- People per week and the newcomers list (#479) ----------------------

  /** [week cell, people cell] per row of the people-per-week table. */
  function weekRows(panel: HTMLElement): [string, string][] {
    const block = within(panel).getByTestId('people-per-week');
    return Array.from(block.querySelectorAll('tbody tr')).map((tr) => [
      tr.querySelector('th')?.textContent ?? '',
      tr.querySelector('td')?.textContent ?? '',
    ]);
  }

  it('renders people per Pacific week under the strip, ending in a partial week, with the 30-day total and the note', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z')); // Wed 2pm PDT
    renderDashboard();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Ana', receivedAt: ts(new Date('2026-10-21T18:00:00Z')) },
          // Sun 10-18 23:00 PDT — Monday 10-19 in UTC, still last week in Pacific.
          { event: 'app_open', displayName: 'Ana', receivedAt: ts(new Date('2026-10-19T06:00:00Z')) },
          { event: 'song_open', displayName: 'Ben', songTitle: 'Sunny', receivedAt: ts(new Date('2026-10-13T18:00:00Z')) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    expect(within(panel).getByText(PEOPLE_PANEL_COPY.perWeekHeading)).toBeTruthy();
    const rows = weekRows(panel);
    // 30 Pacific days 09-22 to 10-21: weeks of 09-21 (cut) … 10-19 (current).
    const partial = ` (${PEOPLE_PANEL_COPY.partialWeek})`;
    expect(rows).toEqual([
      [`2026-09-21${partial}`, '0'],
      ['2026-09-28', '0'],
      ['2026-10-05', '0'],
      ['2026-10-12', '2'],
      [`2026-10-19${partial}`, '1'],
    ]);
    expect(within(panel).getByTestId('people-window-total').textContent).toBe(PEOPLE_PANEL_COPY.windowTotal(2));
    expect(within(panel).getByText(PEOPLE_PANEL_COPY.perWeekNote)).toBeTruthy();
  });

  it('lists people first seen in the window under the people table, newest first, with provider shown as a dash', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z'));
    renderDashboard();
    const now = Date.now();
    act(() => {
      handlers[2].next(
        snapshotOf([
          // Seen 31 days ago (the query's slack), so not first seen in the window.
          { event: 'app_open', displayName: 'Old Hand', receivedAt: ts(new Date(now - 31 * 24 * 60 * 60 * 1000)) },
          { event: 'app_open', displayName: 'Old Hand', receivedAt: ts(new Date(now - 60 * 60 * 1000)) },
          { event: 'app_open', displayName: 'Early', receivedAt: ts(new Date('2026-10-02T18:00:00Z')) },
          { event: 'app_open', displayName: 'Early', receivedAt: ts(new Date('2026-10-20T18:00:00Z')) },
          { event: 'song_open', displayName: 'Late', songTitle: 'Sunny', receivedAt: ts(new Date('2026-10-15T18:00:00Z')) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    expect(within(panel).queryByTestId('newcomers')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));

    const block = within(panel).getByTestId('newcomers');
    expect(within(block).getByText(PEOPLE_PANEL_COPY.newcomersHeading)).toBeTruthy();
    expect(within(block).getByText(PEOPLE_PANEL_COPY.newcomersNote)).toBeTruthy();
    const headers = Array.from(block.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers).toEqual(['Name', 'First seen', 'Last seen', 'Provider', 'Sessions']);
    const rows = Array.from(block.querySelectorAll('tbody tr')).map((tr) => [
      tr.querySelector('th')?.textContent,
      ...Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    ]);
    expect(rows.map((r) => r[0])).toEqual(['Late', 'Early']);
    // [name, first seen, last seen, provider, sessions]
    expect(rows[1][1]).toBe(stampFormatter.format(new Date('2026-10-02T18:00:00Z')));
    expect(rows[1][2]).toBe(stampFormatter.format(new Date('2026-10-20T18:00:00Z')));
    expect(rows[1][3]).toBe(PEOPLE_PANEL_COPY.noProvider);
    expect(rows[1][4]).toBe('2');
    // The people table above still lists Old Hand.
    expect(within(panel).getAllByText('Old Hand').length).toBe(1);
  });

  it('shows the provider from sign-in rows in the 30d stream, adds no person for them, and drops the old Provider note (#815)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z'));
    renderDashboard();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Ana', receivedAt: ts(new Date('2026-10-21T12:00:00Z')) },
          // Older, then newer: the most recent sign-in decides.
          { event: 'signin_done', displayName: 'Ana', provider: 'apple', receivedAt: ts(new Date('2026-10-18T18:00:00Z')) },
          { event: 'signin_done', displayName: 'Ana', provider: 'google', receivedAt: ts(new Date('2026-10-21T11:59:00Z')) },
          { event: 'app_open', displayName: 'Ben', receivedAt: ts(new Date('2026-10-19T18:00:00Z')) },
          // A sign-in with no activity beside it is nobody.
          { event: 'signin_done', displayName: 'Ghost', provider: 'google', receivedAt: ts(new Date('2026-10-21T10:00:00Z')) },
        ])
      );
    });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    const usersRow = within(panel).getByText('Users').closest('tr')!;
    // now = 10-21 21:00Z: Ana is inside 24h, Ben only inside 30d; Ghost is nobody.
    expect(Array.from(usersRow.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['1', '2']);
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));
    const block = within(panel).getByTestId('newcomers');
    const rows = Array.from(block.querySelectorAll('tbody tr')).map((tr) => [
      tr.querySelector('th')?.textContent,
      tr.querySelectorAll('td')[2]?.textContent,
    ]);
    // Newest first seen first: Ana (10-21) before Ben (10-19).
    expect(rows).toEqual([
      ['Ana', 'google'],
      ['Ben', PEOPLE_PANEL_COPY.noProvider],
    ]);
    expect(within(block).queryByText(/until sign-ins are sent/)).toBeNull();
    expect(PEOPLE_PANEL_COPY.newcomersNote).not.toMatch(/Provider/);
  });

  it('says so in words when nobody was first seen in the window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z'));
    renderDashboard();
    const now = Date.now();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Old Hand', receivedAt: ts(new Date(now - 31 * 24 * 60 * 60 * 1000)) },
          { event: 'app_open', displayName: 'Old Hand', receivedAt: ts(new Date(now - 60 * 60 * 1000)) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));
    expect(within(within(panel).getByTestId('newcomers')).getByText(PEOPLE_PANEL_COPY.noNewcomers)).toBeTruthy();
  });

  it('applies the platform toggle to both new blocks', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T21:00:00Z'));
    renderDashboard();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Web One', platform: 'web', receivedAt: ts(new Date('2026-10-20T18:00:00Z')) },
          { event: 'app_open', displayName: 'Web Two', platform: 'web', receivedAt: ts(new Date('2026-10-21T18:00:00Z')) },
          { event: 'app_open', displayName: 'Pad', platform: 'ios', receivedAt: ts(new Date('2026-10-21T19:00:00Z')) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));
    const newcomerNames = () =>
      Array.from(within(panel).getByTestId('newcomers').querySelectorAll('tbody th')).map((th) => th.textContent);
    const lastWeek = () => weekRows(panel)[weekRows(panel).length - 1][1];

    expect(lastWeek()).toBe('3');
    expect(within(panel).getByTestId('people-window-total').textContent).toBe(PEOPLE_PANEL_COPY.windowTotal(3));
    expect(newcomerNames()).toEqual(['Pad', 'Web Two', 'Web One']);

    fireEvent.click(within(panel).getByRole('button', { name: 'iPad app' }));
    expect(lastWeek()).toBe('1');
    expect(within(panel).getByTestId('people-window-total').textContent).toBe(PEOPLE_PANEL_COPY.windowTotal(1));
    expect(newcomerNames()).toEqual(['Pad']);

    fireEvent.click(within(panel).getByRole('button', { name: 'All' }));
    expect(lastWeek()).toBe('3');
    expect(newcomerNames()).toEqual(['Pad', 'Web Two', 'Web One']);
  });
});


describe('admin dashboard identity join', () => {
  it('uses the authenticated endpoint to name UID-only events alongside historical events', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { u1: 'Current Name' } })));
    renderDashboard();
    const now = new Date();
    await act(async () => {
      handlers[0].next(snapshotOf([
        { event: 'song_open', uid: 'u1', songTitle: 'Sunny', receivedAt: ts(now) },
        { event: 'song_open', displayName: 'Historical Name', songTitle: 'Con Alma', receivedAt: ts(now) },
        { event: 'camp_landing_view', anonId: 'old', path: '/camp', receivedAt: ts(now) },
        { event: 'landing_view', anonId: 'new', path: '/how-it-works', receivedAt: ts(now) },
      ]));
    });
    // Named feed rows split the name into a person-view link (2026-09-17).
    const feedText = (name: string) => screen.getByRole('link', { name }).parentElement?.textContent;
    expect(await screen.findByRole('link', { name: 'Current Name' })).toBeTruthy();
    expect(feedText('Current Name')).toBe('Current Name opened "Sunny"');
    expect(feedText('Historical Name')).toBe('Historical Name opened "Con Alma"');
    // Both landing aliases are normalized to page_view at the read boundary
    // and stay readable in the feed (there is no tile for them since #542).
    expect(screen.getByText('Viewed /camp')).toBeTruthy();
    expect(screen.getByText('Viewed /how-it-works')).toBeTruthy();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/v2/dashboard/identities');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' });
    expect(JSON.parse(String(init?.body))).toEqual({ uids: ['u1'] });
  });

  it('shows a lookup failure without losing activity', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
    renderDashboard();
    await act(async () => handlers[0].next(snapshotOf([
      { event: 'song_open', uid: 'u1', songTitle: 'Sunny', receivedAt: ts(new Date()) },
    ])));
    expect(await screen.findByText(/Display names stream unavailable/)).toBeTruthy();
    expect(screen.getByText('Opened "Sunny"')).toBeTruthy();
    expect(tileValue('Song opens')).toBe('1');
  });

  it('never requests profile names for an unauthorized viewer', () => {
    currentUser = { uid: 'ordinary-user', getIdToken: vi.fn() };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderDashboard();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(currentUser.getIdToken).not.toHaveBeenCalled();
  });
});

describe('UsageDashboard Groove Sync sessions panel (#542)', () => {
  it('renders one row per lead with the leader, band name, first song, and resolved follower names', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ names: { 'web-follower-uid': 'Web Follower' } }))
    );
    groupDocs = { g1: { name: 'Swing Band' } };
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'groove_lead', groupId: 'g1', bandCode: 'swing-band', displayName: 'Sam', songTitle: 'All of Me', receivedAt: ts(new Date(now - 3_600_000)) },
          // iPad follower: carries displayName.
          { event: 'groove_follow', groupId: 'g1', displayName: 'Alex', anonId: 'ipad-1', receivedAt: ts(new Date(now - 3_500_000)) },
          // Web follower: uid only, named through the identities lookup.
          { event: 'groove_follow', groupId: 'g1', uid: 'web-follower-uid', receivedAt: ts(new Date(now - 3_400_000)) },
          // Signed-out device: no name, no uid — short device id, never blank.
          { event: 'groove_follow', groupId: 'g1', anonId: 'anon-device-xyz', receivedAt: ts(new Date(now - 3_300_000)) },
          // A follow in another group with no lead in the window: dropped.
          { event: 'groove_follow', groupId: 'g-other', displayName: 'Stray', receivedAt: ts(new Date(now - 3_200_000)) },
        ])
      );
    });

    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    // First-seen order; the web follower's name arrives from the lookup.
    // Each follower is its own element since #542 (a link into the person
    // view where the row carries a key), so match on the cell's text.
    const followers = await within(panel).findByText('Web Follower');
    expect(followers.closest('td')!.textContent).toBe('Alex, Web Follower, Device anon-dev');
    expect(within(panel).getByRole('link', { name: 'Alex' }).getAttribute('href')).toBe('/dashboard/person/name%3AAlex');
    expect(within(panel).getByRole('link', { name: 'Web Follower' }).getAttribute('href')).toBe('/dashboard/person/name%3AWeb%20Follower');
    expect(within(panel).getByRole('link', { name: 'Device anon-dev' }).getAttribute('href')).toBe('/dashboard/person/anon%3Aanon-device-xyz');
    expect(within(panel).getByRole('link', { name: 'Sam' }).getAttribute('href')).toBe('/dashboard/person/name%3ASam');
    // #547: the groupId resolves to the band's name; the id and the code
    // stay in the cell's tooltip. One groups read, for the one group.
    const band = await within(panel).findByText('Swing Band');
    expect(band.closest('td')!.getAttribute('title')).toBe('Band id g1 · code swing-band');
    expect(within(panel).queryByText('swing-band')).toBeNull();
    expect(getDocIds).toEqual(['g1']);
    expect(within(panel).getByText('All of Me')).toBeTruthy();
    expect(within(panel).queryByText(/Stray/)).toBeNull();
    expect(within(panel).getAllByRole('row')).toHaveLength(2); // header + one session
    expect(within(panel).queryByText('No Groove Sync sessions in the last 48h')).toBeNull();
  });

  it('shows the empty state once loaded with no leads in the window', () => {
    renderDashboard();
    const now = new Date();
    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', uid: 'u1', songTitle: 'Sunny', receivedAt: ts(now) },
          // A follow with no lead in the window makes no row on its own.
          { event: 'groove_follow', groupId: 'g1', displayName: 'Alex', receivedAt: ts(now) },
        ])
      );
    });
    expect(screen.getByText('No Groove Sync sessions in the last 48h')).toBeTruthy();
    // No session rows, so nothing to look up.
    expect(getDocIds).toEqual([]);
  });

  it('#547: says "Deleted band" with the short id for a group that no longer exists, and explains an iPad lead\'s missing first song', async () => {
    groupDocs = { 'g-gone-12345': null };
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          // iPad-app lead: no songTitle on the iOS groove_lead beacon.
          { event: 'groove_lead', groupId: 'g-gone-12345', displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: 'MusicForge/94 (iPad)', receivedAt: ts(new Date(now - 3_600_000)) },
        ])
      );
    });
    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    const deleted = await within(panel).findByText('Deleted band');
    const cell = deleted.closest('td')!;
    expect(cell.textContent).toBe('Deleted band g-gone-1');
    expect(cell.getAttribute('title')).toBe('Band id g-gone-12345 — no longer exists');
    const dash = within(panel).getByText('—');
    expect(dash.getAttribute('title')).toBe('Not sent by the iPad app');
  });

  it('#547: falls back to the short group id when the groups read is refused, and says the lookup failed', async () => {
    groupLookupFails = true;
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'groove_lead', groupId: 'g1-abcdefgh', displayName: 'Sam', songTitle: 'Sunny', receivedAt: ts(new Date(now - 3_600_000)) },
        ])
      );
    });
    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    expect(await screen.findByText(/Band names stream unavailable/)).toBeTruthy();
    const cell = within(panel).getByText('Group g1-abcde').closest('td')!;
    expect(cell.getAttribute('title')).toBe('Band id g1-abcdefgh');
    // One read, no retry loop on failure.
    expect(getDocIds).toEqual(['g1-abcdefgh']);
  });

  it('#547: a read still in flight when the next snapshot changes the group set is kept, and no group is read twice', async () => {
    // persistentLocalCache delivers a cached snapshot and then the server's;
    // the first run's reads must land even though the id set changed under it.
    groupDocs = { g1: { name: 'Nico Solo' }, g2: { name: 'Swing Band' } };
    holdGroupReads = true;
    renderDashboard();
    const now = Date.now();
    const lead = (groupId: string, agoMs: number) => ({
      event: 'groove_lead', groupId, displayName: 'Sam', songTitle: 'Sunny', receivedAt: ts(new Date(now - agoMs)),
    });
    await act(async () => {
      handlers[0].next(snapshotOf([lead('g1', 3_600_000)]));
    });
    expect(getDocIds).toEqual(['g1']);
    await act(async () => {
      handlers[0].next(snapshotOf([lead('g1', 3_600_000), lead('g2', 1_800_000)]));
    });
    expect(getDocIds).toEqual(['g1', 'g2']);
    await act(async () => {
      releaseGroupReads();
    });
    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    expect(await within(panel).findByText('Nico Solo')).toBeTruthy();
    expect(within(panel).getByText('Swing Band')).toBeTruthy();
    expect(screen.queryByText(/Band names stream unavailable/)).toBeNull();
  });

  it('#547: the failure note clears once a later lookup succeeds', async () => {
    groupLookupFails = true;
    groupDocs = { g2: { name: 'Swing Band' } };
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(snapshotOf([{ event: 'groove_lead', groupId: 'g1', displayName: 'Sam', receivedAt: ts(new Date(now - 3_600_000)) }]));
    });
    expect(await screen.findByText(/Band names stream unavailable/)).toBeTruthy();
    groupLookupFails = false;
    groupDocs = { g1: { name: 'Nico Solo' }, g2: { name: 'Swing Band' } };
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'groove_lead', groupId: 'g1', displayName: 'Sam', receivedAt: ts(new Date(now - 3_600_000)) },
          { event: 'groove_lead', groupId: 'g2', displayName: 'Sam', receivedAt: ts(new Date(now - 1_800_000)) },
        ])
      );
    });
    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    // The failed g1 read is tried again with the new set, and succeeds.
    expect(await within(panel).findByText('Nico Solo')).toBeTruthy();
    expect(within(panel).getByText('Swing Band')).toBeTruthy();
    expect(screen.queryByText(/Band names stream unavailable/)).toBeNull();
    expect(getDocIds).toEqual(['g1', 'g1', 'g2']);
  });

  it('#547: a web lead with no first song shows the dash without the iPad explanation', async () => {
    groupDocs = { g1: { name: 'Nico Solo' } };
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'groove_lead', groupId: 'g1', uid: 'u-nico', anonId: 'mac-1', receivedAt: ts(new Date(now - 3_600_000)) },
        ])
      );
    });
    const panel = screen.getByText('Groove Sync sessions').closest('section')!;
    await within(panel).findByText('Nico Solo');
    expect(within(panel).getByText('—').getAttribute('title')).toBeNull();
  });
});

describe('UsageDashboard people list device join (#547)', () => {
  const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0 Safari/537.36';

  it('folds a browser\'s uid-less rows into the account it signed in with, badged "matched by device"', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      // The 30d stream feeds the Activity panel (handlers[2]).
      handlers[2].next(
        snapshotOf([
          // Before the device picked up the new bundle: anonId, no uid.
          { event: 'song_open', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date(now - 2 * 3_600_000)) },
          // After: the same browser, signed in.
          { event: 'song_open', anonId: 'mac-1', uid: 'u-sam', userAgent: MAC_UA, songTitle: 'Con Alma', receivedAt: ts(new Date(now - 3_600_000)) },
          // A device shared by two accounts: its own uid-less row stays a device-person.
          { event: 'page_view', anonId: 'shared-ipad', receivedAt: ts(new Date(now - 3 * 3_600_000)) },
          { event: 'page_view', anonId: 'shared-ipad', uid: 'u-a', receivedAt: ts(new Date(now - 4 * 3_600_000)) },
          { event: 'page_view', anonId: 'shared-ipad', uid: 'u-b', receivedAt: ts(new Date(now - 5 * 3_600_000)) },
        ])
      );
    });
    // Users 30d: Sam, u-a, u-b, and the shared device — the matched row made no fifth.
    fireEvent.click(await screen.findByRole('button', { name: 'Show people (4)' }));
    const sam = (await within(await screen.findByTestId('people-table')).findByRole('link', { name: 'Sam' })).closest('tr')!;
    // Both song opens count under Sam, not one under Sam and one under a device.
    expect(within(sam).getAllByRole('cell')[4].textContent).toBe('2');
    const badge = within(sam).getByText('matched by device');
    expect(badge.getAttribute('title')).toContain('signed in');
    const shared = screen.getByText('device shared by 2 accounts').closest('tr')!;
    expect(within(shared).getByRole('link', { name: 'Anonymous visitor' })).toBeTruthy();
  });

  it('shows no device badge on a person whose rows all carried the uid', async () => {
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[2].next(
        snapshotOf([
          { event: 'song_open', anonId: 'mac-1', uid: 'u-sam', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date(now - 3_600_000)) },
        ])
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Show people/ }));
    expect(screen.queryByText('matched by device')).toBeNull();
    expect(screen.queryByText(/device shared by/)).toBeNull();
  });
});

describe('UsageDashboard Devices panel browser and platform breakdowns (#350)', () => {
  const EDGE_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.56';
  const CHROME_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.37 Version/17.0 Safari/605.1.15';
  // URLSession's default: the app sets no User-Agent header.
  const IOS_APP = 'MusicForge/94 CFNetwork/1568.300.101 Darwin/24.2.0';
  const SAFARI_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15';

  it('renders a Browser and a Platform breakdown beside the device list, one count per visitor', () => {
    renderDashboard();
    const now = new Date();
    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', uid: 'u-edge', userAgent: EDGE_MAC, platform: 'web', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u-edge', userAgent: EDGE_MAC, platform: 'web', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u-chrome', userAgent: CHROME_IPAD, platform: 'web', receivedAt: ts(now) },
          { event: 'page_view', anonId: 'a-safari', userAgent: SAFARI_IPAD, platform: 'web', receivedAt: ts(now) },
          // The iPad app: a platform visitor, not a browser one.
          { event: 'app_open', displayName: 'Alex', anonId: 'ipad-1', platform: 'ios', userAgent: IOS_APP, receivedAt: ts(now) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Devices' }).closest('section')!;
    expect(within(panel).getByText('4 people')).toBeTruthy();

    const browser = within(panel).getByTestId('breakdown-browser');
    expect(within(browser).getByText('Browser')).toBeTruthy();
    const browserRows = within(browser).getAllByTestId('bar-row').map((r) => r.textContent);
    expect(browserRows).toEqual(['Edge1', 'Chrome1', 'Safari1']);

    const platform = within(panel).getByTestId('breakdown-platform');
    expect(within(platform).getByText('Platform')).toBeTruthy();
    expect(within(platform).getAllByTestId('bar-row').map((r) => r.textContent)).toEqual(['Web3', 'iPad app1']);

    // The device list is unchanged above them: Safari and Chrome on iPadOS
    // claim a desktop Macintosh, so classifyDevice files them under Mac, and
    // the app's CFNetwork user agent names no device, so Other — both as
    // before this PR.
    const device = within(panel).getByTestId('breakdown-device');
    expect(within(device).getAllByTestId('bar-row').map((r) => r.textContent)).toEqual(['Mac3', 'Other1']);
    // The three h3s give the lists structure under the panel's h2.
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Device', 'Browser', 'Platform']);
  });

  it('keeps the single empty note when the window has no visitors', () => {
    renderDashboard();
    act(() => {
      handlers[0].next(snapshotOf([]));
    });
    const panel = screen.getByRole('heading', { name: 'Devices' }).closest('section')!;
    expect(within(panel).getByText('No devices seen yet in this window.')).toBeTruthy();
    expect(within(panel).queryByTestId('breakdown-browser')).toBeNull();
  });
});

describe('UsageDashboard person links and grouped diagnostics (#542)', () => {
  it('links each name in the people list to the person view, keyed by name, uid, or anonId', () => {
    renderDashboard();
    const now = new Date();
    act(() => {
      handlers[2].next(
        snapshotOf([
          { event: 'app_open', displayName: 'Sam Jones', anonId: 'ipad', receivedAt: ts(now) },
          { event: 'song_open', uid: 'u-web', anonId: 'mac', songTitle: 'Sunny', receivedAt: ts(now) },
          { event: 'page_view', anonId: 'stranger', path: '/how-it-works', receivedAt: ts(now) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: /Show people/ }));
    expect(within(peopleTable()).getByRole('link', { name: 'Sam Jones' }).getAttribute('href')).toBe('/dashboard/person/name%3ASam%20Jones');
    expect(within(peopleTable()).getByRole('link', { name: 'User u-web' }).getAttribute('href')).toBe('/dashboard/person/uid%3Au-web');
    expect(within(peopleTable()).getByRole('link', { name: 'Anonymous visitor' }).getAttribute('href')).toBe('/dashboard/person/anon%3Astranger');
  });

  it('groups repeated client errors with a count, names the reporters, and links them to the person view', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderDashboard();
    const now = Date.now();
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605 Safari/605';
    await act(async () => {
      handlers[1].next(
        snapshotOf([
          { message: 'boom', source: 'window.onerror', uid: 'u-sam', userAgent: mac, url: 'https://www.musicforge.org/setlist/abc', receivedAt: ts(new Date(now - 1000)) },
          { message: 'boom', source: 'window.onerror', uid: 'u-other', userAgent: mac, url: 'https://www.musicforge.org/history', receivedAt: ts(new Date(now - 2000)) },
          { message: 'boom', source: 'window.onerror', receivedAt: ts(new Date(now - 3000)) },
          { message: 'other thing', receivedAt: ts(new Date(now - 4000)) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'Errors' }).closest('section')!;
    // Four reports in the aside, two groups in the list.
    expect(within(panel).getByText(/^4 in \d+h$/)).toBeTruthy();
    const groups = within(panel).getAllByTestId('error-group');
    expect(groups).toHaveLength(2);
    const boom = groups[0];
    expect(within(boom).getByText('boom')).toBeTruthy();
    expect(within(boom).getByText('×3')).toBeTruthy();
    // Resolved name links by name; unresolved verified uid links by uid;
    // the anonymous report is a plain chip.
    const sam = await within(boom).findByRole('link', { name: 'Sam' });
    expect(sam.getAttribute('href')).toBe('/dashboard/person/name%3ASam');
    expect(within(boom).getByRole('link', { name: 'u-other' }).getAttribute('href')).toBe('/dashboard/person/uid%3Au-other');
    expect(within(boom).getByText('anonymous')).toBeTruthy();
    expect(within(boom).queryByRole('link', { name: 'anonymous' })).toBeNull();
    // Device and page, deduped.
    expect(within(boom).getByText('Web / Mac · /setlist/abc, /history')).toBeTruthy();
    expect(within(groups[1]).getByText('×1')).toBeTruthy();
  });

  it('groups PDF failures by song and kind with a count, who, device, and source', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderDashboard();
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'http', status: '500', ms: '1234', source: 'follow', uid: 'u-sam', userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit', receivedAt: ts(new Date(now - 1000)) },
          { event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'http', status: '500', ms: '900', source: 'tap', displayName: 'Alex', anonId: 'ipad-1', platform: 'ios', userAgent: 'MusicForge/94 (iPad)', receivedAt: ts(new Date(now - 2000)) },
          { event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'timeout', receivedAt: ts(new Date(now - 3000)) },
        ])
      );
    });
    const panel = screen.getByRole('heading', { name: 'PDF failures' }).closest('section')!;
    expect(tileValue('PDF failures')).toBe('3');
    expect(within(panel).getByText(/^3 in \d+h$/)).toBeTruthy();
    const groups = within(panel).getAllByTestId('pdf-failure-group');
    expect(groups).toHaveLength(2);
    const http = groups[0];
    expect(within(http).getByText('HTTP 500')).toBeTruthy();
    expect(within(http).getByText('×2')).toBeTruthy();
    expect(within(http).getByText(/1,234ms · follow, tap/)).toBeTruthy();
    expect((await within(http).findByRole('link', { name: 'Sam' })).getAttribute('href')).toBe('/dashboard/person/name%3ASam');
    expect(within(http).getByRole('link', { name: 'Alex' }).getAttribute('href')).toBe('/dashboard/person/name%3AAlex');
    expect(within(http).getByText('Web / Mac, iOS app / iPad')).toBeTruthy();
    expect(within(groups[1]).getByText('timed out')).toBeTruthy();
    expect(within(groups[1]).getByText('Unknown')).toBeTruthy();
  });
});
