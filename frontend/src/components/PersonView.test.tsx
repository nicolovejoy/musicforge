// @vitest-environment happy-dom
//
// Person view (#542, PR c). Pinned here: the route renders the view for the
// owning account and refuses (with NO subscription) for anyone else; a
// `name:` key merges iPad-app rows with web rows and says "matched by name";
// a key with URL-unsafe characters survives the route param; the grouped
// Errors / PDF failures for the person; and the empty state.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { PersonView } from './PersonView';
import { PERSON_ROUTE_PATH, personPath } from './usageDashboardLogic';
import { WEEK_LIMIT } from './dashboardShared';

// --- Mocks (same shape as UsageDashboard.test.tsx) --------------------------

const mockUser: { uid: string } | null = { uid: 'KzlTHsP7Q9YPiRPv7QkgT30S03X2' }; // Nico
let currentUser: { uid: string; getIdToken?: () => Promise<string> } | null = mockUser;

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: currentUser }),
}));

vi.mock('../firebase', () => ({ db: {} }));

type Handlers = { next: (snap: unknown) => void; error: (e: unknown) => void };
let handlers: Handlers[] = [];
const unsubscribe = vi.fn();
const limitCalls: number[] = [];

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn((n: number) => {
    limitCalls.push(n);
    return {};
  }),
  where: vi.fn(() => ({})),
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
  limitCalls.length = 0;
  currentUser = mockUser;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function snapshotOf(docs: Record<string, unknown>[]) {
  return { docs: docs.map((data, i) => ({ id: `doc-${i}`, data: () => data })) };
}

const ts = (d: Date) => ({ toDate: () => d });

/** Mount the real route path with the view, at the URL `personPath` mints. */
function renderAt(key: string) {
  return render(
    <MemoryRouter initialEntries={[personPath(key)]}>
      <Routes>
        <Route path={PERSON_ROUTE_PATH} element={<PersonView />} />
        <Route path="*" element={<div>no route</div>} />
      </Routes>
    </MemoryRouter>
  );
}

const IPAD_UA = 'MusicForge/94 (iPad; iOS 18.0)';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605 Safari/605';

// --- Tests -----------------------------------------------------------------

describe('PersonView route and gate', () => {
  it('renders the view at /dashboard/person/:key for the owning account and subscribes twice', () => {
    renderAt('name:Sam');
    expect(screen.getByRole('heading', { name: 'Sam' })).toBeTruthy();
    expect(screen.queryByText('no route')).toBeNull();
    // 30d telemetry, then client errors — and the 30d stream never asks
    // Firestore for more than its structured-query cap (#541).
    expect(handlers).toHaveLength(2);
    expect(limitCalls[0]).toBe(WEEK_LIMIT);
    expect(WEEK_LIMIT).toBeLessThanOrEqual(10000);
    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('renders "Not available" and opens NO subscription for another account or signed out', () => {
    currentUser = { uid: 'some-other-uid' };
    renderAt('name:Sam');
    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Sam' })).toBeNull();
    expect(handlers).toHaveLength(0);
    cleanup();

    currentUser = null;
    renderAt('name:Sam');
    expect(screen.getByText('Not available')).toBeTruthy();
    expect(handlers).toHaveLength(0);
  });

  it('never requests profile names for an unauthorized viewer', () => {
    currentUser = { uid: 'ordinary-user', getIdToken: vi.fn() };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderAt('name:Sam');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('decodes a key with spaces, a slash and a colon from the route param', () => {
    renderAt('name:AC/DC: Live Band');
    expect(screen.getByRole('heading', { name: 'AC/DC: Live Band' })).toBeTruthy();
    act(() => {
      handlers[0].next(
        snapshotOf([{ event: 'song_open', displayName: 'AC/DC: Live Band', anonId: 'ipad', songTitle: 'Sunny', receivedAt: ts(new Date()) }])
      );
    });
    expect(screen.getByText('1 events')).toBeTruthy();
  });

  it('never shows a raw uid or anonId in the heading', () => {
    renderAt('uid:KzlTHsP7Q9YPiRPv7QkgT30S03X2');
    expect(screen.getByRole('heading', { name: 'User KzlTHsP7' })).toBeTruthy();
    cleanup();
    renderAt('anon:0123456789abcdef');
    expect(screen.getByRole('heading', { name: 'Device 01234567' })).toBeTruthy();
  });
});

describe('PersonView merged rows', () => {
  it('merges iPad-app rows with web rows by resolved name and says "matched by name"', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderAt('name:Sam');
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          // iPad app: displayName + anonId, no uid.
          { event: 'app_open', displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: IPAD_UA, receivedAt: ts(new Date(now - 5 * 3_600_000)) },
          { event: 'song_open', displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: IPAD_UA, songTitle: 'Sunny', concertKey: 'Eb', receivedAt: ts(new Date(now - 5 * 3_600_000 + 60_000)) },
          // Web: uid only, named by the lookup.
          { event: 'song_open', uid: 'u-sam', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', concertKey: 'F', build: 'abc1234@2026-09-16T00:00', receivedAt: ts(new Date(now - 60_000)) },
          { event: 'pdf_load_ok', uid: 'u-sam', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', ms: '800', source: 'tap', receivedAt: ts(new Date(now - 59_000)) },
          // Someone else, never merged.
          { event: 'song_open', displayName: 'Alex', anonId: 'ipad-2', platform: 'ios', userAgent: IPAD_UA, songTitle: 'Con Alma', receivedAt: ts(new Date(now)) },
        ])
      );
    });

    // Badge appears once the web uid resolves to the name.
    expect(await screen.findByText('matched by name · 2 identities')).toBeTruthy();
    expect(screen.getByText('4 events')).toBeTruthy();

    const devices = screen.getByRole('heading', { name: 'Devices and platforms' }).closest('section')!;
    expect(within(devices).getByText('iOS app / iPad')).toBeTruthy();
    expect(within(devices).getByText('Web / Mac')).toBeTruthy();
    // #547: the iOS build comes from the MusicForge/94 user agent; the web
    // build from the beacon's own field.
    expect(within(devices).getByText('94')).toBeTruthy();
    expect(within(devices).getByText('abc1234@2026-09-16T00:00')).toBeTruthy();

    // Two sessions, five hours apart.
    const sessions = screen.getByRole('heading', { name: 'Sessions' }).closest('section')!;
    expect(within(sessions).getByText('2 · 1h gap')).toBeTruthy();

    // One song, both keys, the web load time.
    const songs = screen.getByRole('heading', { name: 'Songs opened' }).closest('section')!;
    const row = within(songs).getByText('Sunny').closest('tr')!;
    const cells = Array.from(row.querySelectorAll('td')).map((c) => c.textContent);
    expect(cells.slice(1, 5)).toEqual(['2', 'Eb, F', '1', '800ms']);
    expect(within(songs).queryByText('Con Alma')).toBeNull();
    expect(screen.getAllByTestId('person-per-day-bar')).toHaveLength(30);
  });

  it('shows no badge for a single web identity, and a uid key follows the resolved name', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderAt('uid:u-sam');
    expect(screen.getByRole('heading', { name: 'User u-sam' })).toBeTruthy();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'song_open', uid: 'u-sam', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date()) },
          { event: 'song_open', uid: 'u-sam', anonId: 'phone-1', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date()) },
        ])
      );
    });
    // Heading switches to the name once resolved; both rows are the one uid.
    expect(await screen.findByRole('heading', { name: 'Sam' })).toBeTruthy();
    expect(screen.getByText('2 events')).toBeTruthy();
    expect(screen.queryByText(/matched by name/)).toBeNull();
  });

  it('lists the Groove Sync sessions the person led and joined, from the whole window', () => {
    renderAt('name:Alex');
    const now = Date.now();
    act(() => {
      handlers[0].next(
        snapshotOf([
          { event: 'groove_lead', groupId: 'g1', displayName: 'Sam', anonId: 'ipad-sam', songTitle: 'Sunny', receivedAt: ts(new Date(now - 3_600_000)) },
          { event: 'groove_follow', groupId: 'g1', displayName: 'Alex', anonId: 'ipad-alex', receivedAt: ts(new Date(now - 3_500_000)) },
          { event: 'groove_lead', groupId: 'g1', displayName: 'Alex', anonId: 'ipad-alex', songTitle: 'Con Alma', receivedAt: ts(new Date(now - 1_800_000)) },
        ])
      );
    });
    const led = screen.getByRole('heading', { name: 'Groove Sync sessions led' }).closest('section')!;
    expect(within(led).getByText('Con Alma')).toBeTruthy();
    const joined = screen.getByRole('heading', { name: 'Groove Sync sessions joined' }).closest('section')!;
    expect(within(joined).getByText('Sunny')).toBeTruthy();
    expect(within(joined).getByRole('link', { name: 'Sam' }).getAttribute('href')).toBe('/dashboard/person/name%3ASam');
  });
});

describe('PersonView device join (#547)', () => {
  it('counts a browser\'s uid-less rows under the account it signed in with and says "matched by device · N rows"', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderAt('name:Sam');
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          // Before the browser picked up the new bundle: anonId, no uid.
          { event: 'song_open', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date(now - 3 * 3_600_000)) },
          // The same browser, signed in.
          { event: 'song_open', anonId: 'mac-1', uid: 'u-sam', userAgent: MAC_UA, songTitle: 'Con Alma', receivedAt: ts(new Date(now - 3_600_000)) },
          { event: 'song_open', anonId: 'mac-1', uid: 'u-sam', userAgent: MAC_UA, songTitle: 'Sunny', receivedAt: ts(new Date(now - 60_000)) },
        ])
      );
    });
    const badge = await screen.findByText('matched by device · 1 row');
    expect(badge.getAttribute('title')).toContain('signed in');
    // All three rows are the person's — the uid-less one is not a stranger.
    expect(screen.getByText('3 events')).toBeTruthy();
    // One account on one browser: not "matched by name".
    expect(screen.queryByText(/matched by name/)).toBeNull();
  });
});

describe('PersonView errors and PDF failures', () => {
  it('shows only this person’s client errors and PDF failures, grouped, without self-links', async () => {
    currentUser = { uid: mockUser!.uid, getIdToken: async () => 'admin-token' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ names: { 'u-sam': 'Sam' } })));
    renderAt('name:Sam');
    const now = Date.now();
    await act(async () => {
      handlers[0].next(
        snapshotOf([
          { event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'http', status: '500', ms: '1234', source: 'tap', displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: IPAD_UA, receivedAt: ts(new Date(now - 1000)) },
          { event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'http', status: '500', ms: '700', source: 'tap', uid: 'u-sam', userAgent: MAC_UA, receivedAt: ts(new Date(now - 2000)) },
          { event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'timeout', displayName: 'Alex', anonId: 'ipad-2', receivedAt: ts(new Date(now - 3000)) },
        ])
      );
      handlers[1].next(
        snapshotOf([
          { message: 'boom', uid: 'u-sam', userAgent: MAC_UA, url: 'https://www.musicforge.org/setlist/abc', receivedAt: ts(new Date(now - 1000)) },
          { message: 'boom', uid: 'u-sam', userAgent: MAC_UA, url: 'https://www.musicforge.org/setlist/abc', receivedAt: ts(new Date(now - 2000)) },
          { message: 'not mine', uid: 'u-other', receivedAt: ts(new Date(now - 3000)) },
          { message: 'claimed only', claimedUid: 'u-sam', receivedAt: ts(new Date(now - 4000)) },
        ])
      );
    });

    const errors = screen.getByRole('heading', { name: 'Errors' }).closest('section')!;
    const errorGroups = await within(errors).findAllByTestId('error-group');
    expect(errorGroups).toHaveLength(1);
    expect(within(errorGroups[0]).getByText('boom')).toBeTruthy();
    expect(within(errorGroups[0]).getByText('×2')).toBeTruthy();
    expect(within(errorGroups[0]).getByText('Web / Mac · /setlist/abc')).toBeTruthy();
    expect(within(errors).queryByText('not mine')).toBeNull();
    // A client-claimed uid is never an identity, even when it names this person.
    expect(within(errors).queryByText('claimed only')).toBeNull();
    expect(within(errors).queryAllByRole('link')).toHaveLength(0);

    const pdf = screen.getByRole('heading', { name: 'PDF failures' }).closest('section')!;
    const pdfGroups = within(pdf).getAllByTestId('pdf-failure-group');
    expect(pdfGroups).toHaveLength(1);
    expect(within(pdfGroups[0]).getByText('Blue in Green')).toBeTruthy();
    expect(within(pdfGroups[0]).getByText('×2')).toBeTruthy();
    expect(within(pdfGroups[0]).getByText('iOS app / iPad, Web / Mac')).toBeTruthy();
    expect(within(pdf).queryByText('Sunny')).toBeNull();
    expect(within(pdf).queryAllByRole('link')).toHaveLength(0);
  });
});

describe('PersonView empty and error states', () => {
  it('shows Loading, then the empty note with a way back when the person has nothing in the window', () => {
    renderAt('name:Nobody');
    expect(screen.getByText('Loading…')).toBeTruthy();
    act(() => {
      handlers[0].next(snapshotOf([{ event: 'song_open', displayName: 'Sam', anonId: 'ipad', songTitle: 'Sunny', receivedAt: ts(new Date()) }]));
      handlers[1].next(snapshotOf([]));
    });
    expect(screen.getByText(/Nothing from this person in the last 30 days/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the dashboard' }).getAttribute('href')).toBe('/dashboard');
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('says so when the 30d snapshot is at the cap, and surfaces a stream failure inline', () => {
    renderAt('name:Sam');
    act(() => {
      handlers[0].next(
        snapshotOf(
          Array.from({ length: WEEK_LIMIT }, (_, i) => ({
            event: 'song_open',
            displayName: i === 0 ? 'Sam' : 'Other',
            anonId: 'a',
            songTitle: 'Sunny',
            receivedAt: ts(new Date()),
          }))
        )
      );
    });
    expect(screen.getByText(`30d capped at ${WEEK_LIMIT.toLocaleString()} events — older activity not shown`)).toBeTruthy();

    act(() => {
      handlers[1].error(new Error('permission-denied'));
    });
    expect(screen.getByText(/Client errors stream unavailable/)).toBeTruthy();
    // The page is still standing.
    expect(screen.getByRole('heading', { name: 'Sam' })).toBeTruthy();
  });
});
