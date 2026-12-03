// #1035: a read that can be given up on. The caller's signal ends it, and so
// does a time limit; either way the read's own signal aborts, so a fetch
// behind it is closed.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReadAbortedError, ReadTimedOutError, readWithin } from './readWithinHelpers';

const never = <T,>() => new Promise<T>(() => {});

afterEach(() => { vi.useRealTimers(); });

describe('readWithin', () => {
  it('answers what the read answers, and leaves the read signal alone', async () => {
    let seen: AbortSignal | undefined;
    const out = await readWithin(async (signal) => { seen = signal; return 'bytes'; }, { timeoutMs: 1000 });

    expect(out).toBe('bytes');
    expect(seen!.aborted).toBe(false);
  });

  it('rejects with the read’s own error', async () => {
    await expect(readWithin(async () => { throw new Error('Drive said no'); }, { timeoutMs: 1000 })).rejects.toThrow('Drive said no');
  });

  it('a read that never settles ends when the caller’s signal aborts, and its own signal aborts with it', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const run = readWithin((signal) => { seen = signal; return never<string>(); }, { signal: controller.signal, timeoutMs: 1000 });

    controller.abort();

    await expect(run).rejects.toBeInstanceOf(ReadAbortedError);
    expect(seen!.aborted).toBe(true);
  });

  it('a signal already aborted starts no read', async () => {
    const controller = new AbortController();
    controller.abort();
    const read = vi.fn(async () => 'bytes');

    await expect(readWithin(read, { signal: controller.signal, timeoutMs: 1000 })).rejects.toBeInstanceOf(ReadAbortedError);
    expect(read).not.toHaveBeenCalled();
  });

  it('a read that never settles ends by itself at the time limit, and its own signal aborts', async () => {
    vi.useFakeTimers();
    let seen: AbortSignal | undefined;
    const run = readWithin((signal) => { seen = signal; return never<string>(); }, { timeoutMs: 5_000 });
    const settled = vi.fn();
    run.catch(settled);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls[0][0]).toBeInstanceOf(ReadTimedOutError);
    expect(seen!.aborted).toBe(true);
  });

  it('with no time limit only the caller’s signal ends it', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const run = readWithin(() => never<string>(), { signal: controller.signal });
    const settled = vi.fn();
    run.catch(settled);

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(settled).not.toHaveBeenCalled();
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(settled.mock.calls[0][0]).toBeInstanceOf(ReadAbortedError);
  });

  it('a read that settles leaves no timer and no listener behind', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');

    await readWithin(async () => 'bytes', { signal: controller.signal, timeoutMs: 5_000 });

    expect(vi.getTimerCount()).toBe(0);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('a read that rejects after it was given up on is not an unhandled rejection', async () => {
    const controller = new AbortController();
    let fail!: (error: unknown) => void;
    const run = readWithin(() => new Promise<string>((_resolve, reject) => { fail = reject; }), { signal: controller.signal, timeoutMs: 1000 });
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(ReadAbortedError);

    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    fail(new Error('aborted fetch'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
  });
});
