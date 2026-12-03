// @vitest-environment happy-dom
//
// #536 — consecutive duplicate rows draw as one row with a "×N" badge, and a
// tap opens the run's most recent entry. The grouping rules are pinned in
// hooks/historyCollapseLogic.test.ts; this file pins the wiring.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { HistoryEntry } from '@/types/history';
import type { SongSummary } from '@/types/catalog';

vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));

import { HistoryView } from './HistoryView';

function entry(id: string, songTitle: string, timestamp: number): HistoryEntry {
  return {
    id,
    songTitle,
    concertKey: 'c',
    instrumentId: 'concert',
    octaveOffset: 0,
    timestamp,
    chartRendition: { title: songTitle, concertKey: 'c', octaveOffset: 0 },
  };
}

const catalog = [
  { title: 'All of Me', default_key: 'c' },
  { title: 'Every Morning', default_key: 'c' },
] as SongSummary[];

const now = Date.now();
// Most recent first: All of Me, Every Morning, All of Me, All of Me.
const history = [
  entry('a3', 'All of Me', now - 60_000),
  entry('em', 'Every Morning', now - 2 * 60_000),
  entry('a2', 'All of Me', now - 3 * 60_000),
  entry('a1', 'All of Me', now - 10 * 60_000),
];

function rows(): HTMLElement[] {
  return screen.getAllByRole('button').filter((b) => b.textContent !== 'Clear');
}

describe('HistoryView collapse (#536)', () => {
  afterEach(cleanup);

  it('draws All of Me, Every Morning, All of Me ×2', () => {
    render(<HistoryView history={history} catalog={catalog} onSelectEntry={vi.fn()} onClearHistory={vi.fn()} />);
    const drawn = rows();
    expect(drawn).toHaveLength(3);
    expect(drawn[0].textContent).toContain('All of Me');
    expect(drawn[0].textContent).not.toContain('×');
    expect(drawn[1].textContent).toContain('Every Morning');
    expect(drawn[2].textContent).toContain('All of Me');
    expect(drawn[2].textContent).toContain('×2');
    // The collapsed row shows its most recent time (3m), not the oldest (10m).
    expect(drawn[2].textContent).toContain('3m ago');
    expect(drawn[2].textContent).not.toContain('10m ago');
  });

  it('a tap on a collapsed row opens its most recent entry', () => {
    const onSelectEntry = vi.fn();
    render(<HistoryView history={history} catalog={catalog} onSelectEntry={onSelectEntry} onClearHistory={vi.fn()} />);
    fireEvent.click(rows()[2]);
    expect(onSelectEntry).toHaveBeenCalledWith(history[2]);
  });

  it('the footer counts the rows drawn', () => {
    render(<HistoryView history={history} catalog={catalog} onSelectEntry={vi.fn()} onClearHistory={vi.fn()} />);
    expect(screen.getByText(/^3 items/)).toBeTruthy();
  });
});
