import { describe, it, expect, vi, afterEach } from 'vitest';
import { downloadPdfBlob } from './pdfDownload';
import { setTelemetrySink } from './telemetry';
import { failureKindOf, failureStatusOf, isPdfLoadError, needsTelemetry } from '@/utils/pdfRetryLogic';
import { beginPdfLoadTiming, resetPdfLoadTiming, takePdfLoadTiming } from '@/utils/pdfLoadTiming';

type Call = [string, Record<string, string | number>];

function captureTelemetry(): Call[] {
  const calls: Call[] = [];
  setTelemetrySink((event, params) => { calls.push([event, params]); });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setTelemetrySink(null);
  resetPdfLoadTiming();
});

const timed = (url: string) =>
  beginPdfLoadTiming(url, { title: 'Sunny', source: 'tap', startedAt: 1, generatedAt: 2, cached: true, serverMs: 1 });

describe('downloadPdfBlob', () => {
  it('returns the blob on a 200', async () => {
    const body = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => body }));
    const telemetry = captureTelemetry();

    await expect(downloadPdfBlob('https://s3/x.pdf', { title: 'Sunny', source: 'tap' }))
      .resolves.toBe(body);
    expect(telemetry).toEqual([]);
  });

  it('an expired presigned URL (403) is a failure, not a cacheable blob', async () => {
    const errorDoc = new Blob(['<Error>AccessDenied</Error>'], { type: 'application/xml' });
    const blobFn = vi.fn().mockResolvedValue(errorDoc);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: blobFn }));
    const telemetry = captureTelemetry();

    const err = await downloadPdfBlob('https://s3/x.pdf', { title: 'Sunny', source: 'tap' })
      .catch((e: unknown) => e);

    // The body is never even read — nothing can reach the cache.
    expect(blobFn).not.toHaveBeenCalled();
    expect(isPdfLoadError(err)).toBe(true);
    expect(failureStatusOf(err)).toBe(403);
    expect(failureKindOf(err)).toBe('client');
    expect((err as { pdfLoad: { stage: string } }).pdfLoad.stage).toBe('download');
    expect(telemetry).toEqual([[
      'pdf_load_failed',
      expect.objectContaining({ title: 'Sunny', stage: 'download', status: 403, source: 'tap' }),
    ]]);
  });

  it('marks the failure reported so the caller does not double-count it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, blob: async () => new Blob() }));
    captureTelemetry();
    const err = await downloadPdfBlob('u', { title: 'X', source: 'prefetch' }).catch((e: unknown) => e);
    expect(needsTelemetry(err)).toBe(false);
  });

  it('classifies a 500 from the CDN as a server failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, blob: async () => new Blob() }));
    captureTelemetry();
    const err = await downloadPdfBlob('u', { title: 'X', source: 'tap' }).catch((e: unknown) => e);
    expect(failureKindOf(err)).toBe('server');
  });

  it('attributes a prefetch download failure to the prefetch source', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: async () => new Blob() }));
    const telemetry = captureTelemetry();
    await downloadPdfBlob('u', { title: 'X', source: 'prefetch' }).catch(() => undefined);
    expect(telemetry[0][1].source).toBe('prefetch');
  });

  it('measures elapsed time from the start of the open attempt', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: async () => new Blob() }));
    const telemetry = captureTelemetry();
    await downloadPdfBlob('u', { title: 'X', source: 'tap', startedAt: Date.now() - 5_000 })
      .catch(() => undefined);
    expect(telemetry[0][1].ms as number).toBeGreaterThanOrEqual(5_000);
  });

  it('lets a network error propagate untouched (the caller reports it)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const telemetry = captureTelemetry();
    const err = await downloadPdfBlob('u', { title: 'X', source: 'tap' }).catch((e: unknown) => e);
    expect(isPdfLoadError(err)).toBe(false);
    expect(needsTelemetry(err)).toBe(true);
    expect(telemetry).toEqual([]);
  });
});

describe('downloadPdfBlob — success-path timing stamp', () => {
  it('stamps downloadedAt on the open\'s timing entry after the body is read', async () => {
    const body = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => body }));
    timed('https://s3/x.pdf');

    await downloadPdfBlob('https://s3/x.pdf', { title: 'Sunny', source: 'tap' });

    const rec = takePdfLoadTiming('https://s3/x.pdf');
    expect(rec?.downloadedAt).toBeTypeOf('number');
  });

  it('does not stamp a failed download', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: async () => new Blob() }));
    timed('https://s3/x.pdf');

    await downloadPdfBlob('https://s3/x.pdf', { title: 'Sunny', source: 'tap' }).catch(() => undefined);

    expect(takePdfLoadTiming('https://s3/x.pdf')?.downloadedAt).toBeUndefined();
  });

  it('is harmless for a URL that was never timed', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => body }));
    await expect(downloadPdfBlob('https://s3/untimed.pdf', { title: 'Sunny', source: 'tap' })).resolves.toBe(body);
  });
});
