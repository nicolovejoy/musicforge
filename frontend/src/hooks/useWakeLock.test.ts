// @vitest-environment happy-dom
//
// The behaviour worth pinning is the pair of failure modes the previous
// inline copies had: a lock that is never re-acquired after the browser
// takes it away (screen sleeps mid-song), and locks that pile up on repeated
// visibility changes so the screen stays lit after the viewer closes.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useWakeLock } from './useWakeLock';

/** A WakeLockSentinel stand-in that tracks its own released flag. */
function fakeSentinel() {
  const s = {
    released: false,
    release: vi.fn(async () => {
      s.released = true;
    }),
  };
  return s;
}

type Fake = ReturnType<typeof fakeSentinel>;

function installWakeLock() {
  const sentinels: Fake[] = [];
  const request = vi.fn(async () => {
    const s = fakeSentinel();
    sentinels.push(s);
    return s as unknown as WakeLockSentinel;
  });
  Object.defineProperty(navigator, 'wakeLock', {
    value: { request },
    configurable: true,
    writable: true,
  });
  return { sentinels, request };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    configurable: true,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Let the hook's queued promise chain settle. */
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  // @ts-expect-error — removing the test double again
  delete navigator.wakeLock;
  setVisibility('visible');
  vi.restoreAllMocks();
});

describe('useWakeLock', () => {
  it('acquires a screen wake lock on mount', async () => {
    const { request, sentinels } = installWakeLock();
    renderHook(() => useWakeLock());
    await flush();

    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinels).toHaveLength(1);
    expect(sentinels[0].released).toBe(false);
  });

  it('releases the lock on unmount', async () => {
    const { sentinels } = installWakeLock();
    const { unmount } = renderHook(() => useWakeLock());
    await flush();

    unmount();
    await flush();

    expect(sentinels[0].released).toBe(true);
  });

  it('re-acquires after the browser drops the lock on hide — the screen-sleeps bug', async () => {
    const { request, sentinels } = installWakeLock();
    renderHook(() => useWakeLock());
    await flush();

    // What Android Chrome does when the app is backgrounded: the sentinel is
    // released out from under us, with no chance to object.
    sentinels[0].released = true;
    setVisibility('hidden');
    await flush();
    setVisibility('visible');
    await flush();

    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinels[1].released).toBe(false);
  });

  it('does not stack a second lock while one is still held', async () => {
    // The old inline version re-requested on EVERY visibilitychange, so the
    // extra sentinels were orphaned and the screen stayed lit after the
    // viewer closed.
    const { request } = installWakeLock();
    renderHook(() => useWakeLock());
    await flush();

    setVisibility('visible');
    setVisibility('visible');
    await flush();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('releases a lock that arrives after unmount rather than stranding it', async () => {
    // The narrow race: request() is already in flight when the viewer closes.
    // A sentinel handed back after that has no owner left to release it, so
    // the screen would stay lit until the tab was closed.
    const sentinel = fakeSentinel();
    let resolveRequest!: (s: unknown) => void;
    const request = vi.fn(() => new Promise((r) => { resolveRequest = r; }));
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request },
      configurable: true,
      writable: true,
    });

    const { unmount } = renderHook(() => useWakeLock());
    await flush(); // let acquire() start and park on the pending request
    expect(request).toHaveBeenCalledTimes(1);

    unmount();
    resolveRequest(sentinel); // the lock arrives too late
    await flush();

    expect(sentinel.released).toBe(true);
  });

  it('is a silent no-op where the API is missing', async () => {
    // @ts-expect-error — simulating an older browser
    delete navigator.wakeLock;
    expect(() => {
      const { unmount } = renderHook(() => useWakeLock());
      unmount();
    }).not.toThrow();
  });

  it('never rethrows when the request is rejected', async () => {
    const request = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request },
      configurable: true,
      writable: true,
    });

    const { unmount } = renderHook(() => useWakeLock());
    await flush();
    expect(() => unmount()).not.toThrow();
    await flush();
  });
});
