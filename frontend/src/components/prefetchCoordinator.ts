// In-flight coordination for setlist chart prefetching, with the pinned tier
// (#252) treated as a first-class distinction rather than a flag on a call.
//
// The bug this exists to prevent: the old guard was a bare `Set<number>` and
// "already in flight" returned `true` unconditionally. So when "Save offline"
// asked for a chart that the opportunistic window prefetch happened to be
// fetching at that moment, the save counted it as saved — while the blob
// actually landed in the 24h-TTL tier and was deleted long before it was
// needed. The count said 125; the cache held fewer. The whole point of the
// pinned tier is that "Saved offline (125)" is evidence, so a request for the
// pinned tier can never be satisfied by an unpinned fetch.
//
// The invariant, stated as a rule:
//   A pinned join resolves true ONLY after a run started with `pin: true`
//   resolved true. It is never satisfied by an unpinned run already in flight.
//
// Pure and browser-free: the caller supplies the run function.

/** The work a join delegates to — one fetch/store pass for one item. */
export type PrefetchRun = (index: number, opts: { pin: boolean }) => Promise<boolean>;

interface InFlight {
  pinned: boolean;
  promise: Promise<boolean>;
}

export interface PrefetchCoordinator {
  /**
   * Run (or join) a prefetch for `index`.
   *
   * - unpinned + anything in flight → `true` immediately (opportunistic
   *   dedupe: the window prefetch only needs "someone is on it").
   * - pinned + a pinned run in flight → shares that run's result.
   * - pinned + an UNPINNED run in flight → waits for it to finish, then does
   *   its own pinned pass. That pass hits the just-written cache entry and
   *   re-stores it pinned, so the wait is cheap and the tier is guaranteed.
   */
  join(index: number, pin: boolean, run: PrefetchRun): Promise<boolean>;
  /** True while any run for `index` is in flight (either tier). */
  isInFlight(index: number): boolean;
  /** True while a PINNED run for `index` is in flight. */
  isPinnedInFlight(index: number): boolean;
}

// A pinned join waits behind at most this many successive unpinned runs
// before starting its own regardless. Guards against a pathological stream of
// opportunistic fetches for the same index starving the save.
const MAX_WAITS = 3;

export function createPrefetchCoordinator(): PrefetchCoordinator {
  const inFlight = new Map<number, InFlight>();

  async function join(index: number, pin: boolean, run: PrefetchRun): Promise<boolean> {
    for (let waits = 0; ; waits++) {
      const existing = inFlight.get(index);
      if (!existing) break;
      // Opportunistic caller: any in-flight run satisfies it.
      if (!pin) return true;
      // Same tier: one fetch, one result, shared.
      if (existing.pinned) return existing.promise;
      if (waits >= MAX_WAITS) break;
      // Unpinned run in flight — see the invariant note above.
      await existing.promise.catch(() => false);
    }

    const promise = run(index, { pin });
    inFlight.set(index, { pinned: pin, promise });
    try {
      return await promise;
    } finally {
      // Only clear our own entry: a later run may already have replaced it.
      if (inFlight.get(index)?.promise === promise) inFlight.delete(index);
    }
  }

  return {
    join,
    isInFlight: (index) => inFlight.has(index),
    isPinnedInFlight: (index) => inFlight.get(index)?.pinned === true,
  };
}
