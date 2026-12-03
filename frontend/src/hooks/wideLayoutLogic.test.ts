// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { WIDE_LAYOUT_QUERY, readWideLayout, subscribeWideLayout } from './wideLayoutLogic';

function fakeMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches,
    addEventListener: vi.fn((_: string, cb: () => void) => listeners.add(cb)),
    removeEventListener: vi.fn((_: string, cb: () => void) => listeners.delete(cb)),
  };
  const fn = vi.fn(() => mql);
  return { fn, mql, listeners };
}

const originalMatchMedia = window.matchMedia;
function removeMatchMedia() {
  Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true, writable: true });
}

describe('wideLayoutLogic', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'matchMedia', { value: originalMatchMedia, configurable: true, writable: true });
  });

  it('asks for 1024 px and up, Tailwind lg', () => {
    expect(WIDE_LAYOUT_QUERY).toBe('(min-width: 1024px)');
    const { fn } = fakeMatchMedia(true);
    expect(readWideLayout(fn as never)).toBe(true);
    expect(fn).toHaveBeenCalledWith('(min-width: 1024px)');
  });
  it('is false under 1024 px', () => expect(readWideLayout(fakeMatchMedia(false).fn as never)).toBe(false));
  it('is false with no matchMedia, or one that throws', () => {
    removeMatchMedia();
    expect(readWideLayout()).toBe(false);
    expect(readWideLayout((() => { throw new Error('no'); }) as never)).toBe(false);
  });
  it('subscribes to change and unsubscribes the same listener', () => {
    const { fn, mql, listeners } = fakeMatchMedia(true);
    const onChange = vi.fn();
    const off = subscribeWideLayout(onChange, fn as never);
    expect(mql.addEventListener).toHaveBeenCalledWith('change', onChange);
    listeners.forEach((cb) => cb());
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', onChange);
    expect(listeners.size).toBe(0);
  });
  it('subscribing with no matchMedia is a harmless no-op', () => {
    removeMatchMedia();
    expect(() => subscribeWideLayout(vi.fn())()).not.toThrow();
  });
  it('finds window.matchMedia when called, so a stub set after the module loaded is used', () => {
    const { fn, mql, listeners } = fakeMatchMedia(true);
    vi.spyOn(window, 'matchMedia').mockImplementation(fn as never);
    expect(readWideLayout()).toBe(true);
    expect(fn).toHaveBeenCalledWith('(min-width: 1024px)');
    const onChange = vi.fn();
    subscribeWideLayout(onChange)();
    expect(mql.addEventListener).toHaveBeenCalledWith('change', onChange);
    expect(listeners.size).toBe(0);
  });
});
