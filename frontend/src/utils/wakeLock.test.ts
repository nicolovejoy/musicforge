// @vitest-environment happy-dom
//
// holdScreenAwake: the lock held from a call until its release function runs
// (a library import, and the viewers through useWakeLock).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { holdScreenAwake } from './wakeLock';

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
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true, writable: true });
  return { sentinels, request };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  // @ts-expect-error — removing the test double again
  delete navigator.wakeLock;
  setVisibility('visible');
  vi.restoreAllMocks();
});

describe('holdScreenAwake', () => {
  it('acquires a screen lock and holds it until released', async () => {
    const { request, sentinels } = installWakeLock();
    const letSleep = holdScreenAwake();
    await flush();
    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinels).toHaveLength(1);
    expect(sentinels[0].released).toBe(false);

    letSleep();
    await flush();
    expect(sentinels[0].released).toBe(true);
  });

  it('re-acquires when the page comes back visible while held', async () => {
    const { request, sentinels } = installWakeLock();
    const letSleep = holdScreenAwake();
    await flush();

    // The browser drops the lock when the page is hidden.
    sentinels[0].released = true;
    setVisibility('hidden');
    await flush();
    setVisibility('visible');
    await flush();

    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinels[1].released).toBe(false);
    letSleep();
    await flush();
    expect(sentinels[1].released).toBe(true);
  });

  it('does not stack a second lock while one is live', async () => {
    const { request } = installWakeLock();
    holdScreenAwake();
    await flush();
    setVisibility('visible');
    setVisibility('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops listening once released: a later visible asks for nothing', async () => {
    const { request, sentinels } = installWakeLock();
    const letSleep = holdScreenAwake();
    await flush();
    letSleep();
    await flush();
    sentinels[0].released = true;
    setVisibility('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('releases a lock that arrives after the release call', async () => {
    const sentinel = fakeSentinel();
    let resolveRequest!: (s: unknown) => void;
    const request = vi.fn(() => new Promise((r) => { resolveRequest = r; }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true, writable: true });

    const letSleep = holdScreenAwake();
    await flush();
    letSleep();
    resolveRequest(sentinel);
    await flush();
    expect(sentinel.released).toBe(true);
  });

  it('calling the release function twice is harmless', async () => {
    const { sentinels } = installWakeLock();
    const letSleep = holdScreenAwake();
    await flush();
    letSleep();
    letSleep();
    await flush();
    expect(sentinels[0].release).toHaveBeenCalledTimes(1);
  });

  it('is a silent no-op where the API is missing', () => {
    // @ts-expect-error — simulating an older browser
    delete navigator.wakeLock;
    expect(() => holdScreenAwake()()).not.toThrow();
  });

  it('never rethrows when the request is refused', async () => {
    const request = vi.fn(async () => { throw new Error('NotAllowedError'); });
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true, writable: true });
    const letSleep = holdScreenAwake();
    await flush();
    expect(() => letSleep()).not.toThrow();
    await flush();
  });
});
