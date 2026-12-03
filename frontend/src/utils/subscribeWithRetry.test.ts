import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onSnapshotRetryDelayMs, subscribeWithRetry } from './subscribeWithRetry';

describe('onSnapshotRetryDelayMs', () => {
  it('doubles from a 1s base', () => {
    expect(onSnapshotRetryDelayMs(1)).toBe(1000);
    expect(onSnapshotRetryDelayMs(2)).toBe(2000);
    expect(onSnapshotRetryDelayMs(3)).toBe(4000);
    expect(onSnapshotRetryDelayMs(4)).toBe(8000);
    expect(onSnapshotRetryDelayMs(5)).toBe(16000);
  });

  it('caps at 30s so a persistent failure never waits a full minute+', () => {
    expect(onSnapshotRetryDelayMs(6)).toBe(30000);
    expect(onSnapshotRetryDelayMs(20)).toBe(30000);
  });

  it('treats attempt 0 or negative as the first delay, never throws/negative', () => {
    expect(onSnapshotRetryDelayMs(0)).toBe(1000);
    expect(onSnapshotRetryDelayMs(-3)).toBe(1000);
  });
});

describe('subscribeWithRetry', () => {
  type Handlers = {
    onNext: ((data: string) => void) | null;
    onError: ((err: unknown) => void) | null;
  };

  let calls: Handlers[];
  let unsubscribeSpies: ReturnType<typeof vi.fn>[];

  function fakeSubscribe(onNext: (d: string) => void, onError: (e: unknown) => void) {
    calls.push({ onNext, onError });
    const spy = vi.fn();
    unsubscribeSpies.push(spy);
    return spy;
  }

  beforeEach(() => {
    calls = [];
    unsubscribeSpies = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls subscribe once immediately and forwards data', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    subscribeWithRetry(fakeSubscribe, { onData, onError });

    expect(calls).toHaveLength(1);
    calls[0].onNext?.('hello');
    expect(onData).toHaveBeenCalledWith('hello');
    expect(onError).not.toHaveBeenCalled();
  });

  it('forwards every error to the caller', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    subscribeWithRetry(fakeSubscribe, { onData, onError });

    calls[0].onError?.(new Error('permission-denied'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('resubscribes after the backoff delay following an error — the dead-listener recovery', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    subscribeWithRetry(fakeSubscribe, { onData, onError });

    calls[0].onError?.(new Error('boom'));
    expect(calls).toHaveLength(1); // not yet — still waiting out the backoff

    vi.advanceTimersByTime(999);
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(calls).toHaveLength(2); // 1000ms first-attempt delay elapsed

    // The new listener succeeding proves data flows again after the retry —
    // this is the "note never shows again" failure this whole module exists
    // to close.
    calls[1].onNext?.('recovered');
    expect(onData).toHaveBeenCalledWith('recovered');
  });

  it('backs off exponentially across consecutive failures, not linearly', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    subscribeWithRetry(fakeSubscribe, { onData, onError });

    calls[0].onError?.(new Error('1'));
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);

    calls[1].onError?.(new Error('2'));
    vi.advanceTimersByTime(1999);
    expect(calls).toHaveLength(2); // 2s delay for the 2nd consecutive failure — not yet
    vi.advanceTimersByTime(1);
    expect(calls).toHaveLength(3);
  });

  it('a success resets the backoff counter back to the 1s delay', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    subscribeWithRetry(fakeSubscribe, { onData, onError });

    calls[0].onError?.(new Error('1'));
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);

    calls[1].onNext?.('ok'); // recovered — attempt counter should reset

    calls[1].onError?.(new Error('again'));
    vi.advanceTimersByTime(999);
    expect(calls).toHaveLength(2); // MUTATION GUARD: without the reset this would
    // already be at the 2s tier and still not have fired either way at 999ms,
    // so assert the boundary precisely at 1000ms below.
    vi.advanceTimersByTime(1);
    expect(calls).toHaveLength(3); // fired at exactly 1s again, not 2s
  });

  it('unsubscribing while healthy tears down the live listener and stops future retries', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsubscribe = subscribeWithRetry(fakeSubscribe, { onData, onError });

    unsubscribe();
    expect(unsubscribeSpies[0]).toHaveBeenCalledTimes(1);

    // A stray call from the now-torn-down listener must not resurrect it.
    calls[0].onError?.(new Error('late'));
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(1);
  });

  it('unsubscribing DURING a backoff wait cancels the pending retry — no leaked timer, no surprise resubscribe', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsubscribe = subscribeWithRetry(fakeSubscribe, { onData, onError });

    calls[0].onError?.(new Error('boom'));
    expect(calls).toHaveLength(1);

    unsubscribe();
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(1); // MUTATION GUARD: drop the cancelled check in
    // the scheduled retry and this fires a 2nd subscribe after unmount.
  });

  it('never calls onData/onError after unsubscribe, even for an in-flight callback', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsubscribe = subscribeWithRetry(fakeSubscribe, { onData, onError });

    const staleOnNext = calls[0].onNext;
    unsubscribe();
    staleOnNext?.('late data');

    expect(onData).not.toHaveBeenCalled();
  });
});
