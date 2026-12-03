// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useConfirmDelete, DELETE_CONFIRM_WINDOW_MS } from './useConfirmDelete';

/**
 * #449: the two-tap delete's arm/timer state. One live timer: re-arming
 * restarts the window, disarm and unmount cancel it. Fake timers so the
 * three-second window is asserted exactly, not slept through.
 */
describe('useConfirmDelete (#449)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('arms one id and disarms when the window closes', () => {
    const { result } = renderHook(() => useConfirmDelete());
    expect(result.current.armedId).toBeNull();
    act(() => result.current.arm('a'));
    expect(result.current.armedId).toBe('a');
    act(() => vi.advanceTimersByTime(DELETE_CONFIRM_WINDOW_MS - 1));
    expect(result.current.armedId).toBe('a');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.armedId).toBeNull();
  });

  it('re-arming a different id restarts the window instead of inheriting the old timer', () => {
    const { result } = renderHook(() => useConfirmDelete());
    act(() => result.current.arm('a'));
    act(() => vi.advanceTimersByTime(2000));
    act(() => result.current.arm('b'));
    // 4000 ms since 'a' was armed — the old timer would have fired by now.
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.armedId).toBe('b');
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.armedId).toBeNull();
  });

  it('disarm clears immediately and cancels the timer', () => {
    const { result } = renderHook(() => useConfirmDelete());
    act(() => result.current.arm('a'));
    act(() => result.current.disarm());
    expect(result.current.armedId).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmount cancels the pending timer', () => {
    const { result, unmount } = renderHook(() => useConfirmDelete());
    act(() => result.current.arm('a'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the window is three seconds', () => {
    expect(DELETE_CONFIRM_WINDOW_MS).toBe(3000);
  });
});
