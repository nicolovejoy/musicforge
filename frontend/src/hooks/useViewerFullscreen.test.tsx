// @vitest-environment happy-dom
//
// Element fullscreen for the chart viewers (the PDF viewer and the BarStock
// viewer). The test DOM has no fullscreen, so the document's side and the
// element's are stubbed per test, the way a browser behaves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useViewerFullscreen } from './useViewerFullscreen';

let element: Element | null = null;
let exitFullscreen = vi.fn(async () => {});
let own: { element?: PropertyDescriptor; exit?: PropertyDescriptor } = {};

function restore(key: 'fullscreenElement' | 'exitFullscreen', desc: PropertyDescriptor | undefined) {
  if (desc) Object.defineProperty(document, key, desc);
  else Reflect.deleteProperty(document, key);
}

beforeEach(() => {
  element = null;
  own = {
    element: Object.getOwnPropertyDescriptor(document, 'fullscreenElement'),
    exit: Object.getOwnPropertyDescriptor(document, 'exitFullscreen'),
  };
  exitFullscreen = vi.fn(async () => {
    element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
});

afterEach(() => {
  restore('fullscreenElement', own.element);
  restore('exitFullscreen', own.exit);
  vi.restoreAllMocks();
});

/** An element whose requestFullscreen makes it the fullscreen element, as a browser does. */
function target() {
  const el = document.createElement('div');
  const request = vi.fn(async () => {
    element = el;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(el, 'requestFullscreen', { configurable: true, value: request });
  return { el, request };
}

describe('useViewerFullscreen', () => {
  it('starts out of fullscreen', () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    expect(result.current.isFullscreen).toBe(false);
  });

  it('toggle puts the element in fullscreen, and isFullscreen follows fullscreenchange', async () => {
    const { el, request } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(el);
    expect(result.current.isFullscreen).toBe(true);
  });

  it('toggle in fullscreen leaves it', async () => {
    const { el, request } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    await act(async () => { await result.current.toggle(); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(result.current.isFullscreen).toBe(false);
  });

  it('follows a fullscreen the browser leaves on its own (its own Escape)', async () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    act(() => {
      element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(result.current.isFullscreen).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('exit leaves fullscreen only when something is in it', async () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.exit(); });
    expect(exitFullscreen).not.toHaveBeenCalled();
    await act(async () => { await result.current.toggle(); });
    await act(async () => { await result.current.exit(); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(result.current.isFullscreen).toBe(false);
  });

  it('a refused request is logged, not thrown', async () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(async () => { throw new TypeError('not allowed'); }),
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    expect(error).toHaveBeenCalledWith('Fullscreen error:', expect.any(TypeError));
    expect(result.current.isFullscreen).toBe(false);
  });

  it('stops listening on unmount', () => {
    const remove = vi.spyOn(document, 'removeEventListener');
    const { el } = target();
    const { unmount } = renderHook(() => useViewerFullscreen({ current: el }));
    unmount();
    expect(remove).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));
  });
});
