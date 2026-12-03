import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trailingDebounce } from './debounce';

describe('trailingDebounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs fn once after the delay', () => {
    const fn = vi.fn();
    const d = trailingDebounce(fn, 1000);

    d.call();
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('collapses a burst of calls into one invocation', () => {
    const fn = vi.fn();
    const d = trailingDebounce(fn, 1000);

    d.call();
    vi.advanceTimersByTime(500);
    d.call();
    vi.advanceTimersByTime(500);
    d.call();
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('fires again for a later, separate call', () => {
    const fn = vi.fn();
    const d = trailingDebounce(fn, 1000);

    d.call();
    vi.advanceTimersByTime(1000);
    d.call();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('cancel drops the pending invocation', () => {
    const fn = vi.fn();
    const d = trailingDebounce(fn, 1000);

    d.call();
    d.cancel();
    vi.advanceTimersByTime(5000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('call after cancel schedules normally', () => {
    const fn = vi.fn();
    const d = trailingDebounce(fn, 1000);

    d.call();
    d.cancel();
    d.call();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
