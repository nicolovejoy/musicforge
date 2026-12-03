import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  GROUP_LOOKUP_MAX_ATTEMPTS,
  GROUP_LOOKUP_TIMEOUT_MS,
  GroupLookupFailedError,
  isGroupLookupFailure,
  runWithLookupRetry,
  shouldRetryLookup,
  withLookupTimeout,
} from './groupLookupLogic';
import { BandApiError } from './bandApiError';

afterEach(() => {
  vi.useRealTimers();
});

/** A promise that never settles — the shape of the reported hang: Firestore's
 *  `getDocs` on a device that lost the network mid-request. */
function neverSettles<T>(): Promise<T> {
  return new Promise<T>(() => {});
}

describe('shouldRetryLookup', () => {
  it('allows a second attempt after the first failure', () => {
    expect(shouldRetryLookup(1)).toBe(true);
  });

  it('gives up once both attempts are spent', () => {
    expect(shouldRetryLookup(GROUP_LOOKUP_MAX_ATTEMPTS)).toBe(false);
    expect(shouldRetryLookup(GROUP_LOOKUP_MAX_ATTEMPTS + 1)).toBe(false);
  });

  it('honours an explicit attempt budget', () => {
    expect(shouldRetryLookup(2, 3)).toBe(true);
    expect(shouldRetryLookup(3, 3)).toBe(false);
  });

  it('does not retry a 4xx BandApiError — the server already answered', () => {
    expect(shouldRetryLookup(1, GROUP_LOOKUP_MAX_ATTEMPTS, new BandApiError(409, 'Already a member of this band'))).toBe(false);
    expect(shouldRetryLookup(1, GROUP_LOOKUP_MAX_ATTEMPTS, new BandApiError(404, 'Band not found'))).toBe(false);
  });

  it('still retries a 5xx BandApiError — a server-side failure, not a bad request', () => {
    expect(shouldRetryLookup(1, GROUP_LOOKUP_MAX_ATTEMPTS, new BandApiError(500, 'Internal error'))).toBe(true);
  });

  it('retries a plain error with no BandApiError attached', () => {
    expect(shouldRetryLookup(1, GROUP_LOOKUP_MAX_ATTEMPTS, new Error('network blip'))).toBe(true);
  });
});

describe('withLookupTimeout', () => {
  it('rejects a request that never answers, at the timeout', async () => {
    vi.useFakeTimers();
    const settled = vi.fn();
    const promise = withLookupTimeout(neverSettles, GROUP_LOOKUP_TIMEOUT_MS).catch(settled);

    await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('passes a fast answer straight through', async () => {
    vi.useFakeTimers();
    await expect(withLookupTimeout(async () => 'band', GROUP_LOOKUP_TIMEOUT_MS)).resolves.toBe('band');
  });

  it('leaves no timer behind once the request answers', async () => {
    vi.useFakeTimers();
    await withLookupTimeout(async () => 'band', GROUP_LOOKUP_TIMEOUT_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('runWithLookupRetry', () => {
  it('makes a second attempt after the first one times out', async () => {
    vi.useFakeTimers();
    const op = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(neverSettles)
      .mockResolvedValueOnce('band');

    const promise = runWithLookupRetry(op);
    expect(op).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_TIMEOUT_MS);
    await expect(promise).resolves.toBe('band');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('retries a thrown error once, then succeeds', async () => {
    const op = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce('band');

    await expect(runWithLookupRetry(op)).resolves.toBe('band');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('fails with a network failure once both attempts are spent', async () => {
    vi.useFakeTimers();
    const op = vi.fn<() => Promise<string>>().mockImplementation(neverSettles);

    const promise = runWithLookupRetry(op);
    const caught = promise.catch((err) => err);

    await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_TIMEOUT_MS * GROUP_LOOKUP_MAX_ATTEMPTS);

    const err = await caught;
    expect(err).toBeInstanceOf(GroupLookupFailedError);
    expect(isGroupLookupFailure(err)).toBe(true);
    expect(err.kind).toBe('timeout');
    expect(err.attempts).toBe(GROUP_LOOKUP_MAX_ATTEMPTS);
    expect(op).toHaveBeenCalledTimes(GROUP_LOOKUP_MAX_ATTEMPTS);
  });

  it('keeps the underlying error as the reason when the request rejects', async () => {
    const reason = new Error('permission-denied');
    const op = vi.fn<() => Promise<string>>().mockRejectedValue(reason);

    const err = await runWithLookupRetry(op).catch((e) => e);
    expect(err).toBeInstanceOf(GroupLookupFailedError);
    expect(err.kind).toBe('error');
    expect(err.reason).toBe(reason);
  });

  // "No such band" is an answer, not a failure — it must not burn a retry and
  // must not reach the caller as a network failure.
  it('treats a resolved null as an answer, not something to retry', async () => {
    const op = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);

    await expect(runWithLookupRetry(op)).resolves.toBeNull();
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('is not confused by a plain Error thrown elsewhere', () => {
    expect(isGroupLookupFailure(new Error('Band not found'))).toBe(false);
    expect(isGroupLookupFailure(null)).toBe(false);
  });
});
