/** Drive reads and writes (an import, the mirror sync) kept in flight at once. */
export const IMPORT_WRITE_CONCURRENCY = 4;

/**
 * Run `worker` over `items` with at most `concurrency` calls in flight.
 *
 * Items start in order. `onDone(done, total)` is called once per item that
 * completes, `done` counting completions (1, 2, 3, …), never an item's index.
 * On the first failure no new item starts; the ones already in flight are
 * awaited (their completions still reported), then the first error is
 * rethrown. A worker runs synchronously up to its first await when it starts,
 * so anything it claims before then is claimed in item order.
 */
export async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  onDone?: (done: number, total: number) => void,
): Promise<void> {
  const total = items.length;
  const width = Math.max(1, Math.min(Math.floor(concurrency) || 1, total));
  let next = 0;
  let done = 0;
  let failed = false;
  let firstError: unknown;

  const runner = async () => {
    while (!failed && next < total) {
      const index = next++;
      try {
        await worker(items[index], index);
        onDone?.(++done, total);
      } catch (err) {
        if (!failed) { failed = true; firstError = err; }
      }
    }
  };

  await Promise.all(Array.from({ length: total === 0 ? 0 : width }, runner));
  if (failed) throw firstError;
}
