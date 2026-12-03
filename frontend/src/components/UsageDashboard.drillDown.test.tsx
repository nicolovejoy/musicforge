// @vitest-environment happy-dom
//
// Dashboard drill-down (#399), through the whole dashboard: a click on a
// person's Details in the People table or on a Chart load times source opens
// that one detail under its row; a second click closes it; opening another
// swaps it. The selectors are tested in dashboardDrillDownLogic.test.ts.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { UsageDashboard } from './UsageDashboard';
import { BUCKET_ROW_CAP, PERSON_RECENT_ROWS } from './dashboardDrillDownLogic';
import { DRILL_DOWN_COPY } from './dashboardShared';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'KzlTHsP7Q9YPiRPv7QkgT30S03X2' } }),
}));
vi.mock('../firebase', () => ({ db: {} }));

type Handlers = { next: (snap: unknown) => void; error: (e: unknown) => void };
let handlers: Handlers[] = [];

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  doc: vi.fn((_db: unknown, _collection: string, id: string) => ({ id })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
  Timestamp: { fromDate: (d: Date) => ({ __ts: d.getTime(), toDate: () => d }) },
  onSnapshot: vi.fn((_q: unknown, next: Handlers['next'], error: Handlers['error']) => {
    handlers.push({ next, error });
    return vi.fn();
  }),
}));

const writeText = vi.fn<(text: string) => Promise<void>>();

afterEach(() => {
  cleanup();
  handlers = [];
  writeText.mockReset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const ts = (iso: string | Date) => ({ toDate: () => (iso instanceof Date ? iso : new Date(iso)) });
const snapshotOf = (docs: Record<string, unknown>[]) => ({
  docs: docs.map((data, i) => ({ id: `doc-${i}`, data: () => data })),
});

const EDGE_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.56';

/** Two people on one shared Mac browser, plus their chart loads. Handlers:
 *  0 = the 48h stream, 2 = the 30d stream (UsageDashboard.test.tsx's order). */
function openDashboardWithPeople() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-19T21:00:00Z')); // 2pm PDT
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  writeText.mockResolvedValue();
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <UsageDashboard />
    </MemoryRouter>
  );
  const week = [
    { event: 'song_open', displayName: 'Dana', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'All of Me', concertKey: 'C', instrumentId: 'Piano', receivedAt: ts('2026-10-19T17:05:00Z') },
    { event: 'song_open', displayName: 'Dana', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'All of Me', concertKey: 'Eb', instrumentId: 'Piano', receivedAt: ts('2026-10-19T18:00:00Z') },
    { event: 'song_open', displayName: 'Sam', anonId: 'shared-mac', userAgent: EDGE_MAC, platform: 'web', songTitle: 'Sunny', concertKey: 'F', instrumentId: 'Bass', receivedAt: ts('2026-10-19T19:00:00Z') },
  ];
  const loads = [
    { event: 'pdf_load_ok', displayName: 'Dana', anonId: 'shared-mac', songTitle: 'All of Me', source: 'tap', cached: 'true', ms: '700', receivedAt: ts('2026-10-19T17:05:01Z') },
    { event: 'pdf_load_ok', displayName: 'Dana', anonId: 'shared-mac', songTitle: 'Con Alma', source: 'tap', cached: 'false', ms: '8400', receivedAt: ts('2026-10-19T18:00:09Z') },
    { event: 'pdf_load_ok', displayName: 'Sam', anonId: 'shared-mac', songTitle: 'Sunny', source: 'follow', cached: 'true', ms: '1200', receivedAt: ts('2026-10-19T19:00:05Z') },
  ];
  act(() => {
    handlers[0].next(snapshotOf([...week, ...loads]));
    handlers[2].next(snapshotOf(week));
  });
  return { loads };
}

const activityPanel = () => screen.getByRole('heading', { level: 2, name: 'Activity' }).closest('section')!;
/** The people table alone: the newcomers list under it (#479) repeats the names. */
const peopleTable = () => screen.getByTestId('people-table');
const latencyPanel = () => screen.getByRole('heading', { level: 2, name: 'Chart load times' }).closest('section')!;

describe('UsageDashboard people drill-down (#399)', () => {
  function showPeople() {
    fireEvent.click(within(activityPanel()).getByRole('button', { name: /Show people/ }));
  }

  it('keeps the name a link to the person view and adds a Details button per row, closed', () => {
    openDashboardWithPeople();
    showPeople();
    const panel = activityPanel();
    expect(within(peopleTable()).getByRole('link', { name: 'Dana' }).getAttribute('href')).toBe('/dashboard/person/name%3ADana');
    const toggle = within(panel).getByRole('button', { name: 'Details for Dana' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByRole('heading', { name: /last 30 days/ })).toBeNull();
  });

  it('one click opens one detail under the row, a second click closes it', () => {
    openDashboardWithPeople();
    showPeople();
    const panel = activityPanel();
    const toggle = within(panel).getByRole('button', { name: 'Details for Dana' });

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const heading = within(panel).getByRole('heading', { name: 'Dana, last 30 days' });
    // Under the row: the heading sits in the row right after Dana's.
    const danaRow = within(peopleTable()).getByRole('link', { name: 'Dana' }).closest('tr')!;
    expect(danaRow.nextElementSibling!.contains(heading)).toBe(true);
    expect(within(panel).getAllByRole('heading', { name: /last 30 days/ })).toHaveLength(1);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByRole('heading', { name: /last 30 days/ })).toBeNull();
  });

  it('opening another person swaps the detail: never two open', () => {
    openDashboardWithPeople();
    showPeople();
    const panel = activityPanel();
    const dana = within(panel).getByRole('button', { name: 'Details for Dana' });
    const sam = within(panel).getByRole('button', { name: 'Details for Sam' });
    fireEvent.click(dana);
    fireEvent.click(sam);
    expect(dana.getAttribute('aria-expanded')).toBe('false');
    expect(sam.getAttribute('aria-expanded')).toBe('true');
    expect(within(panel).getAllByRole('heading', { name: /last 30 days/ }).map((h) => h.textContent)).toEqual([
      'Sam, last 30 days',
    ]);
  });

  it('shows songs with counts and keys, the device, load timings from the 48h stream, and recent rows in Pacific time', () => {
    openDashboardWithPeople();
    showPeople();
    const panel = activityPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Details for Dana' }));
    const detail = within(panel).getByRole('heading', { name: 'Dana, last 30 days' }).closest('section')!;
    const text = detail.textContent!;
    expect(text).toContain('All of Me · 2 opens · keys C, Eb');
    expect(text).toContain('Piano · 2');
    // The shared browser lists only Dana's two rows.
    expect(text).toContain('shared-m · Web / Mac · Edge · 2 rows');
    // Dana: 700 and 8400 ms. Nearest rank: p50 700ms, p95 8.4s. Sam's load is not hers.
    expect(text).toContain(`2 opens · ${DRILL_DOWN_COPY.p50('700ms')} · ${DRILL_DOWN_COPY.p95('8.4s')}`);
    // 2026-10-19T18:00:00Z is 11:00 PDT; newest row first.
    const rows = within(detail).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toContain('2026-10-19 11:00:00 PDT · song_open · All of Me · Eb');
    expect(rows.indexOf('2026-10-19 11:00:00 PDT · song_open · All of Me · Eb')).toBeLessThan(
      rows.indexOf('2026-10-19 10:05:00 PDT · song_open · All of Me · C')
    );
    expect(PERSON_RECENT_ROWS).toBe(20);
  });

  it('copies the open detail as text', async () => {
    openDashboardWithPeople();
    showPeople();
    const panel = activityPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Details for Dana' }));
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy as text' }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const lines = writeText.mock.calls[0][0].split('\n');
    expect(lines[0]).toBe('Dana');
    expect(lines).toContain('Song\tAll of Me\t2 opens\tkeys C, Eb');
    expect(lines).toContain('Row\t2026-10-19 11:00:00 PDT\tsong_open\tAll of Me\tEb');
    expect(within(panel).getByRole('status').textContent).toBe('Copied');
  });

  it('says so when the browser refuses the clipboard', async () => {
    openDashboardWithPeople();
    writeText.mockRejectedValue(new Error('NotAllowedError'));
    showPeople();
    const panel = activityPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Details for Dana' }));
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Copy as text' }));
    });
    expect(within(panel).getByRole('alert').textContent).toBe('The browser refused the clipboard');
  });
});

describe('UsageDashboard Chart load times drill-down (#399)', () => {
  it('one click opens the rows behind a source, newest first; a second click closes it', () => {
    openDashboardWithPeople();
    const panel = latencyPanel();
    const tap = within(panel).getByRole('button', { name: 'Show tap opens' });
    expect(tap.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByRole('heading', { name: 'tap opens' })).toBeNull();

    fireEvent.click(tap);
    expect(tap.getAttribute('aria-expanded')).toBe('true');
    const detail = within(panel).getByRole('heading', { name: 'tap opens' }).closest('section')!;
    const rows = within(detail).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual([
      // 18:00:09Z is 11:00:09 PDT: Con Alma (compiled, 8.4s) before All of Me.
      '2026-10-19 11:00:09 PDT · Con Alma · tap · compiled · 8.4s',
      '2026-10-19 10:05:01 PDT · All of Me · tap · cached · 700ms',
    ]);
    // The table is still the one table; the detail is a list under the row.
    expect(within(panel).getAllByRole('table')).toHaveLength(1);

    fireEvent.click(tap);
    expect(tap.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByRole('heading', { name: 'tap opens' })).toBeNull();
  });

  it('opening another source swaps the detail: never two open', () => {
    openDashboardWithPeople();
    const panel = latencyPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Show tap opens' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Show follow opens' }));
    expect(within(panel).getByRole('button', { name: 'Show tap opens' }).getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).getByRole('button', { name: 'Show follow opens' }).getAttribute('aria-expanded')).toBe('true');
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['follow opens']);
  });

  it('a person detail and a bucket detail are independent tables: both can be open', () => {
    openDashboardWithPeople();
    fireEvent.click(within(activityPanel()).getByRole('button', { name: /Show people/ }));
    fireEvent.click(within(activityPanel()).getByRole('button', { name: 'Details for Dana' }));
    fireEvent.click(within(latencyPanel()).getByRole('button', { name: 'Show tap opens' }));
    expect(screen.getByRole('heading', { name: 'Dana, last 30 days' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'tap opens' })).toBeTruthy();
  });

  it('caps the list and says how many more; the copy has every row', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-19T21:00:00Z'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    writeText.mockResolvedValue();
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UsageDashboard />
      </MemoryRouter>
    );
    const many = Array.from({ length: BUCKET_ROW_CAP + 3 }, (_, i) => ({
      event: 'pdf_load_ok',
      songTitle: `S${i}`,
      source: 'prefetch',
      cached: 'true',
      ms: '900',
      receivedAt: ts(new Date(Date.UTC(2026, 9, 19, 12, i))),
    }));
    act(() => {
      handlers[0].next(snapshotOf(many));
    });
    const panel = latencyPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Show prefetch opens' }));
    const detail = within(panel).getByRole('heading', { name: 'prefetch opens' }).closest('section')!;
    expect(within(detail).getAllByRole('listitem')).toHaveLength(BUCKET_ROW_CAP);
    expect(within(detail).getByText('3 more')).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(detail).getByRole('button', { name: 'Copy as text' }));
    });
    const lines = writeText.mock.calls[0][0].split('\n');
    expect(lines[0]).toBe('Chart load times\tprefetch\t53 opens\tp50 900ms\tp95 900ms');
    expect(lines).toHaveLength(1 + BUCKET_ROW_CAP + 3);
  });
});
