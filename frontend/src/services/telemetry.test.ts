import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  setTelemetrySink,
  trackEvent,
  trackPdfLoadFailed,
  trackPdfLoadRetried,
  trackPdfLoadOk,
  trackEngraveFallback,
  trackHeldCopyRefresh,
  trackLibraryFill,
  trackLibrarySkipped,
  reportPdfLoadOk,
  trackJoinLinkOpened,
  trackSigninStart,
  trackSigninDone,
  trackBandJoined,
} from './telemetry';
import { beginPdfLoadTiming, resetPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { setTelemetryTokenProvider } from './usageBeacon';

type Call = [string, Record<string, string | number>];

function captureSink(): Call[] {
  const calls: Call[] = [];
  setTelemetrySink((event, params) => { calls.push([event, params]); });
  return calls;
}

afterEach(() => {
  setTelemetrySink(null);
  resetPdfLoadTiming();
  // The #363 beacon tests stub PROD and spy on fetch; restore both so
  // later tests in this file (and the "outside a production build" one in
  // particular) see a clean environment regardless of run order.
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('trackEvent — fail-safe by construction', () => {
  beforeEach(() => setTelemetrySink(null));

  it('is a no-op when no sink is wired (e2e, emulator, unsupported browser)', () => {
    expect(() => trackEvent('pdf_load_failed', { title: 'x' })).not.toThrow();
  });

  it('never rethrows when the sink itself throws (ad blocker mid-call)', () => {
    setTelemetrySink(() => { throw new Error('blocked by client'); });
    expect(() => trackEvent('pdf_load_failed', { title: 'x' })).not.toThrow();
    expect(() => trackPdfLoadFailed({ title: 'x', stage: 'generate', kind: 'network', source: 'tap' })).not.toThrow();
    expect(() => trackPdfLoadRetried({ title: 'x', attempt: 1 })).not.toThrow();
  });

  it('drops undefined/null params instead of sending empty fields', () => {
    const calls = captureSink();
    trackEvent('e', { a: 1, b: undefined, c: null, d: 'keep' });
    expect(calls[0][1]).toEqual({ a: 1, d: 'keep' });
  });

  it('truncates long strings to GA4’s 100-char parameter limit', () => {
    const calls = captureSink();
    trackEvent('e', { title: 'x'.repeat(250) });
    expect((calls[0][1].title as string).length).toBe(100);
  });
});

describe('pdf_load_failed', () => {
  it('carries title, stage, kind, status, ms and source', () => {
    const calls = captureSink();
    trackPdfLoadFailed({
      title: 'Água de Beber', stage: 'generate', kind: 'http', status: 500, ms: 1234.7, source: 'tap',
    });
    expect(calls).toEqual([[
      'pdf_load_failed',
      { title: 'Água de Beber', stage: 'generate', kind: 'http', status: 500, ms: 1235, source: 'tap' },
    ]]);
  });

  it('omits status for a network/timeout failure rather than inventing 0', () => {
    const calls = captureSink();
    trackPdfLoadFailed({ title: 'Sunny', stage: 'generate', kind: 'timeout', ms: 20_000, source: 'prefetch' });
    expect(calls[0][1]).toEqual({
      title: 'Sunny', stage: 'generate', kind: 'timeout', ms: 20_000, source: 'prefetch',
    });
  });

  it('distinguishes the download stage from the generate stage', () => {
    const calls = captureSink();
    trackPdfLoadFailed({ title: 'Sunny', stage: 'download', kind: 'http', status: 403, ms: 12, source: 'tap' });
    expect(calls[0][1].stage).toBe('download');
    expect(calls[0][1].status).toBe(403);
  });

  it('carries no user identity', () => {
    const calls = captureSink();
    trackPdfLoadFailed({ title: 'Sunny', stage: 'generate', kind: 'http', status: 500, ms: 1, source: 'tap' });
    expect(Object.keys(calls[0][1]).sort()).toEqual(
      ['kind', 'ms', 'source', 'status', 'stage', 'title'].sort()
    );
  });

  it('also reaches the usage beacon (#363), stringifying status/ms, with source', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    trackPdfLoadFailed({
      title: 'Sunny', stage: 'generate', kind: 'http', status: 500, ms: 1234.7, source: 'follow',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      event: 'pdf_load_failed',
      songTitle: 'Sunny',
      stage: 'generate',
      kind: 'http',
      status: '500',
      ms: '1235',
      source: 'follow',
    });
    vi.unstubAllEnvs();
  });

  it('does not reach the beacon outside a production build', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    trackPdfLoadFailed({ title: 'Sunny', stage: 'generate', kind: 'network', source: 'tap' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('pdf_load_ok (success-path timing, docs/archive.md)', () => {
  const okEvent = {
    title: 'Blue in Green', source: 'follow' as const, cached: false,
    serverMs: 5120, generateMs: 5400, downloadMs: 800, renderMs: 2200, ms: 8400,
  };

  it('carries the stage durations, the backend cached flag and the source to GA4', () => {
    const calls = captureSink();
    trackPdfLoadOk(okEvent);
    expect(calls).toEqual([[
      'pdf_load_ok',
      {
        title: 'Blue in Green', source: 'follow', cached: 'false',
        server_ms: 5120, generate_ms: 5400, download_ms: 800, render_ms: 2200, ms: 8400,
      },
    ]]);
  });

  it('omits download/render when the open had no such stage (browse path, prefetch)', () => {
    const calls = captureSink();
    trackPdfLoadOk({ ...okEvent, source: 'prefetch', downloadMs: undefined, renderMs: undefined });
    expect(calls[0][1]).toEqual({
      title: 'Blue in Green', source: 'prefetch', cached: 'false',
      server_ms: 5120, generate_ms: 5400, ms: 8400,
    });
  });

  it('reaches the usage beacon with every numeric field stringified', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);
    captureSink();

    trackPdfLoadOk({ ...okEvent, cached: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({
      event: 'pdf_load_ok', songTitle: 'Blue in Green', source: 'follow', cached: 'true',
      serverMs: '5120', generateMs: '5400', downloadMs: '800', renderMs: '2200', ms: '8400',
    });
    vi.unstubAllGlobals();
  });

  it('reportPdfLoadOk takes the registry entry and emits exactly once', () => {
    const calls = captureSink();
    beginPdfLoadTiming('https://s3/x.pdf', {
      title: 'Sunny', source: 'tap', startedAt: 1000, generatedAt: 1300, cached: true, serverMs: 9,
    });
    reportPdfLoadOk('https://s3/x.pdf', { completedAt: 2000 });
    reportPdfLoadOk('https://s3/x.pdf', { completedAt: 2500 }); // react-pdf remount
    expect(calls).toEqual([[
      'pdf_load_ok',
      { title: 'Sunny', source: 'tap', cached: 'true', server_ms: 9, generate_ms: 300, render_ms: 700, ms: 1000 },
    ]]);
  });

  it('pdf_load_ok carries engravedHere only for an engraved open', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);
    const calls = captureSink();
    const timed = { title: 'Sunny', source: 'tap' as const, startedAt: 1000, generatedAt: 1300, cached: false, serverMs: 300 };
    beginPdfLoadTiming('blob:engraved', { ...timed, engravedHere: true });
    beginPdfLoadTiming('https://s3/server.pdf', timed);

    reportPdfLoadOk('blob:engraved', { completedAt: 2000 });
    reportPdfLoadOk('https://s3/server.pdf', { completedAt: 2000 });

    const bodies = fetchSpy.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));
    expect(bodies).toHaveLength(2);
    // A JSON boolean, which the server keeps as the boolean true.
    expect(bodies[0].engravedHere).toBe(true);
    expect('engravedHere' in bodies[1]).toBe(false);
    // Every other field as today on both rows; GA4 unchanged.
    const { engravedHere: _flag, ...rest } = bodies[0];
    void _flag;
    expect(rest).toEqual(bodies[1]);
    expect(calls[0]).toEqual(calls[1]);
    vi.unstubAllGlobals();
  });

  it('reportPdfLoadOk is silent for a URL that was never timed (cache hit, native render)', () => {
    const calls = captureSink();
    reportPdfLoadOk('blob:never-generated');
    expect(calls).toEqual([]);
  });

  it('reportPdfLoadOk with onlySource leaves another source\'s record for its own viewer', () => {
    const calls = captureSink();
    beginPdfLoadTiming('https://s3/same.pdf', {
      title: 'Sunny', source: 'tap', startedAt: 1000, generatedAt: 1300, cached: false, serverMs: 5000,
    });
    // The prefetch that raced this tap completes first — must not consume the tap's record.
    reportPdfLoadOk('https://s3/same.pdf', { rendered: false, onlySource: 'prefetch', completedAt: 1900 });
    expect(calls).toEqual([]);
    reportPdfLoadOk('https://s3/same.pdf', { completedAt: 2000 });
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({ source: 'tap', render_ms: 700, ms: 1000 });
  });
});

describe('engrave_fallback (render crumbs, #911)', () => {
  const beaconBodies = (fetchSpy: ReturnType<typeof vi.fn>) =>
    fetchSpy.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));

  it('reaches the usage beacon only, every field a string', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);
    const calls = captureSink();

    trackEngraveFallback({
      title: 'All of Me', reason: 'compile', exitCode: 1, logTail: 'a\nb', includeVersion: 'iv1', engineBuild: '0.2.0-mf2', source: 'prefetch', ms: 612.6,
    });

    expect(calls).toEqual([]);
    const [body] = beaconBodies(fetchSpy);
    expect(body).toMatchObject({
      event: 'engrave_fallback', songTitle: 'All of Me', reason: 'compile', exitCode: '1', logTail: 'a\nb',
      includeVersion: 'iv1', engineBuild: '0.2.0-mf2', source: 'prefetch', ms: '613',
    });
  });

  it('omits the fields a fallback did not have', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);

    trackEngraveFallback({ title: 'My Tune', reason: 'not-mirrored', engineBuild: '0.2.0-mf2', ms: 3 });

    const [body] = beaconBodies(fetchSpy);
    for (const field of ['exitCode', 'logTail', 'includeVersion', 'source']) expect(field in body).toBe(false);
    expect(body).toMatchObject({ event: 'engrave_fallback', songTitle: 'My Tune', reason: 'not-mirrored', ms: '3' });
  });
});

describe('library_fill and library_skipped (device library crumbs)', () => {
  const beaconBodies = (fetchSpy: ReturnType<typeof vi.fn>) =>
    fetchSpy.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));

  it('library_fill reaches the usage beacon only, every field a string, the Include flag only when true', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);
    const calls = captureSink();

    trackLibraryFill({ mode: 'fill', fetched: 841, changed: 0, restamped: 0, removed: 0, missing: 2, includeVersion: '8ad2254e26f7', includeFetched: true, ms: 19040 });
    trackLibraryFill({ mode: 'update', fetched: 1, changed: 1, restamped: 3, removed: 0, missing: 0, includeVersion: '8ad2254e26f7', includeFetched: false, ms: 900 });

    expect(calls).toEqual([]);
    const [first, second] = beaconBodies(fetchSpy);
    expect(first).toMatchObject({
      event: 'library_fill', mode: 'fill', fetched: '841', changed: '0', restamped: '0', removed: '0', missing: '2',
      includeVersion: '8ad2254e26f7', includeFetched: 'true', ms: '19040',
    });
    expect(second).toMatchObject({ event: 'library_fill', mode: 'update', fetched: '1', changed: '1', restamped: '3', ms: '900' });
    expect('includeFetched' in second).toBe(false);
    // Nothing that names a chart or a person is sent by the caller.
    for (const body of [first, second]) for (const field of ['songTitle', 'title', 'uid', 'email']) expect(field in body).toBe(false);
  });

  it('library_skipped sends the message and nothing about a chart', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);

    trackLibrarySkipped({ message: 'Failed to fetch' });

    const [body] = beaconBodies(fetchSpy);
    expect(body).toMatchObject({ event: 'library_skipped', message: 'Failed to fetch' });
    expect('songTitle' in body).toBe(false);
  });

  it('a failing fetch never surfaces', () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(() => trackLibraryFill({ mode: 'update', fetched: 1, changed: 0, restamped: 0, removed: 0, missing: 0, includeVersion: 'iv', includeFetched: false, ms: 1 })).not.toThrow();
    expect(() => trackLibrarySkipped({ message: 'x' })).not.toThrow();
  });
});

describe('held_copy_refresh (one beacon per held copy refresh pass)', () => {
  it('reaches the usage beacon only, with the fields it was given and nothing about a chart', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchSpy);
    const calls = captureSink();

    trackHeldCopyRefresh({ refreshed: '2', failed: '1', changed: '0', edited: '0', untagged: '0', notReady: '0', open: '0', stopped: 'throttled' });

    expect(calls).toEqual([]);
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ event: 'held_copy_refresh', refreshed: '2', failed: '1', stopped: 'throttled' });
    for (const field of ['songTitle', 'title', 'fileId', 'chartId', 'uid', 'email']) expect(field in body).toBe(false);
  });

  it('a failing fetch never surfaces', () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(() => trackHeldCopyRefresh({ refreshed: '0' })).not.toThrow();
  });
});

describe('pdf_load_retried', () => {
  it('reports the attempt number and the status that caused it', () => {
    const calls = captureSink();
    trackPdfLoadRetried({ title: 'Sunny', status: 500, attempt: 1 });
    expect(calls).toEqual([['pdf_load_retried', { title: 'Sunny', status: 500, attempt: 1 }]]);
  });

  it('omits status when the attempt died before an HTTP response', () => {
    const calls = captureSink();
    trackPdfLoadRetried({ title: 'Sunny', attempt: 1 });
    expect(calls[0][1]).toEqual({ title: 'Sunny', attempt: 1 });
  });

  it('also reaches the usage beacon (#363), stringifying status/attempt', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    trackPdfLoadRetried({ title: 'Sunny', status: 500, attempt: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      event: 'pdf_load_retried', songTitle: 'Sunny', status: '500', attempt: '1',
    });
    vi.unstubAllEnvs();
  });
});

describe('acquisition funnel (camp-sharing spec 2026-08-12)', () => {
  // These names are what the usage GA4 queries key on — a rename here
  // silently orphans the collected data, so each one is pinned exactly.

  it('join_link_opened carries the band code', () => {
    const calls = captureSink();
    trackJoinLinkOpened('blue-tale-voicing');
    expect(calls).toEqual([['join_link_opened', { code: 'blue-tale-voicing' }]]);
  });

  it('signin_start / signin_done carry the provider', () => {
    const calls = captureSink();
    trackSigninStart('apple');
    trackSigninDone('apple');
    trackSigninStart('google');
    trackSigninStart('email');
    expect(calls).toEqual([
      ['signin_start', { provider: 'apple' }],
      ['signin_done', { provider: 'apple' }],
      ['signin_start', { provider: 'google' }],
      ['signin_start', { provider: 'email' }],
    ]);
  });

  it('signin_done also reaches the usage beacon with the provider (#815)', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    const calls = captureSink();
    trackSigninDone('google');
    expect(calls).toEqual([['signin_done', { provider: 'google' }]]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ event: 'signin_done', provider: 'google' });
  });

  it('signin_done rides the same token path as every activity beacon, so the row joins on the verified uid (#815)', async () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    setTelemetryTokenProvider(async () => 'id-token');
    try {
      trackSigninDone('apple');
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      const init = fetchSpy.mock.calls[0][1] as RequestInit;
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer id-token');
    } finally {
      setTelemetryTokenProvider(null);
    }
  });

  it('signin_start stays GA4-only: a start without a done is the GA4 signal (#815)', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    const calls = captureSink();
    trackSigninStart('google');
    expect(calls).toEqual([['signin_start', { provider: 'google' }]]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('band_joined carries the band code', () => {
    const calls = captureSink();
    trackBandJoined('blue-tale-voicing');
    expect(calls).toEqual([['band_joined', { code: 'blue-tale-voicing' }]]);
  });

  it('never throws when the sink throws — funnel reporting must not break the funnel', () => {
    setTelemetrySink(() => { throw new Error('blocked by client'); });
    expect(() => {
      trackJoinLinkOpened('x');
      trackSigninStart('apple');
      trackSigninDone('apple');
      trackBandJoined('x');
    }).not.toThrow();
  });
});

describe('setTelemetrySink', () => {
  it('can be cleared, and stops delivering after that', () => {
    const calls = captureSink();
    trackEvent('a');
    setTelemetrySink(null);
    trackEvent('b');
    expect(calls.map(c => c[0])).toEqual(['a']);
  });

  it('replaces rather than stacks sinks', () => {
    const first = vi.fn();
    const second = vi.fn();
    setTelemetrySink(first);
    setTelemetrySink(second);
    trackEvent('a');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
