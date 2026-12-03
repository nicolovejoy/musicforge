import { describe, it, expect } from 'vitest';
import { createPrefetchCoordinator, type PrefetchRun } from './prefetchCoordinator';

/** A run whose resolution the test controls, recording every invocation. */
function controllableRun() {
  const calls: { index: number; pin: boolean }[] = [];
  const resolvers: ((ok: boolean) => void)[] = [];
  const run: PrefetchRun = (index, opts) => {
    calls.push({ index, pin: opts.pin });
    return new Promise<boolean>(resolve => resolvers.push(resolve));
  };
  return {
    run,
    calls,
    /** Resolve the nth started run. */
    resolve: (n: number, ok = true) => resolvers[n](ok),
    started: () => calls.length,
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('PrefetchCoordinator — opportunistic dedupe (existing behavior)', () => {
  it('does not start a second run while one is in flight', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const first = c.join(3, false, r.run);
    const second = c.join(3, false, r.run);
    await flush();

    expect(r.started()).toBe(1);
    await expect(second).resolves.toBe(true);

    r.resolve(0, true);
    await expect(first).resolves.toBe(true);
  });

  it('clears the in-flight entry once the run settles', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const p = c.join(1, false, r.run);
    expect(c.isInFlight(1)).toBe(true);
    r.resolve(0, true);
    await p;
    expect(c.isInFlight(1)).toBe(false);
  });

  it('clears the in-flight entry when the run rejects', async () => {
    const c = createPrefetchCoordinator();
    const failing: PrefetchRun = () => Promise.reject(new Error('boom'));
    await expect(c.join(1, false, failing)).rejects.toThrow('boom');
    expect(c.isInFlight(1)).toBe(false);
  });
});

describe('PrefetchCoordinator — pinned-tier integrity (#252)', () => {
  it('THE INVARIANT: a pinned join is never satisfied by an in-flight UNPINNED run', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    // Window prefetch (unpinned) is mid-flight for item 7 …
    const opportunistic = c.join(7, false, r.run);
    await flush();
    expect(r.calls).toEqual([{ index: 7, pin: false }]);

    // … when "Save offline" asks for the same item.
    const pinned = c.join(7, true, r.run);
    await flush();

    // Before the fix this resolved true immediately with no pinned run at all.
    let settled = false;
    void pinned.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);
    expect(r.started()).toBe(1);

    // The unpinned run finishes; the pinned request now does its OWN pinned pass.
    r.resolve(0, true);
    await opportunistic;
    await flush();
    expect(r.calls).toEqual([
      { index: 7, pin: false },
      { index: 7, pin: true },
    ]);
    expect(settled).toBe(false);

    r.resolve(1, true);
    await expect(pinned).resolves.toBe(true);
  });

  it('reports false when the pinned pass itself fails to store', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const opportunistic = c.join(2, false, r.run);
    await flush();
    const pinned = c.join(2, true, r.run);
    await flush();

    r.resolve(0, true);
    await opportunistic;
    await flush();
    r.resolve(1, false); // e.g. quota exceeded on the pinned write

    await expect(pinned).resolves.toBe(false);
  });

  it('still does its own pinned pass when the unpinned run rejects', async () => {
    const c = createPrefetchCoordinator();
    const calls: { index: number; pin: boolean }[] = [];
    let rejectFirst: ((e: Error) => void) | null = null;
    const run: PrefetchRun = (index, opts) => {
      calls.push({ index, pin: opts.pin });
      if (calls.length === 1) return new Promise<boolean>((_, rej) => { rejectFirst = rej; });
      return Promise.resolve(true);
    };

    const opportunistic = c.join(4, false, run);
    await flush();
    const pinned = c.join(4, true, run);
    await flush();

    rejectFirst!(new Error('network'));
    await expect(opportunistic).rejects.toThrow('network');

    await expect(pinned).resolves.toBe(true);
    expect(calls).toEqual([
      { index: 4, pin: false },
      { index: 4, pin: true },
    ]);
  });

  it('two pinned joins share one pinned run', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const a = c.join(5, true, r.run);
    await flush();
    const b = c.join(5, true, r.run);
    await flush();

    expect(r.calls).toEqual([{ index: 5, pin: true }]);
    r.resolve(0, true);
    await expect(a).resolves.toBe(true);
    await expect(b).resolves.toBe(true);
  });

  it('an unpinned join rides an in-flight PINNED run without starting work', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const pinned = c.join(6, true, r.run);
    await flush();
    await expect(c.join(6, false, r.run)).resolves.toBe(true);
    expect(r.started()).toBe(1);
    expect(c.isPinnedInFlight(6)).toBe(true);

    r.resolve(0, true);
    await pinned;
  });

  it('does not wait forever behind a stream of unpinned runs', async () => {
    const c = createPrefetchCoordinator();
    const calls: boolean[] = [];
    // Every unpinned run immediately hands off to another unpinned run, so a
    // naive implementation would never let the pinned request through.
    const chain: PrefetchRun = async (index, opts) => {
      calls.push(opts.pin);
      if (!opts.pin) {
        await flush();
        void c.join(index, false, chain);
      }
      return true;
    };

    void c.join(9, false, chain);
    await flush();
    await expect(c.join(9, true, chain)).resolves.toBe(true);
    expect(calls).toContain(true);
  });

  it('independent indices never block each other', async () => {
    const c = createPrefetchCoordinator();
    const r = controllableRun();

    const a = c.join(1, true, r.run);
    const b = c.join(2, true, r.run);
    await flush();

    expect(r.calls).toEqual([
      { index: 1, pin: true },
      { index: 2, pin: true },
    ]);
    r.resolve(0, true);
    r.resolve(1, true);
    await expect(a).resolves.toBe(true);
    await expect(b).resolves.toBe(true);
  });
});
