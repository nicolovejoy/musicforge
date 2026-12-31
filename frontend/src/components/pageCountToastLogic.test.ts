// #883: the "Page 1 of N" toast that tells a reader a chart they just opened
// has more than one page. Decision and phase logic only; the timers live in
// usePageCountToast.
import { describe, it, expect } from 'vitest';
import {
  decidePageCountToast,
  pageCountToastPhase,
  INITIAL_PAGE_COUNT_MEMO,
  type PageCountMemo,
} from './pageCountToastLogic';

/** Opens charts in order from a fresh session; returns each open's verdict. */
function openInOrder(opens: Array<{ chartKey: string; numPages: number; visiblePages?: number }>): boolean[] {
  let memo: PageCountMemo = INITIAL_PAGE_COUNT_MEMO;
  return opens.map(({ chartKey, numPages, visiblePages = 1 }) => {
    const result = decidePageCountToast(memo, { chartKey, numPages, visiblePages });
    memo = result.memo;
    return result.show;
  });
}

describe('decidePageCountToast (#883)', () => {
  it('shows when a two-page chart follows a one-page chart', () => {
    expect(openInOrder([
      { chartKey: 'Blue Bossa', numPages: 1 },
      { chartKey: 'All of Me', numPages: 2 },
    ])).toEqual([false, true]);
  });

  it('shows on the first chart of the session when it has two pages (no previous chart counts as one page)', () => {
    expect(openInOrder([{ chartKey: 'All of Me', numPages: 2 }])).toEqual([true]);
  });

  it('never shows for a one-page chart', () => {
    expect(openInOrder([
      { chartKey: 'Blue Bossa', numPages: 1 },
      { chartKey: 'Monday', numPages: 3 },
      { chartKey: 'Solar', numPages: 1 },
    ])).toEqual([false, true, false]);
  });

  // #1021: every open with pages off screen shows it, whatever the chart before had.
  it('shows again when the next chart has the same page count', () => {
    expect(openInOrder([
      { chartKey: 'All of Me', numPages: 2 },
      { chartKey: 'Autumn Leaves', numPages: 2 },
      { chartKey: 'Monday', numPages: 3 },
      { chartKey: 'Joy Spring', numPages: 3 },
    ])).toEqual([true, true, true, true]);
  });

  it('does not show when every page is already on screen (2 pages, 2 visible); the next chart is judged alone', () => {
    expect(openInOrder([
      { chartKey: 'All of Me', numPages: 2, visiblePages: 2 },
      { chartKey: 'Autumn Leaves', numPages: 2, visiblePages: 1 },
    ])).toEqual([false, true]);
  });

  it('shows when the chart has more pages than are visible (3 pages, 2 visible)', () => {
    expect(openInOrder([{ chartKey: 'Monday', numPages: 3, visiblePages: 2 }])).toEqual([true]);
  });

  it('shows in landscape when one page is visible (BarStock, or the PDF viewer docked): 2 pages, 1 visible', () => {
    expect(openInOrder([{ chartKey: 'All of Me', numPages: 2, visiblePages: 1 }])).toEqual([true]);
  });

  it('decides once per chart: a re-layout of the same chart does not show it again', () => {
    let { memo, show } = decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: 'Monday', numPages: 1, visiblePages: 1 });
    expect(show).toBe(false);
    ({ memo, show } = decidePageCountToast(memo, { chartKey: 'Monday', numPages: 2, visiblePages: 1 }));
    expect(show).toBe(false);
    // The next chart is a new open.
    ({ show } = decidePageCountToast(memo, { chartKey: 'Solar', numPages: 2, visiblePages: 1 }));
    expect(show).toBe(true);
  });

  it('waits while the page count is unknown (0) or no chart is open', () => {
    const unknown = decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: 'All of Me', numPages: 0, visiblePages: 1 });
    expect(unknown.show).toBe(false);
    expect(unknown.memo).toBe(INITIAL_PAGE_COUNT_MEMO);
    const closed = decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: null, numPages: 2, visiblePages: 1 });
    expect(closed.show).toBe(false);
    expect(closed.memo).toBe(INITIAL_PAGE_COUNT_MEMO);
    // Once the count lands, the open is decided as usual.
    expect(decidePageCountToast(unknown.memo, { chartKey: 'All of Me', numPages: 2, visiblePages: 1 }).show).toBe(true);
  });

  it('does not show when the chart opens off its first page, and marks it decided', () => {
    const off = decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: 'Monday', numPages: 3, visiblePages: 1, onFirstPage: false });
    expect(off.show).toBe(false);
    expect(off.memo).toEqual({ decidedKey: 'Monday' });
    // The same chart on its first page afterwards is already decided.
    expect(decidePageCountToast(off.memo, { chartKey: 'Monday', numPages: 3, visiblePages: 1, onFirstPage: true }).show).toBe(false);
  });

  it('treats an omitted onFirstPage as on the first page', () => {
    expect(decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: 'Monday', numPages: 3, visiblePages: 1 }).show).toBe(true);
    expect(decidePageCountToast(INITIAL_PAGE_COUNT_MEMO, { chartKey: 'Monday', numPages: 3, visiblePages: 1, onFirstPage: true }).show).toBe(true);
  });
});

describe('pageCountToastPhase (#883)', () => {
  it('runs shown, then fading after the hold, then hidden after the fade', () => {
    let phase = pageCountToastPhase('hidden', 'show');
    expect(phase).toBe('shown');
    phase = pageCountToastPhase(phase, 'hold-elapsed');
    expect(phase).toBe('fading');
    phase = pageCountToastPhase(phase, 'fade-elapsed');
    expect(phase).toBe('hidden');
  });

  it('a tap or page change dismisses it at once, from either visible phase', () => {
    expect(pageCountToastPhase('shown', 'dismiss')).toBe('hidden');
    expect(pageCountToastPhase('fading', 'dismiss')).toBe('hidden');
  });

  it('ignores a stale timer from an earlier phase', () => {
    expect(pageCountToastPhase('hidden', 'hold-elapsed')).toBe('hidden');
    expect(pageCountToastPhase('hidden', 'fade-elapsed')).toBe('hidden');
    expect(pageCountToastPhase('shown', 'fade-elapsed')).toBe('shown');
  });

  it('a fresh show restarts from shown, even mid-fade', () => {
    expect(pageCountToastPhase('fading', 'show')).toBe('shown');
  });
});
