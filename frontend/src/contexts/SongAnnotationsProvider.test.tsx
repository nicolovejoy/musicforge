// @vitest-environment happy-dom
/**
 * #288 follow-up — the cold-start window.
 *
 * Between app start and the annotations subscription's first snapshot the
 * store holds nothing, and `getNote` cannot tell "this user has no note" from
 * "we have not looked yet". `loading` is the only thing that can, so it has to
 * be true from the FIRST render of a signed-in session — not from whenever the
 * subscribe effect happens to run. These specs therefore assert on the render
 * sequence, not on the settled value: a `useState(false)` + set-in-effect
 * implementation settles identically and only differs on the first frame,
 * which is exactly the frame a viewer can mount in.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import type { SongAnnotation } from '@/services/songAnnotationsLogic';

const h = vi.hoisted(() => ({
  user: null as { uid: string } | null,
  emit: null as null | ((byDocId: Record<string, SongAnnotation>) => void),
  fail: null as null | ((err: unknown) => void),
  unsubscribes: 0,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: h.user }),
}));

vi.mock('@/services/songAnnotations', () => ({
  SONG_ANNOTATIONS_COLLECTION: 'songAnnotations',
  subscribeToAnnotations: (
    _uid: string,
    cb: (m: Record<string, SongAnnotation>) => void,
    onError?: (err: unknown) => void
  ) => {
    h.emit = cb;
    h.fail = onError ?? null;
    return () => {
      h.unsubscribes += 1;
    };
  },
  setAnnotation: async () => {},
  clearAnnotation: async () => {},
}));

import { SongAnnotationsProvider } from './SongAnnotationsProvider';
import { useSongAnnotations } from './SongAnnotationsContext';

/** Every render's `loading`, in order — the first entry is the mount frame. */
let renders: boolean[] = [];

function Probe() {
  const { loading, unavailable, stale, getNote } = useSongAnnotations();
  renders.push(loading);
  const note = getNote({ songID: 'sid', title: 'St. Thomas' });
  return (
    <div data-testid="probe">
      {loading ? 'loading' : unavailable ? 'unavailable' : `${stale ? 'stale:' : 'note:'}${note}`}
    </div>
  );
}

function mount() {
  return render(
    <SongAnnotationsProvider>
      <Probe />
    </SongAnnotationsProvider>
  );
}

function annotation(text: string): SongAnnotation {
  return { text, songID: 'sid', title: 'St. Thomas', updatedAt: new Date() };
}

beforeEach(() => {
  renders = [];
  h.user = null;
  h.emit = null;
  h.fail = null;
  h.unsubscribes = 0;
});

afterEach(() => {
  cleanup();
});

describe('SongAnnotationsProvider — loading', () => {
  it('is true on the very first render when a user is signed in', () => {
    h.user = { uid: 'u1' };
    mount();
    // MUTATION GUARD: with `useState(false)` + setLoading(true) in the effect,
    // renders[0] is false — the frame in which a viewer would offer to seed an
    // editor from an empty store.
    expect(renders[0]).toBe(true);
    expect(screen.getByTestId('probe').textContent).toBe('loading');
  });

  it('is false when signed out — there is nothing to load and nothing may spin forever', () => {
    h.user = null;
    mount();
    expect(renders.every((v) => v === false)).toBe(true);
    expect(screen.getByTestId('probe').textContent).toBe('note:');
  });

  it('flips to false when the first snapshot arrives, and the note is then readable', () => {
    h.user = { uid: 'u1' };
    mount();
    expect(renders.at(-1)).toBe(true);

    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });

    expect(renders.at(-1)).toBe(false);
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');
  });

  it('an empty first snapshot still ends the loading window', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.emit?.({});
    });
    expect(renders.at(-1)).toBe(false);
    expect(screen.getByTestId('probe').textContent).toBe('note:');
  });

  it('signing in starts a new loading window on the first render after the auth change', () => {
    h.user = null;
    const { rerender } = mount();
    expect(renders.at(-1)).toBe(false);

    h.user = { uid: 'u1' };
    renders = [];
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );

    // MUTATION GUARD: an effect-driven flag is still false on this frame.
    expect(renders[0]).toBe(true);
  });

  it('signing out returns to not-loading with an empty map', () => {
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');

    h.user = null;
    renders = [];
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );

    expect(renders.every((v) => v === false)).toBe(true);
    expect(screen.getByTestId('probe').textContent).toBe('note:');
  });

  it('a resubscribe for the SAME account goes back to loading rather than reading as loaded-and-empty', () => {
    // A fresh User object for the same uid (Firebase hands one out on some
    // refreshes) re-runs the effect, which drops the map. If loadedUid survived
    // that, the store would read as loaded with nothing in it — the cold-start
    // hole reached from the other side.
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');

    h.user = { uid: 'u1' }; // same account, new object
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );

    expect(screen.getByTestId('probe').textContent).toBe('loading');
  });

  it('a second user does not read the first user\'s notes while their snapshot is pending', () => {
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.emit?.({ sid: annotation('u1 note') });
    });

    h.user = { uid: 'u2' };
    renders = [];
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );

    expect(renders[0]).toBe(true);
  });
});

describe('SongAnnotationsProvider — a dead subscription (#288 review finding)', () => {
  /**
   * An onSnapshot error TERMINATES the listener: no snapshot will ever arrive.
   * Without an exit from `loading` the note UI is permanently inert with
   * nothing said — and the naive exit (mark it loaded) re-opens the overwrite
   * hole, because the store would answer '' for every song as if that were
   * authoritative. Hence a third state.
   */
  function rerenderWith(rerender: (ui: React.ReactElement) => void) {
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );
  }

  it('the provider passes an onError handler at all', () => {
    h.user = { uid: 'u1' };
    mount();
    // MUTATION GUARD: drop the third argument and the store can never leave
    // `loading`, which is the whole finding.
    expect(h.fail).toBeTypeOf('function');
  });

  it('leaves loading for a distinct error state rather than hanging', () => {
    h.user = { uid: 'u1' };
    mount();
    expect(screen.getByTestId('probe').textContent).toBe('loading');

    act(() => {
      h.fail?.(new Error('permission-denied'));
    });

    expect(screen.getByTestId('probe').textContent).toBe('unavailable');
    expect(renders.at(-1)).toBe(false); // not loading any more…
  });

  it('the error state is NOT "loaded and empty" — it never reads as an authoritative no-note', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.fail?.(new Error('permission-denied'));
    });
    // MUTATION GUARD: "fix" this by calling setLoadedUid(uid) on error and the
    // probe reads `note:` — the exact state that lets an editor be seeded from
    // a store that knows nothing.
    expect(screen.getByTestId('probe').textContent).not.toBe('note:');
  });

  it('recovers if the listener re-fires with a snapshot', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.fail?.(new Error('unavailable'));
    });
    expect(screen.getByTestId('probe').textContent).toBe('unavailable');

    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });

    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');
  });

  it('a re-established subscription on the next auth change clears the error', () => {
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.fail?.(new Error('permission-denied'));
    });
    expect(screen.getByTestId('probe').textContent).toBe('unavailable');

    // Sign out, sign back in: the effect re-runs and resubscribes.
    h.user = null;
    rerenderWith(rerender);
    expect(screen.getByTestId('probe').textContent).toBe('note:');

    h.user = { uid: 'u1' };
    rerenderWith(rerender);
    expect(screen.getByTestId('probe').textContent).toBe('loading');

    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');
  });

  it('a listener that dies AFTER a snapshot goes stale, not unavailable — the notes stay readable', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });

    act(() => {
      h.fail?.(new Error('unavailable'));
    });

    // MUTATION GUARD: with `unavailable` computed from the failure alone, this
    // reads 'unavailable' and a real, held note is replaced by an error.
    expect(screen.getByTestId('probe').textContent).toBe('stale:capo 3');
  });

  it('stale clears when the listener recovers', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
      h.fail?.(new Error('unavailable'));
    });
    expect(screen.getByTestId('probe').textContent).toBe('stale:capo 3');

    act(() => {
      h.emit?.({ sid: annotation('capo 3, watch the tag') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3, watch the tag');
  });

  it('signing out of a failed session does not strand the signed-out state in error', () => {
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.fail?.(new Error('permission-denied'));
    });

    h.user = null;
    rerenderWith(rerender);

    expect(screen.getByTestId('probe').textContent).toBe('note:');
  });
});

describe('SongAnnotationsProvider — auto-recovery from a dead listener (multi-tab bug)', () => {
  // These are the regression specs for the actual bug: a second browser tab
  // (no IndexedDB persistence lock, so a fresh listener has to round-trip the
  // server before its first snapshot) can hit a transient onSnapshot error —
  // most plausibly the credential-attach race right after sign-in — and
  // WITHOUT resubscribing, that reads as "the note never comes back", exactly
  // what was reported. `subscribeWithRetry` (frontend/src/utils/
  // subscribeWithRetry.ts) is what turns "dead forever" into "recovers on its
  // own within a few seconds, without ever touching already-shown data."
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never-loaded + error self-heals: a retry resubscribe eventually delivers the real snapshot', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.fail?.(new Error('permission-denied'));
    });
    expect(screen.getByTestId('probe').textContent).toBe('unavailable');

    // Advance past the first backoff tier (1s) without any manual
    // intervention — no sign-out/sign-in, nothing the user did.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // The resubscribe re-armed h.emit/h.fail against the NEW listener.
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });

    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3');
  });

  it('a listener that dies after a snapshot self-heals from stale back to live — data is never re-blanked in between', () => {
    h.user = { uid: 'u1' };
    mount();
    act(() => {
      h.emit?.({ sid: annotation('capo 3') });
    });
    act(() => {
      h.fail?.(new Error('unavailable'));
    });
    expect(screen.getByTestId('probe').textContent).toBe('stale:capo 3');

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // MUTATION GUARD: if the retry path reset `annotations` before
    // resubscribing, this frame (mid-backoff, before the new listener's first
    // snapshot) would read 'unavailable' or 'note:' instead of holding the
    // last-known-good text — a real, if brief, re-blank.
    expect(screen.getByTestId('probe').textContent).toBe('stale:capo 3');

    act(() => {
      h.emit?.({ sid: annotation('capo 3, watch the tag') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:capo 3, watch the tag');
  });

  it('backs off exponentially across repeated failures rather than hot-looping resubscribes', () => {
    h.user = { uid: 'u1' };
    mount();

    act(() => {
      h.fail?.(new Error('1st'));
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // Second attempt also fails.
    act(() => {
      h.fail?.(new Error('2nd'));
    });
    // Still within the 2s backoff for the 2nd consecutive failure — no
    // resubscribe yet, so a synthetic snapshot on the (unchanged) handle
    // still reaches the same listener rather than a phantom new one.
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByTestId('probe').textContent).toBe('unavailable');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    act(() => {
      h.emit?.({ sid: annotation('recovered') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:recovered');
  });

  it('unmounting mid-backoff cancels the pending retry — no resubscribe after the viewer is gone', () => {
    h.user = { uid: 'u1' };
    const { unmount } = mount();
    act(() => {
      h.fail?.(new Error('boom'));
    });
    const unsubscribesBefore = h.unsubscribes;

    unmount();
    expect(h.unsubscribes).toBe(unsubscribesBefore + 1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    // No crash, no state updates on an unmounted tree — nothing more to
    // assert than "this doesn't throw", but pin the unsubscribe count so a
    // stray resubscribe (which would push it higher on the next unmount)
    // would be caught.
    expect(h.unsubscribes).toBe(unsubscribesBefore + 1);
  });

  it('a user change mid-backoff does not let the old retry resurrect the previous account\'s dead listener', () => {
    h.user = { uid: 'u1' };
    const { rerender } = mount();
    act(() => {
      h.fail?.(new Error('boom'));
    });

    h.user = { uid: 'u2' };
    rerender(
      <SongAnnotationsProvider>
        <Probe />
      </SongAnnotationsProvider>
    );
    expect(screen.getByTestId('probe').textContent).toBe('loading');

    // The u1 retry timer firing now must not resubscribe u1 or touch u2's
    // fresh loading state.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('probe').textContent).toBe('loading');

    act(() => {
      h.emit?.({ sid: annotation('u2 note') });
    });
    expect(screen.getByTestId('probe').textContent).toBe('note:u2 note');
  });
});
