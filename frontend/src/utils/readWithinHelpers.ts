// #1035: a read that can be given up on. No React, nothing about Drive: the
// read is handed a signal of its own, which aborts when the caller's signal
// aborts or when the time limit passes, so a fetch behind it is closed. The
// promise settles at that moment whether or not the read ever does: a token
// refresh or a retry wait that takes no signal cannot hold the caller.

/** The caller's signal aborted while the read was out. */
export class ReadAbortedError extends Error {
  constructor() {
    super('Read aborted');
    this.name = 'ReadAbortedError';
  }
}

/** The read did not settle within its time limit. */
export class ReadTimedOutError extends Error {
  constructor() {
    super('Read timed out');
    this.name = 'ReadTimedOutError';
  }
}

export interface ReadWithinOptions {
  /** Ends the read when it aborts. A signal already aborted starts no read. */
  signal?: AbortSignal;
  /** Ends the read after this long. Absent: no time limit. */
  timeoutMs?: number;
}

export function readWithin<T>(read: (signal: AbortSignal) => Promise<T>, { signal, timeoutMs }: ReadWithinOptions = {}): Promise<T> {
  if (signal?.aborted) return Promise.reject(new ReadAbortedError());
  const own = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const giveUp = (error: Error) => {
      done();
      own.abort();
      reject(error);
    };
    function onAbort() { giveUp(new ReadAbortedError()); }
    signal?.addEventListener('abort', onAbort);
    if (timeoutMs !== undefined) timer = setTimeout(() => giveUp(new ReadTimedOutError()), timeoutMs);
    // A read given up on may still reject later (its fetch was aborted): the
    // handlers below take that, and settling a settled promise does nothing.
    new Promise<T>((started) => started(read(own.signal))).then(
      (value) => { done(); resolve(value); },
      (error) => { done(); reject(error); },
    );
  });
}
