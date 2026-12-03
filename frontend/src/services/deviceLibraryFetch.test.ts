import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCore, fetchForm, fetchIncludeZip, fetchLibraryFile } from './deviceLibraryFetch';
import { coreUrl, formUrl, includeZipUrl } from '@/utils/deviceLibraryLogic';
import { parseCoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';

const answer = (status: number, body = '') => new Response(body, { status });

describe('fetchLibraryFile', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('answers null for 403 and for 404', async () => {
    for (const status of [403, 404]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(status, '<Error>AccessDenied</Error>')));
      expect(await fetchLibraryFile('https://bucket.test/a.ly')).toBeNull();
    }
  });
  it('throws for 500', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(500)));
    await expect(fetchLibraryFile('https://bucket.test/a.ly')).rejects.toThrow('HTTP 500');
  });
  it('returns the body\'s bytes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([0, 255, 7, 128]), { status: 200 })));
    expect(Array.from((await fetchLibraryFile('https://bucket.test/a.ly'))!)).toEqual([0, 255, 7, 128]);
  });
  it('asks with GET', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(200, 'x'));
    vi.stubGlobal('fetch', fetchMock);
    await fetchLibraryFile('https://bucket.test/a.ly');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://bucket.test/a.ly');
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it('ends a request that does not answer within the deadline', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })));
      const pending = fetchLibraryFile('https://bucket.test/a.ly');
      const settled = expect(pending).rejects.toThrow('aborted');
      await vi.advanceTimersByTimeAsync(30_000);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });
  it('stops when the caller\'s signal aborts', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const controller = new AbortController();
    const pending = fetchLibraryFile('https://bucket.test/a.ly', controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('aborted');
  });
});

describe('the bucket fetchers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ask for a Core and an Include zip at their bucket paths', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => answer(200, 'x'));
    vi.stubGlobal('fetch', fetchMock);
    await fetchCore('a'.repeat(64));
    await fetchIncludeZip('b'.repeat(12));
    expect(fetchMock.mock.calls[0][0]).toBe(coreUrl('a'.repeat(64)));
    expect(fetchMock.mock.calls[1][0]).toBe(includeZipUrl('b'.repeat(12)));
  });
});

describe('fetchForm', () => {
  afterEach(() => vi.unstubAllGlobals());
  const SHA = 'b'.repeat(64);

  it('asks for the form at its bucket path and returns the parsed form', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => answer(200, JSON.stringify(canthelp)));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchForm(SHA)).toEqual(parseCoreForm(canthelp));
    expect(fetchMock.mock.calls[0][0]).toBe(formUrl(SHA));
  });
  it('answers null for 403 and for 404', async () => {
    for (const status of [403, 404]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(status, '<Error>AccessDenied</Error>')));
      expect(await fetchForm(SHA)).toBeNull();
    }
  });
  it('answers null for a body that is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(200, '<html>not json</html>')));
    expect(await fetchForm(SHA)).toBeNull();
  });
  it('answers null for a JSON body that is not a form', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(200, JSON.stringify({ schema: 1, title: 'x' }))));
    expect(await fetchForm(SHA)).toBeNull();
  });
  it('rejects on a 500', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(500)));
    await expect(fetchForm(SHA)).rejects.toThrow('HTTP 500');
  });
});
