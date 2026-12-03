// The one-tap download tries the public bucket with a plain fetch, then the
// signed route; one 60 s deadline over all of it; any failure throws for the
// picker.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ getReleaseZipUrl: vi.fn() }));
vi.mock('./api', () => ({ api: { getReleaseZipUrl: h.getReleaseZipUrl } }));

import { downloadReleaseZip, RELEASE_DOWNLOAD_TIMEOUT_MS } from './releaseDownload';

const PUBLIC = 'https://musicforge-bundles.s3.amazonaws.com/bundle-12.musicforge.zip';
const SIGNED = 'https://musicforge-pdfs.s3.amazonaws.com/bundles/bundle-12.musicforge.zip?X-Amz-Signature=abc';
const ZIP = [80, 75, 3, 4];
let fetchMock: ReturnType<typeof vi.fn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const hangUntilAborted = (_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});

describe('downloadReleaseZip', () => {
  it('fetches the public bucket with no credentials or auth header, and never asks the backend', async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(ZIP)));
    const bytes = await downloadReleaseZip('bundle-12');
    expect(Array.from(bytes)).toEqual(ZIP);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(PUBLIC);
    expect(Object.keys(init)).toEqual(['signal']);
    expect(h.getReleaseZipUrl).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('a tag that is not bundle-n is refused before any request', async () => {
    for (const tag of ['bundle-1/../x', 'bundle-01', 'bundle-1234567', '']) {
      await expect(downloadReleaseZip(tag)).rejects.toThrow('Not a library release tag');
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.getReleaseZipUrl).not.toHaveBeenCalled();
  });

  it('a bucket refusal (403 for a missing zip) falls back to the signed route', async () => {
    fetchMock.mockResolvedValueOnce(new Response('AccessDenied', { status: 403 }));
    h.getReleaseZipUrl.mockResolvedValueOnce(SIGNED);
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(ZIP)));
    const bytes = await downloadReleaseZip('bundle-12');
    expect(Array.from(bytes)).toEqual(ZIP);
    expect(h.getReleaseZipUrl).toHaveBeenCalledWith('bundle-12', expect.any(AbortSignal));
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([PUBLIC, SIGNED]);
    expect(Object.keys(fetchMock.mock.calls[1][1])).toEqual(['signal']);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][0])).toContain('Release zip download refused: 403');
  });

  it('a bucket network or CORS failure falls back', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    h.getReleaseZipUrl.mockResolvedValueOnce(SIGNED);
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(ZIP)));
    expect(Array.from(await downloadReleaseZip('bundle-12'))).toEqual(ZIP);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][0])).toContain('Failed to fetch');
  });

  it('when the route refuses too, the error names both reasons', async () => {
    fetchMock.mockResolvedValueOnce(new Response('AccessDenied', { status: 403 }));
    h.getReleaseZipUrl.mockRejectedValueOnce(new Error('Release zip URL refused: 404'));
    await expect(downloadReleaseZip('bundle-12')).rejects.toThrow(
      'Release zip download failed: bucket: Release zip download refused: 403; signed route: Release zip URL refused: 404',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('when the signed download is refused, the error carries the status and never the signed URL', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    h.getReleaseZipUrl.mockResolvedValueOnce(SIGNED);
    fetchMock.mockResolvedValueOnce(new Response('denied', { status: 403 }));
    const err = await downloadReleaseZip('bundle-12').catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('signed route: Release zip download refused: 403');
    expect((err as Error).message).not.toContain('X-Amz');
  });

  it('a hung bucket download is aborted at the deadline and the route is not asked', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(hangUntilAborted);
    const pending = downloadReleaseZip('bundle-12');
    const settled = expect(pending).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(RELEASE_DOWNLOAD_TIMEOUT_MS);
    await settled;
    expect(h.getReleaseZipUrl).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('a hung signed download is aborted at the same deadline', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(new Response('AccessDenied', { status: 403 }));
    h.getReleaseZipUrl.mockResolvedValueOnce(SIGNED);
    fetchMock.mockImplementationOnce(hangUntilAborted);
    const pending = downloadReleaseZip('bundle-12');
    const settled = expect(pending).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(RELEASE_DOWNLOAD_TIMEOUT_MS);
    await settled;
  });
});
