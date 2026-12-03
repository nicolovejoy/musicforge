// Firestore's `onSnapshot` error callback TERMINATES the listener — no more
// snapshots are coming, ever, unless something re-subscribes. Two of our
// providers (SongAnnotationsProvider, UserProfileContext) had no such
// mechanism: an `onError` fired once and the surface was stuck for the rest
// of the tab's life. In practice this bites hardest on a cold second tab
// (multi-tab persistence removed the exclusivity failure that used to
// trigger it, but a genuine transient error — e.g. a Firestore listener
// racing the auth credential attaching right after sign-in — is still
// possible) and it read exactly like "the data blanked and never came back."
//
// This wraps any `(onNext, onError) => Unsubscribe` subscribe function with
// automatic resubscription on error, capped exponential backoff, and an
// attempt counter that resets on the next success. It never touches
// application state itself — callers still see every `onData`/`onError`
// call they'd have gotten before, just with a guarantee that a dead listener
// tries again instead of staying dead.

export type Unsubscribe = () => void;

/** Capped exponential backoff: 1s, 2s, 4s, 8s, 16s, 30s, 30s, … `attempt` is
 *  1-based (the count of consecutive failures so far, including the one that
 *  just happened). */
export function onSnapshotRetryDelayMs(
  attempt: number,
  base: number = 1000,
  cap: number = 30_000,
): number {
  return Math.min(base * 2 ** Math.max(0, attempt - 1), cap);
}

export interface SubscribeWithRetryHandlers<T> {
  /** Called for every successful snapshot, exactly as the wrapped subscribe
   *  would have called it. Also resets the backoff attempt counter to 0. */
  onData: (data: T) => void;
  /** Called for every error, exactly as the wrapped subscribe would have
   *  called it. A resubscribe is then scheduled automatically — this
   *  callback should only update UI-facing state, never itself retry. */
  onError: (err: unknown) => void;
}

/**
 * Wrap a Firestore-style `onSnapshot(onNext, onError) => Unsubscribe`
 * subscribe function so a terminated listener resubscribes itself instead of
 * staying dead. `unsubscribe()` (the returned function, or the caller's
 * effect cleanup) cancels both the live listener and any pending retry
 * timer — calling it during a backoff wait is a clean no-op, not a leak.
 */
export function subscribeWithRetry<T>(
  subscribe: (onNext: (data: T) => void, onError: (err: unknown) => void) => Unsubscribe,
  handlers: SubscribeWithRetryHandlers<T>,
): Unsubscribe {
  let cancelled = false;
  let unsubscribeCurrent: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const start = () => {
    unsubscribeCurrent = subscribe(
      (data) => {
        if (cancelled) return;
        attempt = 0;
        handlers.onData(data);
      },
      (err) => {
        if (cancelled) return;
        handlers.onError(err);
        attempt += 1;
        const delay = onSnapshotRetryDelayMs(attempt);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (cancelled) return;
          start();
        }, delay);
      },
    );
  };
  start();

  return () => {
    cancelled = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    unsubscribeCurrent?.();
  };
}
