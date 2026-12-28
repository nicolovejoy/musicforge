// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SongSummary, BarstockSongSummary } from '@/types/catalog';
import type { FollowerChart } from '@/utils/grooveSyncFollowerLogic';
import { FOLLOWER_READY_WAIT_MS, type FollowerReadySignals } from '@/utils/followerReadyWaitLogic';
import { useFollowerReadyWait } from './useFollowerReadyWait';

const songA: FollowerChart = { kind: 'generate' };
const songB: FollowerChart = { kind: 'generate', entry: { title: 'B', default_key: 'c', song_id: 'id-b' } as SongSummary };
const native: FollowerChart = {
  kind: 'native', holdingKind: 'hosted:barstock', differs: false,
  entry: { title: 'N', default_key: 'c', format: 'barstock', song_id: 'id-n', chart_content: '| C |' } as BarstockSongSummary,
};
const notReady = (chart: FollowerChart): FollowerReadySignals => ({ chart, shelfReady: false, renderReady: false });
const ready = (chart: FollowerChart): FollowerReadySignals => ({ chart, shelfReady: true, renderReady: true });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useFollowerReadyWait', () => {
  it('ready: no wait and no timer', () => {
    const { result } = renderHook(() => useFollowerReadyWait(ready(songA)));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('not ready: waits, and the bound running out ends the wait', () => {
    const { result } = renderHook(() => useFollowerReadyWait(notReady(songA)));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS - 1); });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(false);
  });

  it('ready arriving mid-wait ends it at once and clears the timer', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(500); });
    rerender(ready(songA));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a chart change during the wait keeps the same clock', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(1500); });
    rerender(notReady(songB));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current).toBe(false);
  });

  it('a wait interrupted by ready resumes with the time that is left', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    rerender(ready(songA));
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    rerender(notReady(songA));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS - 1000 - 1); });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(false);
  });

  it('after the bound, a later chart does not wait again', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS); });
    rerender(notReady(songB));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a native chart never waits', () => {
    const { result } = renderHook(() => useFollowerReadyWait(notReady(native)));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmount during the wait clears the timer', () => {
    const { unmount } = renderHook(() => useFollowerReadyWait(notReady(songA)));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
