// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({
  user: { uid: 'u1' } as { uid: string } | null,
  // One entry per live onSnapshot listener, newest last.
  listeners: [] as Array<{ path: string; options: unknown; next: (snap: unknown) => void; error: (err: unknown) => void; unsubscribe: () => void }>,
  // The e2e seam, as the provider sees it (Task 3.5). Off by default, as in
  // every real build.
  isE2e: false,
  forced: false,
  libraryOff: false,
}));

vi.mock('@/e2e/seam', () => ({
  get IS_E2E() { return h.isE2e; },
  e2eForcedRenderSwitch: () => h.forced,
  e2eForcedDeviceLibraryOff: () => h.libraryOff,
}));
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  onSnapshot: vi.fn((ref: { path: string }, options: unknown, next: (snap: unknown) => void, error: (err: unknown) => void) => {
    const unsubscribe = vi.fn();
    h.listeners.push({ path: ref.path, options, next, error, unsubscribe });
    return unsubscribe;
  }),
}));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));

import { RenderSwitchProvider } from './RenderSwitchProvider';
import { useDeviceLibrarySwitch, useHeldCopyRefreshSwitch, useRenderSwitch, useRenderSwitchKnown, useSwitchesConfirmed } from './RenderSwitchContext';
import { GLOBAL_SWITCH_WAIT_MS, OWN_SWITCH_DEFAULT } from './globalSwitchLogic';

const wrapper = ({ children }: { children: ReactNode }) => <RenderSwitchProvider>{children}</RenderSwitchProvider>;
// The server's answer, and the same doc as the device's cache has it.
const snap = (data: Record<string, unknown> | undefined) => ({ exists: () => data !== undefined, data: () => data, metadata: { fromCache: false } });
const cached = (data: Record<string, unknown> | undefined) => ({ ...snap(data), metadata: { fromCache: true } });
// The newest listener on a path: a resubscribe after an error leaves the dead one behind.
const listener = (path: string) => [...h.listeners].reverse().find((l) => l.path === path)!;
const own = () => listener('renderFlags/u1');
const global = () => listener('catalogMeta/switches');

const mount = () =>
  renderHook(
    () => ({ render: useRenderSwitch(), library: useDeviceLibrarySwitch(), known: useRenderSwitchKnown() }),
    { wrapper },
  );
// Both snapshots in, the account's own flag on, the global doc absent.
const mountOn = () => {
  const mounted = mount();
  act(() => own().next(snap({ renderOnDevice: true })));
  act(() => global().next(snap(undefined)));
  return mounted;
};

beforeEach(() => {
  h.user = { uid: 'u1' };
  h.listeners.length = 0;
  h.isE2e = false;
  h.forced = false;
  h.libraryOff = false;
  // The provider logs a line when the global doc turns something off; keep the output pristine.
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the held copy refresh switch', () => {
  const mountHeld = () => renderHook(() => ({ held: useHeldCopyRefreshSwitch(), render: useRenderSwitch(), library: useDeviceLibrarySwitch() }), { wrapper });

  it('is off outside a provider', () => {
    expect(renderHook(() => useHeldCopyRefreshSwitch()).result.current).toBe(false);
  });
  it('is off before the doc arrives, and on once the server says there is no doc', () => {
    const { result } = mountHeld();
    expect(result.current.held).toBe(false);
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current.held).toBe(false);
    act(() => global().next(snap(undefined)));
    expect(result.current).toEqual({ held: true, render: true, library: true });
  });
  it('is off only on heldCopyRefresh: false from the server, and leaves the other two switches alone', () => {
    const { result } = mountHeld();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ heldCopyRefresh: false })));
    expect(result.current).toEqual({ held: false, render: true, library: true });
    for (const notOff of ['false', 0, null, true]) {
      act(() => global().next(snap({ heldCopyRefresh: notOff })));
      expect(result.current.held).toBe(true);
    }
  });
  it('a failed read of the global doc leaves it off, while the other two read on', () => {
    const { result } = mountHeld();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().error(new Error('unavailable')));
    expect(result.current).toEqual({ held: false, render: true, library: true });
  });
  it('a silent read leaves it off after the give-up, and a late server value turns it on', () => {
    vi.useFakeTimers();
    const { result } = mountHeld();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current).toEqual({ held: false, render: true, library: true });
    act(() => global().next(snap({})));
    expect(result.current.held).toBe(true);
  });
  it('a value from the device cache alone is off, whatever it says', () => {
    const { result } = mountHeld();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(cached({ heldCopyRefresh: true })));
    expect(result.current).toEqual({ held: false, render: true, library: true });
    act(() => global().next(cached(undefined)));
    expect(result.current.held).toBe(false);
    // The server repeats the cached value: now it is the server's.
    act(() => global().next(snap({ heldCopyRefresh: true })));
    expect(result.current.held).toBe(true);
  });
  it('a cached on that the server turns off never reads on', () => {
    const helds: boolean[] = [];
    const { result } = renderHook(() => { const held = useHeldCopyRefreshSwitch(); helds.push(held); return held; }, { wrapper });
    act(() => global().next(cached({})));
    act(() => global().next(snap({ heldCopyRefresh: false })));
    expect(result.current).toBe(false);
    expect(helds).not.toContain(true);
  });
  it('stays on through a dropped connection once the server has answered', () => {
    vi.useFakeTimers();
    const { result } = mountHeld();
    act(() => global().next(snap({})));
    act(() => global().error(new Error('unavailable')));
    expect(result.current.held).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => global().next(cached(undefined)));
    act(() => global().next(cached({})));
    expect(result.current.held).toBe(true);
  });
  it("the next person does not inherit the last person's server answer", () => {
    const { result, rerender } = mountHeld();
    act(() => global().next(snap({})));
    expect(result.current.held).toBe(true);
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current.held).toBe(false);
    act(() => global().next(cached({})));
    expect(result.current.held).toBe(false);
    act(() => global().next(snap({})));
    expect(result.current.held).toBe(true);
  });
  it('is off signed out', () => {
    h.user = null;
    expect(mountHeld().result.current.held).toBe(false);
  });
  it('is off in e2e, where nothing reads Firestore', () => {
    h.isE2e = true;
    h.forced = true;
    const { result } = mountHeld();
    expect(result.current.held).toBe(false);
    expect(h.listeners).toHaveLength(0);
  });
});

describe('forced-on e2e seam turns the switch on only in e2e mode', () => {
  it('e2e with the flag: on, and no Firestore listener', () => {
    h.isE2e = true;
    h.forced = true;
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(result.current).toBe(true);
    expect(h.listeners).toHaveLength(0);
  });

  it('e2e without the flag: off, as today', () => {
    h.isE2e = true;
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(result.current).toBe(false);
    expect(h.listeners).toHaveLength(0);
  });

  it('e2e with the flag but signed out: off', () => {
    h.isE2e = true;
    h.forced = true;
    h.user = null;
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(result.current).toBe(false);
  });

  it('outside e2e the forced flag is ignored: the doc decides', () => {
    h.forced = true;
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(result.current).toBe(false);
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    // A missing doc is on, with the seam's flag or without it ...
    expect(result.current).toBe(true);
    // ... and a doc that says off is off, whatever the seam's flag says.
    act(() => own().next(snap({ renderOnDevice: false })));
    expect(result.current).toBe(false);
  });

  it("the seam reads localStorage['e2e-force-render-switch'] === 'on' only under vite --mode e2e", async () => {
    const load = async () => {
      vi.resetModules();
      return vi.importActual<typeof import('@/e2e/seam')>('@/e2e/seam');
    };
    localStorage.setItem('e2e-force-render-switch', 'on');
    // Not e2e (the test build's MODE; every real build is the same): never on.
    expect((await load()).e2eForcedRenderSwitch()).toBe(false);

    vi.stubEnv('MODE', 'e2e');
    expect((await load()).e2eForcedRenderSwitch()).toBe(true);
    localStorage.setItem('e2e-force-render-switch', 'true');
    expect((await load()).e2eForcedRenderSwitch()).toBe(false);
    localStorage.removeItem('e2e-force-render-switch');
    expect((await load()).e2eForcedRenderSwitch()).toBe(false);
  });

  it("the seam reads localStorage['e2e-force-device-library'] === 'off' only under vite --mode e2e", async () => {
    const load = async () => {
      vi.resetModules();
      return vi.importActual<typeof import('@/e2e/seam')>('@/e2e/seam');
    };
    localStorage.setItem('e2e-force-device-library', 'off');
    // Not e2e: never forced off.
    expect((await load()).e2eForcedDeviceLibraryOff()).toBe(false);

    vi.stubEnv('MODE', 'e2e');
    expect((await load()).e2eForcedDeviceLibraryOff()).toBe(true);
    localStorage.setItem('e2e-force-device-library', 'false');
    expect((await load()).e2eForcedDeviceLibraryOff()).toBe(false);
    localStorage.removeItem('e2e-force-device-library');
    expect((await load()).e2eForcedDeviceLibraryOff()).toBe(false);
  });
});

describe('useRenderSwitch', () => {
  it('useRenderSwitch is false before the snapshots arrive', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(h.listeners).toHaveLength(2);
    expect(result.current).toBe(false);
  });

  it('subscribes to renderFlags/<uid>', () => {
    renderHook(() => useRenderSwitch(), { wrapper });
    expect(own().path).toBe('renderFlags/u1');
  });

  it('is true when the doc says renderOnDevice: true', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true, setBy: 'admin' })));
    act(() => global().next(snap(undefined)));
    expect(result.current).toBe(true);
  });

  it('is true when the doc is missing: an account nobody has touched is on', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current).toBe(true);
  });

  it('is off only for renderOnDevice === false', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => global().next(snap(undefined)));
    for (const value of [true, 'true', 'false', 0, 1, null, {}]) {
      act(() => own().next(snap({ renderOnDevice: value })));
      expect(result.current).toBe(true);
      // Off between any two, so each value above is what turned it on.
      act(() => own().next(snap({ renderOnDevice: false, setBy: 'admin' })));
      expect(result.current).toBe(false);
    }
  });

  it('a missing doc still obeys the global renderOnDevice: false', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap({ renderOnDevice: false })));
    expect(result.current).toBe(false);
    act(() => global().next(snap({ renderOnDevice: true })));
    expect(result.current).toBe(true);
  });

  it('follows the doc live: on, then off', () => {
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => global().next(snap(undefined)));
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current).toBe(true);
    act(() => own().next(snap({ renderOnDevice: false })));
    expect(result.current).toBe(false);
  });

  it('is false signed out and subscribes to nothing', () => {
    h.user = null;
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    expect(result.current).toBe(false);
    expect(h.listeners).toHaveLength(0);
  });

  it('a sign-out drops the switch and both listeners', () => {
    const { result, rerender } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    const first = own();
    const second = global();
    h.user = null;
    rerender();
    expect(result.current).toBe(false);
    expect(first.unsubscribe).toHaveBeenCalled();
    expect(second.unsubscribe).toHaveBeenCalled();
  });

  it("one user's switch never shows for the next user before their own snapshots", () => {
    const { result, rerender } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    h.user = { uid: 'u2' };
    rerender();
    expect(listener('renderFlags/u2').path).toBe('renderFlags/u2');
    expect(result.current).toBe(false);
  });

  it('the same user signing back in sees off until their new snapshots', () => {
    const { result, rerender } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    h.user = null;
    rerender();
    h.user = { uid: 'u1' };
    rerender();
    expect(h.listeners).toHaveLength(4);
    expect(result.current).toBe(false);
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    expect(result.current).toBe(true);
  });

  it('a listener error keeps the last value and resubscribes', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    act(() => own().error(new Error('transient')));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners).toHaveLength(3);
    expect(h.listeners[2].path).toBe('renderFlags/u1');
  });

  // After a listener error, a resubscribe while offline can raise "no such doc"
  // from a cache that does not hold it. That is not a value.
  it.each([true, false])('a cached "no such doc" does not replace a known %s', (on) => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRenderSwitch(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: on })));
    act(() => global().next(snap(undefined)));
    act(() => own().error(new Error('unavailable')));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners).toHaveLength(3);
    act(() => own().next(cached(undefined)));
    expect(result.current).toBe(on);
    // A doc the cache does hold is a value, and so is the server's "no such doc".
    act(() => own().next(cached({ renderOnDevice: !on })));
    expect(result.current).toBe(!on);
    act(() => own().next(snap({ renderOnDevice: !OWN_SWITCH_DEFAULT })));
    act(() => own().next(snap(undefined)));
    expect(result.current).toBe(OWN_SWITCH_DEFAULT);
  });

  it('a cached "no such doc" that comes first still settles the own flag', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => global().next(snap(undefined)));
    act(() => own().next(cached(undefined)));
    expect(result.current).toEqual({ render: OWN_SWITCH_DEFAULT, library: true, known: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unsubscribes on unmount', () => {
    const { unmount } = renderHook(() => useRenderSwitch(), { wrapper });
    const first = own();
    const second = global();
    unmount();
    expect(first.unsubscribe).toHaveBeenCalled();
    expect(second.unsubscribe).toHaveBeenCalled();
  });

  it('is false outside a provider', () => {
    const { result } = renderHook(() => useRenderSwitch());
    expect(result.current).toBe(false);
  });
});

describe('useRenderSwitchKnown', () => {
  it('is false between sign-in and the snapshots, then true', () => {
    const { result } = renderHook(() => useRenderSwitchKnown(), { wrapper });
    expect(result.current).toBe(false);
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current).toBe(true);
  });

  it('is true signed out: there is nothing to wait for', () => {
    h.user = null;
    const { result } = renderHook(() => useRenderSwitchKnown(), { wrapper });
    expect(result.current).toBe(true);
  });

  it('goes back to false for the next user until their own snapshots', () => {
    const { result, rerender } = renderHook(() => useRenderSwitchKnown(), { wrapper });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap(undefined)));
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current).toBe(false);
    act(() => listener('renderFlags/u2').next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current).toBe(true);
  });

  it('is true in e2e, which has no Firestore', () => {
    h.isE2e = true;
    const { result } = renderHook(() => useRenderSwitchKnown(), { wrapper });
    expect(result.current).toBe(true);
  });

  it('is true outside a provider', () => {
    const { result } = renderHook(() => useRenderSwitchKnown());
    expect(result.current).toBe(true);
  });
});

describe('useDeviceLibrarySwitch', () => {
  it('is true outside a provider', () => {
    const { result } = renderHook(() => useDeviceLibrarySwitch());
    expect(result.current).toBe(true);
  });
});

describe('the global doc', () => {
  it('subscribes to catalogMeta/switches when signed in', () => {
    mount();
    expect(h.listeners.map((l) => l.path).sort()).toEqual(['catalogMeta/switches', 'renderFlags/u1']);
  });

  it('is off and not known until both snapshots are in', () => {
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => global().next(snap(undefined)));
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  it('renderOnDevice: false turns the account off, live, and back', () => {
    const { result } = mountOn();
    act(() => global().next(snap({ renderOnDevice: false })));
    expect(result.current.render).toBe(false);
    act(() => global().next(snap({ renderOnDevice: true })));
    expect(result.current.render).toBe(true);
  });

  it('deviceLibrary: false leaves render on device on', () => {
    const { result } = mountOn();
    act(() => global().next(snap({ deviceLibrary: false })));
    expect(result.current).toEqual({ render: true, library: false, known: true });
  });

  it('a listener error after off keeps it off and resubscribes', () => {
    vi.useFakeTimers();
    const { result } = mountOn();
    act(() => global().next(snap({ deviceLibrary: false })));
    const before = h.listeners.length;
    act(() => global().error(new Error('unavailable')));
    expect(result.current.library).toBe(false);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners.length).toBe(before + 1);
  });

  it('a listener error before any value reads as on', () => {
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().error(new Error('permission-denied')));
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  it("the next person does not inherit the last person's global value", () => {
    const { result, rerender } = mountOn();
    act(() => global().next(snap({ deviceLibrary: false })));
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current).toEqual({ render: false, library: true, known: false });
  });

  it("the next person's first render and snapshots never see the last person's off global value", () => {
    // Every value the hook returns, in render order, so the very first render
    // at the new uid (before the effect cleanup clears the old state) is visible.
    const renders: Array<{ render: boolean; library: boolean; known: boolean }> = [];
    const { result, rerender } = renderHook(
      () => {
        const value = { render: useRenderSwitch(), library: useDeviceLibrarySwitch(), known: useRenderSwitchKnown() };
        renders.push(value);
        return value;
      },
      { wrapper },
    );
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ renderOnDevice: false, deviceLibrary: false })));
    expect(result.current).toEqual({ render: false, library: false, known: true });

    const before = renders.length;
    h.user = { uid: 'u2' };
    rerender();
    expect(renders[before]).toEqual({ render: false, library: true, known: false });
    expect(result.current).toEqual({ render: false, library: true, known: false });

    act(() => listener('renderFlags/u2').next(snap({ renderOnDevice: true })));
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => global().next(snap(undefined)));
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  it('a global error before any value reads as on, and a value after the retry takes over', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().error(new Error('unavailable')));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    const before = h.listeners.length;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners.length).toBe(before + 1);
    act(() => global().next(snap({ renderOnDevice: false })));
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('a silent global read stops holding render on device off after two seconds, and a late value still wins', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
    act(() => global().next(snap({ renderOnDevice: false })));
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('a global snapshot that arrives before two seconds cancels the wait', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    act(() => global().next(snap({ deviceLibrary: false })));
    expect(result.current).toEqual({ render: true, library: false, known: true });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS * 2); });
    expect(result.current).toEqual({ render: true, library: false, known: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a global error before two seconds cancels the wait, and the retry timer is the only one left', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().error(new Error('unavailable')));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('unmounting before two seconds leaves no pending wait', () => {
    vi.useFakeTimers();
    const { unmount } = mount();
    // One wait for the account's own flag, one for the global doc.
    expect(vi.getTimerCount()).toBe(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a uid change before two seconds drops the old wait, and the next person waits afresh', () => {
    vi.useFakeTimers();
    const { result, rerender } = mount();
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 100); });
    h.user = { uid: 'u2' };
    rerender();
    expect(vi.getTimerCount()).toBe(2);
    act(() => listener('renderFlags/u2').next(snap({ renderOnDevice: true })));
    // The first person's wait would have ended here; the next person's has not.
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 100); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  it('a silent own flag settles as on after two seconds, and a late value still wins', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => global().next(snap(undefined)));
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
    act(() => own().next(snap({ renderOnDevice: false })));
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('a silent own flag still obeys the global renderOnDevice: false', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => global().next(snap({ renderOnDevice: false })));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('both reads silent: known after two seconds, render on, library on', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  it('an own snapshot that arrives before two seconds cancels its wait', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => global().next(snap(undefined)));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS * 2); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("one person's own give-up never shows for the next person", () => {
    vi.useFakeTimers();
    const { result, rerender } = mount();
    act(() => global().next(snap(undefined)));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current.known).toBe(true);
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current).toEqual({ render: false, library: true, known: false });
    act(() => global().next(snap(undefined)));
    expect(result.current.known).toBe(false);
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current.known).toBe(true);
  });

  it('logs one line when something goes off and one when it is back', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    mountOn();
    act(() => global().next(snap({ deviceLibrary: false })));
    act(() => global().next(snap({ deviceLibrary: false })));
    act(() => global().next(snap({})));
    expect(info.mock.calls.map((c) => c[0])).toEqual(['[switch] off: device library', '[switch] all on']);
  });

  it('prints one line when the own flag gives up, and none again after a late value', () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    mount();
    act(() => global().next(snap(undefined)));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    expect(info).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS * 2); });
    expect(info.mock.calls.map((c) => c[0])).toEqual(['[switch] own flag: no value after 2 s, reading on']);
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('prints no give-up line when the own flag arrives in time', () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    mount();
    act(() => global().next(snap(undefined)));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS * 2); });
    expect(info).not.toHaveBeenCalled();
  });

  it('a console that throws on the give-up line still lets the switch settle', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => { throw new Error('console is broken'); });
    const { result } = mount();
    act(() => global().next(snap(undefined)));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
  });

  // After a listener error, a resubscribe while offline can raise "no such doc"
  // from a cache that does not hold it. Read as a value it would be all on, and
  // a pulled brake would come off mid-session.
  it.each([
    ['renderOnDevice', { render: false, library: true, known: true }],
    ['deviceLibrary', { render: true, library: false, known: true }],
  ])('a cached "no such doc" does not take back a held %s: false', (field, held) => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { result } = mountOn();
    act(() => global().next(snap({ [field]: false })));
    expect(result.current).toEqual(held);
    info.mockClear();
    act(() => global().error(new Error('unavailable')));
    const before = h.listeners.length;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners).toHaveLength(before + 1);
    act(() => global().next(cached(undefined)));
    expect(result.current).toEqual(held);
    expect(info).not.toHaveBeenCalled();
    // The server then says the same: that is its answer, and it takes over.
    act(() => global().next(snap(undefined)));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    expect(info.mock.calls.map((c) => c[0])).toEqual(['[switch] all on']);
  });

  it("the server's own \"no such doc\" still takes over, and so does a doc the cache holds", () => {
    const { result } = mountOn();
    act(() => global().next(snap({ deviceLibrary: false })));
    expect(result.current.library).toBe(false);
    act(() => global().next(snap(undefined)));
    expect(result.current.library).toBe(true);
    act(() => global().next(cached({ deviceLibrary: false })));
    expect(result.current.library).toBe(false);
    act(() => global().next(cached({ deviceLibrary: true })));
    expect(result.current.library).toBe(true);
  });

  it('a cached "no such doc" that comes first still settles the doc, and ends its wait', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(cached(undefined)));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a cached "no such doc" after the give-up leaves it on, and a late value still wins', () => {
    vi.useFakeTimers();
    const { result } = mount();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS - 1); });
    expect(result.current.known).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ render: true, library: true, known: true });
    act(() => global().next(cached(undefined)));
    expect(result.current).toEqual({ render: true, library: true, known: true });
    act(() => global().next(snap({ renderOnDevice: false })));
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('signed out subscribes to nothing and the library switch reads on', () => {
    h.user = null;
    const { result } = mount();
    expect(h.listeners).toHaveLength(0);
    expect(result.current).toEqual({ render: false, library: true, known: true });
  });

  it('e2e: no listener; the library is on unless the seam forces it off', () => {
    h.isE2e = true;
    h.forced = true;
    expect(mount().result.current).toEqual({ render: true, library: true, known: true });
    h.libraryOff = true;
    expect(mount().result.current).toEqual({ render: true, library: false, known: true });
    expect(h.listeners).toHaveLength(0);
  });
});

// Whether the values are the server's own, which the device-render notice waits
// for (#1050, #1051): a give-up and a cached doc settle the switch, but neither
// says what the switch is now.
describe('useSwitchesConfirmed', () => {
  const mountConfirmed = () =>
    renderHook(
      () => ({
        render: useRenderSwitch(), library: useDeviceLibrarySwitch(), known: useRenderSwitchKnown(), confirmed: useSwitchesConfirmed(),
      }),
      { wrapper },
    );

  it('asks for metadata changes, or an unchanged cached value would never be confirmed', () => {
    mountConfirmed();
    expect(own().options).toEqual({ includeMetadataChanges: true });
    expect(global().options).toEqual({ includeMetadataChanges: true });
  });

  it('cached values settle the switch unconfirmed, and the same values from the server confirm it', () => {
    const { result } = mountConfirmed();
    act(() => own().next(cached({ renderOnDevice: true })));
    act(() => global().next(cached({ deviceLibrary: true, renderOnDevice: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: false });
    act(() => own().next(snap({ renderOnDevice: true })));
    expect(result.current.confirmed).toBe(false);
    act(() => global().next(snap({ deviceLibrary: true, renderOnDevice: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: true });
  });

  it('the own flag waits for the server as the global doc does', () => {
    const { result } = mountConfirmed();
    act(() => global().next(snap(undefined)));
    act(() => own().next(cached({ renderOnDevice: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: false });
    act(() => own().next(snap({ renderOnDevice: false })));
    expect(result.current).toEqual({ render: false, library: true, known: true, confirmed: true });
  });

  it('a cached on that the server turns off is never confirmed as on', () => {
    const { result } = mountConfirmed();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(cached({ deviceLibrary: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: false });
    act(() => global().next(snap({ deviceLibrary: false })));
    expect(result.current).toEqual({ render: true, library: false, known: true, confirmed: true });
  });

  it('a give-up is not an answer: both reads silent are known and not confirmed, and late values confirm', () => {
    vi.useFakeTimers();
    const { result } = mountConfirmed();
    act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
    expect(result.current.known).toBe(true);
    expect(result.current.confirmed).toBe(false);
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current.confirmed).toBe(true);
  });

  it('a global listener error is not an answer', () => {
    const { result } = mountConfirmed();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().error(new Error('permission-denied')));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: false });
  });

  it('stays confirmed when the connection drops and the values come back from the cache', () => {
    const { result } = mountConfirmed();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ deviceLibrary: true })));
    act(() => own().next(cached({ renderOnDevice: true })));
    act(() => global().next(cached({ deviceLibrary: true })));
    expect(result.current.confirmed).toBe(true);
  });

  it('stays confirmed through a listener error and the resubscribe after it', () => {
    vi.useFakeTimers();
    const { result } = mountConfirmed();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ deviceLibrary: true })));
    act(() => own().error(new Error('unavailable')));
    act(() => global().error(new Error('unavailable')));
    expect(result.current.confirmed).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(h.listeners).toHaveLength(4);
    act(() => own().next(cached({ renderOnDevice: true })));
    act(() => global().next(cached({ deviceLibrary: true })));
    expect(result.current.confirmed).toBe(true);
  });

  it('the same person signing out and in again starts unconfirmed', () => {
    const { result, rerender } = mountConfirmed();
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ deviceLibrary: true })));
    expect(result.current.confirmed).toBe(true);
    h.user = null;
    rerender();
    h.user = { uid: 'u1' };
    rerender();
    expect(result.current.confirmed).toBe(false);
    act(() => own().next(cached({ renderOnDevice: true })));
    act(() => global().next(cached({ deviceLibrary: true })));
    expect(result.current).toEqual({ render: true, library: true, known: true, confirmed: false });
    act(() => own().next(snap({ renderOnDevice: true })));
    act(() => global().next(snap({ deviceLibrary: true })));
    expect(result.current.confirmed).toBe(true);
  });

  it("one person's confirmation never shows for the next person", () => {
    const { result, rerender } = mountConfirmed();
    act(() => own().next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current.confirmed).toBe(true);
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current.confirmed).toBe(false);
    act(() => listener('renderFlags/u2').next(cached(undefined)));
    act(() => global().next(cached(undefined)));
    // Known: a first "no such doc" from the cache is this person's first value.
    expect(result.current.known).toBe(true);
    expect(result.current.confirmed).toBe(false);
    act(() => listener('renderFlags/u2').next(snap(undefined)));
    act(() => global().next(snap(undefined)));
    expect(result.current.confirmed).toBe(true);
  });

  it.each(['own first', 'global first', 'own gives up', 'global gives up', 'global errors'])(
    'confirmed implies known, at every render: %s',
    (order) => {
      vi.useFakeTimers();
      const renders: Array<{ known: boolean; confirmed: boolean }> = [];
      const { rerender } = renderHook(
        () => { renders.push({ known: useRenderSwitchKnown(), confirmed: useSwitchesConfirmed() }); },
        { wrapper },
      );
      const answerOwn = () => act(() => own().next(snap({ renderOnDevice: true })));
      const answerGlobal = () => act(() => global().next(snap({ deviceLibrary: true })));
      const giveUp = () => act(() => { vi.advanceTimersByTime(GLOBAL_SWITCH_WAIT_MS); });
      if (order === 'own first') { answerOwn(); answerGlobal(); }
      if (order === 'global first') { answerGlobal(); answerOwn(); }
      if (order === 'own gives up') { answerGlobal(); giveUp(); answerOwn(); }
      if (order === 'global gives up') { answerOwn(); giveUp(); answerGlobal(); }
      if (order === 'global errors') { act(() => global().error(new Error('unavailable'))); answerOwn(); answerGlobal(); }
      // Both ends of the claim were reached, so it is not true by vacancy.
      expect(renders[0]).toEqual({ known: false, confirmed: false });
      expect(renders.at(-1)).toEqual({ known: true, confirmed: true });
      // And through a sign-out, and the next person's sign-in.
      h.user = null;
      rerender();
      h.user = { uid: 'u2' };
      rerender();
      expect(renders.at(-1)).toEqual({ known: false, confirmed: false });
      expect(renders.filter((r) => r.confirmed && !r.known)).toEqual([]);
    },
  );

  it('a metadata-only snapshot prints no line', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    mountConfirmed();
    act(() => own().next(snap(undefined)));
    act(() => global().next(cached({ deviceLibrary: false })));
    act(() => global().next(snap({ deviceLibrary: false })));
    expect(info.mock.calls.map((c) => c[0])).toEqual(['[switch] off: device library']);
  });

  it('is true signed out, in e2e and outside a provider: there is nothing to wait for', () => {
    expect(renderHook(() => useSwitchesConfirmed()).result.current).toBe(true);
    h.user = null;
    expect(mountConfirmed().result.current.confirmed).toBe(true);
    h.user = { uid: 'u1' };
    h.isE2e = true;
    expect(mountConfirmed().result.current.confirmed).toBe(true);
  });
});

describe('RenderSwitchContext stays Firebase-free', () => {
  // Consumers (SetlistManager, useCatalog, App) import the hook from the
  // context module; their specs mock AuthContext but not @/firebase, so a
  // value import from the context module to Firebase would fail them on CI
  // (blank VITE_FIREBASE_*). Only main.tsx imports the provider.
  it('imports nothing but react', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, 'RenderSwitchContext.tsx'), 'utf8');
    const specs = [...source.matchAll(/(?:^|\n)\s*import\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(specs).toEqual(['react']);
  });
});
