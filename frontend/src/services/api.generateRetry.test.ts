import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { auth } from '../firebase';
import { setTelemetrySink } from './telemetry';
import { failureKindOf, failureStatusOf, isPdfLoadError } from '@/utils/pdfRetryLogic';
import { resetPdfLoadTiming, takePdfLoadTiming } from '@/utils/pdfLoadTiming';

// A transient backend 500 (cold-cache compile race) made a song fail to open
// once in prod; a manual retry worked. This pins the wiring of the retry /
// timeout / telemetry policy at the single generate chokepoint. The policy
// itself is unit-tested in utils/pdfRetryLogic.test.ts.

vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

type Call = [string, Record<string, string | number>];

function captureTelemetry(): Call[] {
  const calls: Call[] = [];
  setTelemetrySink((event, params) => { calls.push([event, params]); });
  return calls;
}

const ok = () => ({
  ok: true,
  status: 200,
  json: async () => ({ url: 'https://s3/x.pdf', cached: false, generation_time_ms: 12 }),
});

const httpError = (status: number, body: Record<string, unknown> = {}) => ({
  ok: false,
  status,
  json: async () => body,
});

const gen = () => api.generatePDF('Sunny', 'am', 'C', 'treble');

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setTelemetrySink(null);
  resetPdfLoadTiming();
});

/**
 * Drive a generate call to completion, advancing past any retry backoff.
 * The outcome is captured as a thunk so the promise is handled immediately —
 * otherwise the rejection is "unhandled" for the duration of the timer
 * advance and Vitest fails the run on it.
 */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const captured = promise.then(
    (value): (() => T) => () => value,
    (err: unknown): (() => T) => () => { throw err; },
  );
  await vi.advanceTimersByTimeAsync(120_000);
  return (await captured)();
}

describe('api.generatePDF — retry policy', () => {
  it('retries a 500 exactly once and succeeds on the second attempt', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpError(500, { error: 'compile race' }))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    const result = await settle(gen());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.url).toBe('https://s3/x.pdf');
    expect(telemetry).toEqual([
      ['pdf_load_retried', { title: 'Sunny', status: 500, attempt: 1 }],
    ]);
  });

  it('gives up after ONE retry when the 500 persists', async () => {
    const fetchMock = vi.fn().mockResolvedValue(httpError(503, { error: 'still down' }));
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    await expect(settle(gen())).rejects.toThrow('still down');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(telemetry.map(c => c[0])).toEqual(['pdf_load_retried', 'pdf_load_failed']);
    expect(telemetry[1][1]).toMatchObject({ title: 'Sunny', stage: 'generate', status: 503, source: 'tap' });
  });

  it('NEVER retries a 400 — the same request would be rejected the same way', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      httpError(400, { error: 'Unknown param', details: 'alternateChords' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    await expect(settle(gen())).rejects.toThrow(/Unknown param\nalternateChords/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(telemetry.map(c => c[0])).toEqual(['pdf_load_failed']);
    expect(telemetry[0][1].status).toBe(400);
  });

  it('never retries a 404 either', async () => {
    const fetchMock = vi.fn().mockResolvedValue(httpError(404, { error: 'no such song' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(settle(gen())).rejects.toThrow('no such song');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a network error and succeeds on the second attempt', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    await settle(gen());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    // No status for a request that never got an HTTP response.
    expect(telemetry).toEqual([['pdf_load_retried', { title: 'Sunny', attempt: 1 }]]);
  });

  it('waits ~1s before retrying rather than hammering immediately', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpError(500))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);

    const promise = gen();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle(promise);
  });

  it('does not retry a success (no wasted calls on the happy path)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    await settle(gen());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(telemetry).toEqual([]);
  });
});

describe('api.generatePDF: a 401 while signed in', () => {
  const signIn = () => {
    const getIdToken = vi.fn(async (forceRefresh?: boolean) => (forceRefresh ? 'fresh' : 'held'));
    (auth as { currentUser: unknown }).currentUser = { getIdToken };
    return getIdToken;
  };
  const authorization = (call: unknown[]) =>
    ((call[1] as RequestInit).headers as Record<string, string>).Authorization;

  afterEach(() => {
    (auth as { currentUser: unknown }).currentUser = null;
  });

  it('sends the token it holds, and after a 401 tries once more with a new one', async () => {
    const getIdToken = signIn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpError(401, { error: 'Authentication required' }))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    const result = await settle(gen());

    expect(result.url).toBe('https://s3/x.pdf');
    expect(fetchMock.mock.calls.map(authorization)).toEqual(['Bearer held', 'Bearer fresh']);
    expect(getIdToken.mock.calls).toEqual([[false], [true]]);
    expect(telemetry).toEqual([['pdf_load_retried', { title: 'Sunny', status: 401, attempt: 1 }]]);
  });

  it('retries at once, with no backoff', async () => {
    signIn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpError(401))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);

    const promise = gen();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle(promise);
  });

  it('a second 401 is final and carries its status', async () => {
    signIn();
    const fetchMock = vi.fn().mockResolvedValue(httpError(401, { error: 'Authentication required' }));
    vi.stubGlobal('fetch', fetchMock);

    const err = await settle(gen()).catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(failureStatusOf(err)).toBe(401);
    expect(failureKindOf(err)).toBe('client');
  });

  it('signed out, a 401 is not retried', async () => {
    const fetchMock = vi.fn().mockResolvedValue(httpError(401, { error: 'Authentication required' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(settle(gen())).rejects.toThrow('Authentication required');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('api.generatePDF — timeout', () => {
  /** A fetch that never answers but honors the abort signal. */
  const hangingFetch = () => vi.fn().mockImplementation((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('The operation was aborted')));
    }),
  );

  it('aborts after 20s, retries once, then fails as a timeout', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const telemetry = captureTelemetry();

    const promise = gen();
    const assertion = expect(promise).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    await assertion;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(telemetry.map(c => c[0])).toEqual(['pdf_load_retried', 'pdf_load_failed']);
    // A timeout has no HTTP status — the event must not invent one.
    expect(telemetry[1][1]).not.toHaveProperty('status');
    expect(telemetry[1][1].ms).toBeGreaterThanOrEqual(40_000);
  });

  it('a request that answers in time is never aborted', async () => {
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) =>
      new Promise(resolve => { setTimeout(() => resolve(ok()), 5_000); void init; }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await settle(gen());
    expect(result.cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('api.generatePDF — thrown error carries its classification', () => {
  it('a 5xx failure is classified server and marked already-reported', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(500, { error: 'boom' })));
    captureTelemetry();

    const err = await settle(gen()).catch((e: unknown) => e);
    expect(isPdfLoadError(err)).toBe(true);
    expect(failureKindOf(err)).toBe('server');
    expect(failureStatusOf(err)).toBe(500);
    expect((err as { pdfLoad: { reported: boolean; stage: string } }).pdfLoad)
      .toMatchObject({ reported: true, stage: 'generate' });
  });

  it('a 400 failure is classified client', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(400, { error: 'nope' })));
    const err = await settle(gen()).catch((e: unknown) => e);
    expect(failureKindOf(err)).toBe('client');
  });

  it('a 404 failure is classified missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(404, { error: 'nope' })));
    const err = await settle(gen()).catch((e: unknown) => e);
    expect(failureKindOf(err)).toBe('missing');
  });

  it('a network failure is classified network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await settle(gen()).catch((e: unknown) => e);
    expect(failureKindOf(err)).toBe('network');
    expect(failureStatusOf(err)).toBeUndefined();
  });
});

describe('api.generatePDF — telemetry source', () => {
  it('marks a prefetch failure as prefetch, not as a chart the user tapped', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(500)));
    const telemetry = captureTelemetry();

    await expect(settle(api.generatePDF(
      'Sunny', 'am', 'C', 'treble', undefined, 0, undefined, undefined, { source: 'prefetch' },
    ))).rejects.toThrow();

    const failed = telemetry.find(c => c[0] === 'pdf_load_failed')!;
    expect(failed[1].source).toBe('prefetch');
  });

  it('defaults to tap when no context is given', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(500)));
    const telemetry = captureTelemetry();
    await expect(settle(gen())).rejects.toThrow();
    expect(telemetry.find(c => c[0] === 'pdf_load_failed')![1].source).toBe('tap');
  });

  it('telemetry never breaks a request when the sink throws', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(httpError(500))
      .mockResolvedValueOnce(ok()));
    setTelemetrySink(() => { throw new Error('blocked'); });

    await expect(settle(gen())).resolves.toMatchObject({ url: 'https://s3/x.pdf' });
  });
});

describe('api.generatePDF — success-path timing entry (docs/archive.md)', () => {
  it('records the open under the returned URL with the backend flags and the source', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok()));

    await settle(api.generatePDF('Sunny', 'am', 'C', 'treble', undefined, 0, undefined, null, { source: 'follow' }));

    const rec = takePdfLoadTiming('https://s3/x.pdf');
    expect(rec).toMatchObject({ title: 'Sunny', source: 'follow', cached: false, serverMs: 12 });
    expect(rec!.generatedAt).toBeGreaterThanOrEqual(rec!.startedAt);
    expect(rec!.downloadedAt).toBeUndefined();
  });

  it('defaults the source to tap', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok()));
    await settle(gen());
    expect(takePdfLoadTiming('https://s3/x.pdf')?.source).toBe('tap');
  });

  it('a retried success still starts its clock at the ORIGINAL attempt', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(httpError(500))
      .mockResolvedValueOnce(ok()));
    const before = Date.now();

    await settle(gen());

    const rec = takePdfLoadTiming('https://s3/x.pdf')!;
    expect(rec.startedAt).toBeGreaterThanOrEqual(before);
    // The 1s retry back-off is inside the generate wall time.
    expect(rec.generatedAt - rec.startedAt).toBeGreaterThanOrEqual(1_000);
  });

  it('records nothing for a failed open', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(400)));
    await settle(gen()).catch(() => undefined);
    expect(takePdfLoadTiming('https://s3/x.pdf')).toBeUndefined();
  });
});
