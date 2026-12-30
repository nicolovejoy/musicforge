import { describe, it, expect, vi } from 'vitest';
import { createDriveClient } from './driveClient';
import { DriveError, isDriveRateLimit } from './driveTypes';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('createDriveClient', () => {
  it('lists files with the query, fields and bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ files: [{ id: '1', name: 'a' }] }));
    const client = createDriveClient(async () => 'tok', fetchMock as unknown as typeof fetch);
    const files = await client.list("'F' in parents");
    expect(files).toEqual([{ id: '1', name: 'a' }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('https://www.googleapis.com/drive/v3/files?');
    expect(String(url)).toContain(encodeURIComponent("'F' in parents"));
    expect(String(url)).toContain('fields=');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('retries once with a refreshed token on 401 then succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'x' } }, 401))
      .mockResolvedValueOnce(jsonResponse({ files: [] }));
    const getToken = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const client = createDriveClient(getToken, fetchMock as unknown as typeof fetch);
    await client.list('q');
    expect(getToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws DriveError(unauthorized) when the retry also 401s', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 401));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    await expect(client.list('q')).rejects.toMatchObject({ name: 'DriveError', kind: 'unauthorized' });
  });

  it('getMeta reads one file by id, with the listing fields and trashed', async () => {
    const meta = { id: 'a b', name: 'n', modifiedTime: 't', trashed: false, appProperties: { mfSha256: 'h' } };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(meta));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    expect(await client.getMeta('a b')).toEqual(meta);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://www.googleapis.com/drive/v3/files/a%20b?fields=id,name,mimeType,appProperties,modifiedTime,createdTime,size,trashed');
    expect((init as RequestInit).method).toBe('GET');
  });

  it('getMeta of a file that is gone is not_found', async () => {
    const client = createDriveClient(async () => 't', vi.fn().mockResolvedValue(jsonResponse({}, 404)) as unknown as typeof fetch);
    await expect(client.getMeta('x')).rejects.toMatchObject({ kind: 'not_found', status: 404 });
  });

  it('maps 404 to not_found and 403 to quota', async () => {
    const c404 = createDriveClient(async () => 't', vi.fn().mockResolvedValue(jsonResponse({}, 404)) as unknown as typeof fetch);
    await expect(c404.getText('x')).rejects.toMatchObject({ kind: 'not_found' });
    const c403 = createDriveClient(async () => 't', vi.fn().mockResolvedValue(jsonResponse({}, 403)) as unknown as typeof fetch);
    await expect(c403.getText('x')).rejects.toMatchObject({ kind: 'quota' });
  });

  it('creates a file via multipart upload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'new', name: 'x.chart' }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    const meta = await client.createFile({ name: 'x.chart', parents: ['F'], appProperties: { mfKind: 'chart' } }, 'body', 'text/plain');
    expect(meta.id).toBe('new');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/upload/drive/v3/files?uploadType=multipart');
    expect((init as RequestInit).method).toBe('POST');
    expect(((init as RequestInit).headers as Record<string, string>)['Content-Type']).toContain('multipart/related');
  });

  it('updates content with a media upload PATCH', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'f', name: 'x' }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    await client.updateContent('f', 'new body', 'text/plain');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/upload/drive/v3/files/f?uploadType=media');
    expect((init as RequestInit).method).toBe('PATCH');
    expect((init as RequestInit).body).toBe('new body');
  });

  it('gets text and blob with alt=media', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('hello', { status: 200 }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    expect(await client.getText('f')).toBe('hello');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/drive/v3/files/f?alt=media');
  });

  describe('a read that takes a signal (#1035)', () => {
    it('getText and getBlob hand the caller’s signal to fetch', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => new Response('hello', { status: 200 }));
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
      const controller = new AbortController();

      await client.getText('f', { signal: controller.signal });
      await client.getBlob('f', { signal: controller.signal });

      expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBe(controller.signal);
      expect((fetchMock.mock.calls[1][1] as RequestInit).signal).toBe(controller.signal);
    });

    it('with no signal given, fetch gets none', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => new Response('hello', { status: 200 }));
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);

      await client.getText('f');

      expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeUndefined();
    });

    it('the signal rides along on the retry after a 401', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({}, 401))
        .mockResolvedValueOnce(new Response('hello', { status: 200 }));
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
      const controller = new AbortController();

      expect(await client.getText('f', { signal: controller.signal })).toBe('hello');

      expect((fetchMock.mock.calls[1][1] as RequestInit).signal).toBe(controller.signal);
    });

    it('a fetch that rejects because the signal aborted is DriveError(network)', async () => {
      const controller = new AbortController();
      const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
      }));
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);

      const run = client.getText('f', { signal: controller.signal });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      controller.abort();

      await expect(run).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });
    });

    it('a signal that aborts during a throttle wait stops the retry: no further fetch, no further token', async () => {
      const controller = new AbortController();
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 429));
      const getToken = vi.fn(async () => 't');
      const client = createDriveClient(getToken, fetchMock as unknown as typeof fetch, {
        sleep: async () => { controller.abort(); },
      });

      await expect(client.getText('f', { signal: controller.signal })).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getToken).toHaveBeenCalledTimes(1);
    });
  });

  it('trashes a file with a PATCH setting trashed=true', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'f' }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    await client.trash('f');
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ trashed: true });
  });

  it('wraps a thrown fetch as DriveError(network)', async () => {
    const client = createDriveClient(async () => 't', vi.fn().mockRejectedValue(new TypeError('offline')) as unknown as typeof fetch);
    await expect(client.list('q')).rejects.toBeInstanceOf(DriveError);
    await expect(client.list('q')).rejects.toMatchObject({ kind: 'network' });
  });

  describe('a body that breaks after the headers came (#1035)', () => {
    const broken = (error: unknown) => () => new Response(new ReadableStream({ pull(controller) { controller.error(error); } }), { status: 200 });

    it.each([
      ['a TypeError', new TypeError('network error')],
      ['a DOMException named NetworkError', new DOMException('The network connection was lost.', 'NetworkError')],
    ])('a text read whose body breaks with %s is DriveError(network)', async (_name, error) => {
      const client = createDriveClient(async () => 't', vi.fn().mockImplementation(broken(error)) as unknown as typeof fetch);
      await expect(client.getText('f')).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });
    });

    it('a blob read whose body breaks is DriveError(network)', async () => {
      const client = createDriveClient(async () => 't', vi.fn().mockImplementation(broken(new TypeError('network error'))) as unknown as typeof fetch);
      await expect(client.getBlob('f')).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });
    });

    it('a list whose body breaks is DriveError(network)', async () => {
      const client = createDriveClient(async () => 't', vi.fn().mockImplementation(broken(new TypeError('network error'))) as unknown as typeof fetch);
      await expect(client.list('q')).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });
    });

    it('the raw error is kept as the DriveError’s cause, for a fetch that rejects and for a body that breaks', async () => {
      const raw = new TypeError('network error');
      const rejecting = createDriveClient(async () => 't', vi.fn().mockRejectedValue(raw) as unknown as typeof fetch);
      expect(await rejecting.getText('f').catch((e) => e as DriveError)).toHaveProperty('cause', raw);
      const breaking = createDriveClient(async () => 't', vi.fn().mockImplementation(broken(raw)) as unknown as typeof fetch);
      expect(await breaking.getText('f').catch((e) => e as DriveError)).toHaveProperty('cause', raw);
    });

    it('a createFile whose response body breaks is DriveError(network) after exactly one fetch: no retry, no second file', async () => {
      const fetchMock = vi.fn().mockImplementation(broken(new TypeError('network error')));
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch, { sleep: async () => {} });

      await expect(client.createFile({ name: 'a', parents: ['p'], appProperties: {} }, 'x', 'text/plain')).rejects.toMatchObject({ name: 'DriveError', kind: 'network' });

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a body that arrived and does not parse is not a network failure', async () => {
      const client = createDriveClient(async () => 't', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })) as unknown as typeof fetch);
      const error = await client.list('q').catch((e) => e as Error);
      expect(error).toBeInstanceOf(SyntaxError);
    });
  });

  it('creates a folder with JSON POST', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'folder1', name: 'My Folder', mimeType: 'application/vnd.google-apps.folder' }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    const meta = await client.createFolder('My Folder', { custom: 'value' });
    expect(meta.id).toBe('folder1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/drive/v3/files?');
    expect((init as RequestInit).method).toBe('POST');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body).toEqual({ name: 'My Folder', mimeType: 'application/vnd.google-apps.folder', appProperties: { custom: 'value' } });
  });

  it('updates metadata and content together with a single multipart PATCH', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'f', name: 'Renamed.chart' }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    await client.updateFile('f', { name: 'Renamed.chart', appProperties: { mfTitle: 'Renamed' } }, 'new body', 'text/plain');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/upload/drive/v3/files/f?uploadType=multipart');
    expect((init as RequestInit).method).toBe('PATCH');
    expect(((init as RequestInit).headers as Record<string, string>)['Content-Type']).toContain('multipart/related');
  });

  it('updates metadata with PATCH', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'f1', name: 'Updated', appProperties: { tag: 'new' } }));
    const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch);
    const meta = { name: 'Updated', appProperties: { tag: 'new' } };
    const result = await client.updateMeta('f1', meta);
    expect(result.id).toBe('f1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/drive/v3/files/f1?');
    expect((init as RequestInit).method).toBe('PATCH');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual(meta);
  });

  it('maps 400 to invalid', async () => {
    const c400 = createDriveClient(async () => 't', vi.fn().mockResolvedValue(jsonResponse({}, 400)) as unknown as typeof fetch);
    await expect(c400.getText('x')).rejects.toMatchObject({ kind: 'invalid' });
  });

  describe('throttling and ids', () => {
    function setup(responses: Response[]) {
      const fetchMock = vi.fn();
      for (const r of responses) fetchMock.mockResolvedValueOnce(r);
      const delays: number[] = [];
      const client = createDriveClient(async () => 't', fetchMock as unknown as typeof fetch, {
        sleep: async (ms) => { delays.push(ms); },
        random: () => 0.5,
      });
      return { fetchMock, delays, client };
    }
    const rate = (reason: string) => jsonResponse({ error: { message: 'm', errors: [{ reason }] } }, 403);

    it('retries a 429 once with a delay in [1000, 2000)', async () => {
      const { fetchMock, delays, client } = setup([jsonResponse({}, 429), jsonResponse({ files: [] })]);
      await client.list('q');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(delays).toHaveLength(1);
      expect(delays[0]).toBeGreaterThanOrEqual(1000);
      expect(delays[0]).toBeLessThan(2000);
    });

    it('retries a 403 userRateLimitExceeded', async () => {
      const { fetchMock, client } = setup([rate('userRateLimitExceeded'), jsonResponse({ files: [] })]);
      await client.list('q');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not retry a 403 dailyLimitExceeded', async () => {
      const { fetchMock, delays, client } = setup([rate('dailyLimitExceeded')]);
      await expect(client.list('q')).rejects.toMatchObject({ kind: 'quota' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(delays).toEqual([]);
    });

    it('retries a 503', async () => {
      const { fetchMock, client } = setup([jsonResponse({}, 503), jsonResponse({ files: [] })]);
      await client.list('q');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('raises after five retries when every response is throttled', async () => {
      const { fetchMock, delays, client } = setup(Array.from({ length: 6 }, () => jsonResponse({}, 429)));
      await expect(client.list('q')).rejects.toMatchObject({ kind: 'unknown', status: 429 });
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(delays).toEqual([1500, 2500, 4500, 8500, 16500]);
    });

    it('a 403 rate limit that outlasts the retries keeps its kind and carries its reason', async () => {
      const { fetchMock, client } = setup(Array.from({ length: 6 }, () => rate('userRateLimitExceeded')));
      const err = await client.list('q').catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'DriveError', kind: 'quota', status: 403, code: 'userRateLimitExceeded' });
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(isDriveRateLimit(err)).toBe(true);
    });

    it('any other 403 carries no reason', async () => {
      const { client } = setup([rate('dailyLimitExceeded')]);
      const err = await client.list('q').catch((e: unknown) => e);
      expect(err).toMatchObject({ kind: 'quota', status: 403 });
      expect((err as DriveError).code).toBeUndefined();
      expect(isDriveRateLimit(err)).toBe(false);
    });

    it('isDriveRateLimit: an exhausted 429 and a 403 with a rate-limit reason, nothing else', async () => {
      const { client } = setup(Array.from({ length: 6 }, () => jsonResponse({}, 429)));
      expect(isDriveRateLimit(await client.list('q').catch((e: unknown) => e))).toBe(true);
      expect(isDriveRateLimit(new DriveError('quota', 'm', 403, 'rateLimitExceeded'))).toBe(true);
      expect(isDriveRateLimit(new DriveError('quota', 'm', 403))).toBe(false);
      expect(isDriveRateLimit(new DriveError('quota', 'm', 403, 'storageQuotaExceeded'))).toBe(false);
      expect(isDriveRateLimit(new DriveError('unauthorized', 'm', 401))).toBe(false);
      expect(isDriveRateLimit(new DriveError('unknown', 'm', 503))).toBe(false);
      expect(isDriveRateLimit(new DriveError('network', 'm'))).toBe(false);
      expect(isDriveRateLimit(new Error('429'))).toBe(false);
    });

    it('honours Retry-After in seconds', async () => {
      const { delays, client } = setup([
        new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }),
        jsonResponse({ files: [] }),
      ]);
      await client.list('q');
      expect(delays).toEqual([3000]);
    });

    it('generateIds splits 2500 into 1000, 1000, 500 and keeps order', async () => {
      const mk = (from: number, n: number) => jsonResponse({ ids: Array.from({ length: n }, (_, i) => `id${from + i}`) });
      const { fetchMock, client } = setup([mk(0, 1000), mk(1000, 1000), mk(2000, 500)]);
      const ids = await client.generateIds(2500);
      expect(ids).toHaveLength(2500);
      expect(ids[0]).toBe('id0');
      expect(ids[2499]).toBe('id2499');
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls[0]).toBe('https://www.googleapis.com/drive/v3/files/generateIds?count=1000&space=drive&type=files');
      expect(urls[2]).toContain('count=500');
    });

    it('generateIds(0) makes no request', async () => {
      const { fetchMock, client } = setup([]);
      expect(await client.generateIds(0)).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('createFile puts an id in the metadata part, and omits it otherwise', async () => {
      const { fetchMock, client } = setup([jsonResponse({ id: 'a' }), jsonResponse({ id: 'b' })]);
      await client.createFile({ id: 'given', name: 'x', parents: ['F'], appProperties: {} }, 'body', 'text/plain');
      await client.createFile({ name: 'x', parents: ['F'], appProperties: {} }, 'body', 'text/plain');
      const withId = String((fetchMock.mock.calls[0][1] as RequestInit).body);
      const without = String((fetchMock.mock.calls[1][1] as RequestInit).body);
      expect(withId).toContain('"id":"given"');
      expect(without).not.toContain('"id"');
    });

    it('a retried create with an id that meets 409 returns the file that landed', async () => {
      const { fetchMock, client } = setup([
        jsonResponse({}, 503),
        jsonResponse({ error: { message: 'The provided file ID is already in use.' } }, 409),
        jsonResponse({ id: 'given', name: 'x' }),
      ]);
      const meta = await client.createFile({ id: 'given', name: 'x', parents: ['F'], appProperties: {} }, 'body', 'text/plain');
      expect(meta).toEqual({ id: 'given', name: 'x' });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(String(fetchMock.mock.calls[2][0])).toBe(
        'https://www.googleapis.com/drive/v3/files/given?fields=id,name,mimeType,appProperties,modifiedTime,createdTime,size',
      );
      expect((fetchMock.mock.calls[2][1] as RequestInit).method).toBe('GET');
    });

    it('an id-less createFile meeting a 503 makes one request and raises', async () => {
      const { fetchMock, client } = setup([jsonResponse({}, 503), jsonResponse({ id: 'x' })]);
      await expect(client.createFile({ name: 'x', parents: ['F'], appProperties: {} }, 'b', 'text/plain'))
        .rejects.toMatchObject({ status: 503 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a createFile with an id meeting a 503 then 200 is retried', async () => {
      const { fetchMock, client } = setup([jsonResponse({}, 503), jsonResponse({ id: 'given' })]);
      const meta = await client.createFile({ id: 'given', name: 'x', parents: ['F'], appProperties: {} }, 'b', 'text/plain');
      expect(meta.id).toBe('given');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('createFolder meeting a 503 is not retried', async () => {
      const { fetchMock, client } = setup([jsonResponse({}, 503), jsonResponse({ id: 'f' })]);
      await expect(client.createFolder('n', {})).rejects.toMatchObject({ status: 503 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('an id-less createFile meeting a 429 then 200 is still retried', async () => {
      const { fetchMock, client } = setup([jsonResponse({}, 429), jsonResponse({ id: 'x' })]);
      const meta = await client.createFile({ name: 'x', parents: ['F'], appProperties: {} }, 'b', 'text/plain');
      expect(meta.id).toBe('x');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('an empty Retry-After is treated as absent', async () => {
      const { delays, client } = setup([
        new Response('{}', { status: 429, headers: { 'Retry-After': '' } }),
        jsonResponse({ files: [] }),
      ]);
      await client.list('q');
      expect(delays).toEqual([1500]);
    });

    it('list follows nextPageToken and concatenates pages in order', async () => {
      const { fetchMock, client } = setup([
        jsonResponse({ files: [{ id: '1' }, { id: '2' }], nextPageToken: 'p2' }),
        jsonResponse({ files: [{ id: '3' }] }),
      ]);
      const files = await client.list('q');
      expect(files.map((f) => f.id)).toEqual(['1', '2', '3']);
      expect(String(fetchMock.mock.calls[0][0])).toContain('fields=nextPageToken%2Cfiles');
      expect(String(fetchMock.mock.calls[0][0])).not.toContain('pageToken=p2');
      expect(String(fetchMock.mock.calls[1][0])).toContain('pageToken=p2');
    });

    it('a create without an id that meets 409 raises as before', async () => {
      const { fetchMock, client } = setup([jsonResponse({ error: { message: 'conflict' } }, 409)]);
      await expect(client.createFile({ name: 'x', parents: ['F'], appProperties: {} }, 'body', 'text/plain'))
        .rejects.toMatchObject({ kind: 'unknown', status: 409 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
