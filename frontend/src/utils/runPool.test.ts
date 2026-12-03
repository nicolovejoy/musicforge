import { describe, it, expect } from 'vitest';
import { runPool } from './runPool';

/** A worker whose calls each wait on their own gate, counting how many are in flight. */
function gatedWorker() {
  const gates = new Map<number, { resolve: () => void; reject: (e: unknown) => void }>();
  const started: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const worker = (_item: string, index: number) => new Promise<void>((resolve, reject) => {
    started.push(index);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    gates.set(index, {
      resolve: () => { inFlight--; resolve(); },
      reject: (e) => { inFlight--; reject(e); },
    });
  });
  return { worker, gates, started, get maxInFlight() { return maxInFlight; } };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('runPool', () => {
  it('runs every item with at most `concurrency` in flight, reporting completions 1..total', async () => {
    const items = Array.from({ length: 9 }, (_, i) => `i${i}`);
    const w = gatedWorker();
    const progress: [number, number][] = [];
    const run = runPool(items, 4, w.worker, (d, t) => progress.push([d, t]));
    await flush();
    expect(w.started).toEqual([0, 1, 2, 3]);
    // Finish out of order: progress still counts 1, 2, 3, …
    for (const i of [2, 0, 3, 1, 5, 4, 7, 6, 8]) {
      while (!w.gates.has(i)) await flush();
      w.gates.get(i)!.resolve();
      await flush();
    }
    await run;
    expect(w.maxInFlight).toBe(4);
    expect(w.started).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(progress).toEqual(Array.from({ length: 9 }, (_, i) => [i + 1, 9]));
  });

  it('on the first failure starts nothing new, awaits the in-flight items, and rethrows the first error', async () => {
    const items = Array.from({ length: 8 }, (_, i) => `i${i}`);
    const w = gatedWorker();
    const progress: number[] = [];
    let settled = false;
    const run = runPool(items, 4, w.worker, (d) => progress.push(d)).finally(() => { settled = true; });
    const caught = run.catch((e) => e);
    await flush();
    w.gates.get(1)!.reject(new Error('first'));
    await flush();
    w.gates.get(2)!.reject(new Error('second'));
    await flush();
    expect(settled).toBe(false); // 0 and 3 are still in flight
    w.gates.get(0)!.resolve();
    w.gates.get(3)!.resolve();
    const err = await caught;
    expect(err).toEqual(new Error('first'));
    expect(w.started).toEqual([0, 1, 2, 3]);
    expect(progress).toEqual([1, 2]);
  });

  it('an empty list resolves at once with no progress', async () => {
    const progress: number[] = [];
    await runPool([], 4, async () => { throw new Error('never'); }, (d) => progress.push(d));
    expect(progress).toEqual([]);
  });

  it('a concurrency of 1 runs strictly in order', async () => {
    const order: string[] = [];
    await runPool(['a', 'b', 'c'], 1, async (x) => { order.push(`start ${x}`); await flush(); order.push(`end ${x}`); });
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });
});
