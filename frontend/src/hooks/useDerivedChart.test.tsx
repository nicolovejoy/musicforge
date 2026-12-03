// @vitest-environment happy-dom
//
// #267 P3 — the lazy derivedCharts read behind the chart switcher. The pure
// lookup/decode rules live in utils/derivedChart.test.ts; this pins the hook's
// job: query only for qualifying songs, and never leave a stale chart on
// screen when the song changes.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import { useDerivedChart } from './useDerivedChart';
import type { DerivedChart } from '@/utils/derivedChart';

const fetchDerivedChart = vi.fn();

vi.mock('@/services/derivedChartService', () => ({
  fetchDerivedChart: (...args: unknown[]) => fetchDerivedChart(...args),
}));

function chart(title: string): DerivedChart {
  return {
    docId: `${title}-derived`,
    title,
    chartContent: '| C | F |',
    defaultKey: 'c',
    composer: null,
    tempoBpm: null,
    timeSignature: null,
    sourceSongId: null,
    warnings: [],
  };
}

beforeEach(() => {
  fetchDerivedChart.mockReset();
  fetchDerivedChart.mockResolvedValue(null);
});

afterEach(cleanup);

describe('useDerivedChart', () => {
  it('resolves the chart for a LilyPond song', async () => {
    fetchDerivedChart.mockResolvedValue(chart('All of Me'));
    const { result } = renderHook(() => useDerivedChart('All of Me', 'song-1', 'standard'));

    await waitFor(() => expect(result.current?.title).toBe('All of Me'));
    expect(fetchDerivedChart).toHaveBeenCalledWith({ kind: 'doc', docId: 'song-1-derived' });
  });

  it('never queries for a barstock song', () => {
    renderHook(() => useDerivedChart('Mine', 'song-2', 'barstock'));
    expect(fetchDerivedChart).not.toHaveBeenCalled();
  });

  it('never queries with no song open', () => {
    renderHook(() => useDerivedChart(null, null, undefined));
    expect(fetchDerivedChart).not.toHaveBeenCalled();
  });

  it('clears the previous song chart before the next lookup settles', async () => {
    fetchDerivedChart.mockResolvedValue(chart('All of Me'));
    const { result, rerender } = renderHook(
      ({ t, id }: { t: string; id: string }) => useDerivedChart(t, id, 'standard'),
      { initialProps: { t: 'All of Me', id: 'song-1' } },
    );
    await waitFor(() => expect(result.current).not.toBeNull());

    // Next song has none — the old chart must not linger on screen.
    fetchDerivedChart.mockResolvedValue(null);
    rerender({ t: 'Autumn Leaves', id: 'song-2' });
    expect(result.current).toBeNull();

    await waitFor(() => expect(fetchDerivedChart).toHaveBeenLastCalledWith({ kind: 'doc', docId: 'song-2-derived' }));
    expect(result.current).toBeNull();
  });

  it('re-renders of the same song do not re-query', async () => {
    fetchDerivedChart.mockResolvedValue(chart('All of Me'));
    const { rerender } = renderHook(() => useDerivedChart('All of Me', 'song-1', 'standard'));
    await waitFor(() => expect(fetchDerivedChart).toHaveBeenCalledTimes(1));
    rerender();
    rerender();
    expect(fetchDerivedChart).toHaveBeenCalledTimes(1);
  });
});
