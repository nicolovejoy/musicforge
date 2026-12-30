import { DRIVE_RATE_LIMIT_REASONS, DriveError, FOLDER_MIME, type DriveFileMeta } from './driveTypes';
import { buildMultipart } from './driveFileLogic';

export type TokenGetter = (opts?: { forceRefresh?: boolean }) => Promise<string>;

/** A read the caller can give up on. */
export interface DriveReadOptions {
  signal?: AbortSignal;
}

export interface DriveClient {
  list(query: string, fields?: string): Promise<DriveFileMeta[]>;
  createFolder(name: string, appProperties: Record<string, string>): Promise<DriveFileMeta>;
  createFile(meta: { id?: string; name: string; parents: string[]; appProperties: Record<string, string> }, content: string | Blob, contentType: string): Promise<DriveFileMeta>;
  updateContent(fileId: string, content: string | Blob, contentType: string): Promise<DriveFileMeta>;
  /** An appProperties value of `null` deletes that key (Drive's own semantics). */
  updateMeta(fileId: string, meta: { name?: string; appProperties?: Record<string, string | null> }): Promise<DriveFileMeta>;
  /** Updates metadata and content together in one multipart PATCH, so a mid-write failure can't leave the two out of sync. */
  /** An appProperties value of `null` deletes that key (Drive's own semantics). */
  updateFile(fileId: string, meta: { name?: string; appProperties?: Record<string, string | null> }, content: string | Blob, contentType: string): Promise<DriveFileMeta>;
  /** One file's metadata as it is now, `trashed` included. A trashed file answers; a file that is gone is `not_found`. */
  getMeta(fileId: string): Promise<DriveFileMeta>;
  /** `signal` (#1035) goes to the fetch: aborting it closes the request, and no retry follows. */
  getText(fileId: string, opts?: DriveReadOptions): Promise<string>;
  getBlob(fileId: string, opts?: DriveReadOptions): Promise<Blob>;
  trash(fileId: string): Promise<void>;
  /** Ids issued in advance (Drive allows 1000 per call; larger counts are split). Pass one as `id` to createFile. */
  generateIds(count: number): Promise<string[]>;
}

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FILE_FIELDS = 'id,name,mimeType,appProperties,modifiedTime,createdTime,size';

// A 403 keeps the kind every reader knows; a rate-limit reason rides along as
// `code`, so a caller can tell a throttle from a refusal (`isDriveRateLimit`).
function errorFor(status: number, message: string, reason?: string): DriveError {
  if (status === 401) return new DriveError('unauthorized', message, status);
  if (status === 403) return new DriveError('quota', message, status, reason && DRIVE_RATE_LIMIT_REASONS.has(reason) ? reason : undefined);
  if (status === 404) return new DriveError('not_found', message, status);
  if (status === 400) return new DriveError('invalid', message, status);
  return new DriveError('unknown', message, status);
}

export interface DriveClientOptions {
  /** Waits between throttle retries. Defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source in [0, 1). Defaults to Math.random. */
  random?: () => number;
}

const MAX_THROTTLE_RETRIES = 5;
const MAX_RETRY_AFTER_MS = 32_000;
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

type DriveErrorBody = { error?: { message?: string; errors?: { reason?: string }[] } };

export function createDriveClient(
  getToken: TokenGetter,
  fetchImpl: typeof fetch = fetch,
  options: DriveClientOptions = {},
): DriveClient {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  function retryDelay(res: Response, attempt: number): number {
    const raw = res.headers.get('Retry-After');
    const seconds = Number(raw);
    if (raw !== null && raw.trim() !== '' && Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
    }
    return 1000 * 2 ** attempt + random() * 1000;
  }

  // retryServerErrors=false for creates that carry no id: a 5xx there may have landed, and a repeat would duplicate.
  async function request(url: string, init: RequestInit, retried = false, throttleRetries = 0, retryServerErrors = true): Promise<Response> {
    // A caller that gave up (#1035) gets no further token and no further
    // request: this is what ends a retry loop after its wait.
    if (init.signal?.aborted) throw new DriveError('network', 'The request was cancelled.');
    const token = await getToken(retried ? { forceRefresh: true } : undefined);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
      });
    } catch (e) {
      throw new DriveError('network', e instanceof Error ? e.message : 'network error', undefined, undefined, e);
    }
    if (res.status === 401 && !retried) return request(url, init, true, throttleRetries, retryServerErrors);
    if (!res.ok) {
      let message = `Drive ${res.status}`;
      let body: DriveErrorBody | null = null;
      try { body = (await res.json()) as DriveErrorBody; message = body.error?.message ?? message; } catch { /* keep default */ }
      const reason = body?.error?.errors?.[0]?.reason;
      const throttled = (res.status === 429 || (retryServerErrors && RETRY_STATUSES.has(res.status)))
        || (res.status === 403 && DRIVE_RATE_LIMIT_REASONS.has(reason ?? ''));
      if (throttled && throttleRetries < MAX_THROTTLE_RETRIES) {
        await sleep(retryDelay(res, throttleRetries));
        return request(url, init, retried, throttleRetries + 1, retryServerErrors);
      }
      throw errorFor(res.status, message, reason);
    }
    return res;
  }

  // A response whose body breaks after its headers came (the connection drops
  // mid-download) is the same failure as a fetch that rejects, and says so the
  // same way (#1035): a `network` DriveError, whatever the browser throws
  // (a TypeError, or a DOMException named NetworkError). A body that arrived
  // and does not parse (a SyntaxError) is not a broken connection.
  const readBody = async <T,>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (e) {
      if (e instanceof SyntaxError) throw e;
      throw new DriveError('network', e instanceof Error ? e.message : 'network error', undefined, undefined, e);
    }
  };
  const json = <T,>(res: Response): Promise<T> => readBody(() => res.json() as Promise<T>);
  /** A GET that carries the caller's signal when there is one, and no `signal` key when there is none. */
  const readInit = (opts?: DriveReadOptions): RequestInit => ({ method: 'GET', ...(opts?.signal ? { signal: opts.signal } : {}) });

  return {
    async list(query, fields = `files(${FILE_FIELDS})`) {
      const listFields = fields.includes('nextPageToken') ? fields : `nextPageToken,${fields}`;
      const all: DriveFileMeta[] = [];
      let pageToken: string | undefined;
      do {
        const entries: [string, string][] = [['q', query], ['fields', listFields], ['pageSize', '1000'], ['spaces', 'drive']];
        if (pageToken) entries.push(['pageToken', pageToken]);
        const paramStr = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
        const res = await request(`${API}/files?${paramStr}`, { method: 'GET' });
        const page = await json<{ files?: DriveFileMeta[]; nextPageToken?: string }>(res);
        all.push(...(page.files ?? []));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return all;
    },
    async createFolder(name, appProperties) {
      const res = await request(`${API}/files?fields=${FILE_FIELDS}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, appProperties }),
      }, false, 0, false);
      return json(res);
    },
    async createFile(meta, content, contentType) {
      const { body, contentType: ct } = buildMultipart(meta, content, contentType);
      let res: Response;
      try {
        res = await request(`${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
          method: 'POST', headers: { 'Content-Type': ct }, body,
        }, false, 0, !!meta.id);
      } catch (e) {
        // A create with an id issued in advance is safe to retry: when an earlier
        // attempt landed (its response lost, then retried), Drive answers 409 for
        // the id in use. That file is this create's result.
        if (!meta.id || !(e instanceof DriveError) || e.status !== 409) throw e;
        res = await request(`${API}/files/${encodeURIComponent(meta.id)}?fields=${FILE_FIELDS}`, { method: 'GET' });
      }
      return json(res);
    },
    async updateContent(fileId, content, contentType) {
      const res = await request(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FILE_FIELDS}`, {
        method: 'PATCH', headers: { 'Content-Type': contentType }, body: content,
      });
      return json(res);
    },
    async updateMeta(fileId, meta) {
      const res = await request(`${API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta),
      });
      return json(res);
    },
    async updateFile(fileId, meta, content, contentType) {
      const { body, contentType: ct } = buildMultipart(meta, content, contentType);
      const res = await request(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=${FILE_FIELDS}`, {
        method: 'PATCH', headers: { 'Content-Type': ct }, body,
      });
      return json(res);
    },
    async getMeta(fileId) {
      const res = await request(`${API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS},trashed`, { method: 'GET' });
      return json(res);
    },
    async getText(fileId, opts) {
      const res = await request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`, readInit(opts));
      return readBody(() => res.text());
    },
    async getBlob(fileId, opts) {
      const res = await request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`, readInit(opts));
      return readBody(() => res.blob());
    },
    async generateIds(count) {
      const ids: string[] = [];
      for (let left = count; left > 0; left -= 1000) {
        const res = await request(`${API}/files/generateIds?count=${Math.min(left, 1000)}&space=drive&type=files`, { method: 'GET' });
        ids.push(...((await json<{ ids?: string[] }>(res)).ids ?? []));
      }
      return ids;
    },
    async trash(fileId) {
      await request(`${API}/files/${encodeURIComponent(fileId)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
      });
    },
  };
}
