/**
 * Hold a screen wake lock until the returned function is called, so the
 * device does not dim and sleep under a long task: a chart on stage
 * (useWakeLock), or a library import that must not be cut off.
 *
 * Platform notes:
 * - Android Chrome/Edge/Samsung Internet (84+) and iOS Safari 16.4+ support
 *   this; it needs a secure context (we are HTTPS) and asks no permission.
 * - The screen only. It does NOT stop the OS throttling timers or network
 *   once the app is backgrounded — that is a different, much harder problem.
 * - The browser releases the lock whenever the page stops being visible, so
 *   re-acquiring on the way back is mandatory, not an optimisation.
 *
 * Fail-soft: where the API is missing or the request is refused, this does
 * nothing and says nothing.
 */
export function holdScreenAwake(): () => void {
  // Not every browser has it (older Firefox, iOS < 16.4). Absence is a
  // silent no-op: the screen just dims as usual.
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return () => {};

  let sentinel: WakeLockSentinel | null = null;
  let released = false;
  /** Serialises overlapping acquires — see the leak note below. */
  let pending: Promise<void> | null = null;

  const acquire = async (): Promise<void> => {
    // Already holding a live lock: asking again would strand the first
    // sentinel. An earlier inline version re-requested on EVERY
    // visibilitychange, so a few tab switches left several locks held and
    // the cleanup released only the last one — the screen then stayed lit.
    if (released || (sentinel && !sentinel.released)) return;
    try {
      const next = await navigator.wakeLock.request('screen');
      // Released while the request was in flight: a sentinel acquired after
      // that would never be handed back.
      if (released) {
        void next.release().catch(() => {});
        return;
      }
      sentinel = next;
    } catch {
      // Rejects when the page is hidden, the battery is critically low, or
      // the OS declines. Never surface it.
    }
  };

  /** Chain onto any in-flight acquire so two events cannot race. */
  const queueAcquire = () => {
    pending = (pending ?? Promise.resolve()).then(acquire);
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') queueAcquire();
  };

  queueAcquire();
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    if (released) return;
    released = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    // Release after any in-flight request settles, so a lock acquired on
    // the last tick still gets handed back.
    void (pending ?? Promise.resolve()).then(() => {
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
    });
  };
}
