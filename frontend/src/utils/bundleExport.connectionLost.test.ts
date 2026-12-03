// #1035: a Drive read that breaks at the network level in the middle of an
// export says so in words of ours (ruled 2026-11-22), not in the browser's
// ("Failed to fetch", "Load failed", ...). The runs below go through the real
// Drive store and the real Drive client; only `fetch` is a fake, and it breaks
// the way a real one does: it rejects, or it answers and its body then breaks.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDriveClient } from '@/storage/driveClient';
import { createDriveChartStore } from '@/storage/driveChartStore';
import { InMemoryChartStore } from '@/storage/chartStore';
import { DriveError, type DriveFileMeta, type StoredFormat } from '@/storage/driveTypes';
import type { Setlist, SetlistItem } from '@/types/setlist';
import {
  buildSetlistBundle, EXPORT_CONNECTION_LOST_MESSAGE, EXPORT_FAILED_MESSAGE, EXPORT_READ_TIMEOUT_MS,
  NO_PUBLISHER_MESSAGE, ExportCancelledError,
} from './bundleExport';

// The real hash, with a hook a test can set to fail while a chart is being hashed.
const hash = vi.hoisted(() => ({ onHash: null as (() => void) | null }));
vi.mock('./bundleHash', async (orig) => {
  const actual = await orig<typeof import('./bundleHash')>();
  return { ...actual, sha256Hex: async (bytes: Uint8Array) => { hash.onHash?.(); return actual.sha256Hex(bytes); } };
});

const NOW = () => '2026-10-03T12:00:00.000Z';
const NICO = { slug: 'nico', displayName: 'Nico' };

const ROOT: DriveFileMeta = { id: 'root-1', name: 'MusicForge', mimeType: 'application/vnd.google-apps.folder', createdTime: '2026-01-01T00:00:00Z' };

function chartMeta(id: string, title: string, format: StoredFormat): DriveFileMeta {
  return {
    id, name: title, modifiedTime: '2026-01-01T00:00:00Z', createdTime: '2026-01-01T00:00:00Z',
    appProperties: { mfKind: 'chart', mfFormat: format, mfTitle: title },
  };
}

/** What the media read of a file does when the export asks for its bytes. */
type MediaRead = (url: string, init: RequestInit) => Promise<Response>;

/**
 * A fetch standing in for Drive: the folder and file lists answer normally,
 * and the media read (`alt=media`) is whatever the test says.
 */
function driveFetch(charts: DriveFileMeta[], media: MediaRead): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.includes('alt=media')) return media(url, init);
    const q = new URL(url).searchParams.get('q') ?? '';
    const files = q.includes("key='mfRoot'") ? [ROOT] : charts;
    return new Response(JSON.stringify({ files }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

const driveStore = (fetchImpl: typeof fetch) =>
  createDriveChartStore(createDriveClient(async () => 'token', fetchImpl, { sleep: async () => {} }), { sleep: async () => {} });

/** A response that comes back 200 and whose body then breaks. */
function brokenBody(error: unknown): Response {
  return new Response(new ReadableStream({ pull(controller) { controller.error(error); } }), { status: 200 });
}

function item(over: Partial<SetlistItem>): SetlistItem {
  return { id: `i-${Math.random()}`, songTitle: 'x', concertKey: null, position: 0, octaveOffset: null, notes: null, ...over } as SetlistItem;
}
function setlistOf(...ids: string[]): Setlist {
  return {
    id: 'sl-1', name: 'Gig', ownerId: 'u1', shares: [], createdAt: new Date(), updatedAt: new Date(),
    items: ids.map((id) => item({ songTitle: id, songID: `drv:${id}` })),
  } as Setlist;
}

const PDF_FILE = chartMeta('pdf-1', 'Scan', 'pdf-upload');
const LY_FILE = chartMeta('ly-1', 'Lily', 'lilypond');

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { hash.onHash = null; vi.useRealTimers(); vi.restoreAllMocks(); });

describe('an export whose Drive read breaks at the network level (#1035)', () => {
  it('a fetch that rejects, whatever the browser calls it, ends with our words', async () => {
    for (const browserText of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
      const store = driveStore(driveFetch([PDF_FILE], async () => { throw new TypeError(browserText); }));
      const error = await buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW }).catch((e) => e as Error);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(EXPORT_CONNECTION_LOST_MESSAGE);
    }
  });

  it('the words are the ruled ones', () => {
    expect(EXPORT_CONNECTION_LOST_MESSAGE).toBe('Export failed: the connection to Google Drive was lost. Try again.');
  });

  it('a PDF whose body breaks after the headers came ends with our words', async () => {
    const store = driveStore(driveFetch([PDF_FILE], async () => brokenBody(new TypeError('network error'))));
    await expect(buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW })).rejects.toThrow(EXPORT_CONNECTION_LOST_MESSAGE);
  });

  it('a text chart whose body breaks with a DOMException named NetworkError ends with our words', async () => {
    const store = driveStore(driveFetch([LY_FILE], async () => brokenBody(new DOMException('The network connection was lost.', 'NetworkError'))));
    await expect(buildSetlistBundle(setlistOf('ly-1'), { store, publisher: NICO, now: NOW })).rejects.toThrow(EXPORT_CONNECTION_LOST_MESSAGE);
  });

  it('the Drive listing breaking ends with our words too', async () => {
    const store = driveStore((async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch);
    await expect(buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW })).rejects.toThrow(EXPORT_CONNECTION_LOST_MESSAGE);
  });

  it.each([
    ['a TypeError from fetch', new TypeError('Failed to fetch'), async (raw: unknown) => { throw raw; }],
    ['a DOMException NetworkError from the body', new DOMException('The network connection was lost.', 'NetworkError'), async (raw: unknown) => brokenBody(raw)],
  ])('the raw error object stays reachable, so %s can be told from another: the chain ends at it, and the console has it', async (_name, raw, media) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = driveStore(driveFetch([PDF_FILE], () => media(raw)));

    const error = (await buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW }).catch((e) => e)) as Error;

    // export error -> the DriveError -> what the browser threw
    expect((error.cause as Error).cause).toBe(raw);
    expect(consoleError.mock.calls.flat().some((arg) => arg instanceof DriveError && arg.cause === raw)).toBe(true);
  });

  it('a TypeError from our own code outside the read is not called a lost connection', async () => {
    const store = driveStore(driveFetch([LY_FILE], async () => new Response('\\version "2.24.0"', { status: 200 })));
    hash.onHash = () => { throw new TypeError('bytes.foo is not a function'); };

    await expect(buildSetlistBundle(setlistOf('ly-1'), { store, publisher: NICO, now: NOW })).rejects.toThrow('bytes.foo is not a function');
  });

  it('a TypeError that a store itself throws is not taken for a lost Drive connection', async () => {
    // Not the Drive client's doing, so its origin is not known: it keeps its own words.
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    vi.spyOn(store, 'getChartText').mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(buildSetlistBundle(setlistOf(chart.id), { store, publisher: NICO, now: NOW })).rejects.toThrow('Failed to fetch');
  });

  it('a Drive HTTP error keeps the words Drive gave', async () => {
    for (const status of [401, 403, 404, 500]) {
      const store = driveStore(driveFetch([PDF_FILE], async () => new Response(JSON.stringify({ error: { message: `Drive said ${status}` } }), { status })));
      const error = await buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW }).catch((e) => e as Error);
      expect((error as Error).message).toBe(`Drive said ${status}`);
    }
  });

  it('the publisher-name refusal keeps its words', async () => {
    const store = driveStore(driveFetch([PDF_FILE], async () => { throw new TypeError('Failed to fetch'); }));
    await expect(buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: null, now: NOW })).rejects.toThrow(NO_PUBLISHER_MESSAGE);
  });

  it('Cancel on a read that is out stays a cancel, not a lost connection', async () => {
    const controller = new AbortController();
    const hung: MediaRead = (_url, init) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    });
    const store = driveStore(driveFetch([PDF_FILE], hung));

    const run = buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
  });

  it('Cancel while the body is coming stays a cancel: the stream errors with an AbortError when the signal aborts', async () => {
    const controller = new AbortController();
    const streaming: MediaRead = async (_url, init) => new Response(new ReadableStream({
      start(stream) {
        init.signal?.addEventListener('abort', () => stream.error(new DOMException('The operation was aborted.', 'AbortError')));
      },
    }), { status: 200 });
    const store = driveStore(driveFetch([PDF_FILE], streaming));

    const run = buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
  });

  it('the 5 minute limit on a read that never answers keeps "Export failed"', async () => {
    vi.useFakeTimers();
    const hung: MediaRead = (_url, init) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    });
    const store = driveStore(driveFetch([PDF_FILE], hung));

    const run = buildSetlistBundle(setlistOf('pdf-1'), { store, publisher: NICO, now: NOW });
    const settled = vi.fn();
    run.catch(settled);
    await vi.advanceTimersByTimeAsync(EXPORT_READ_TIMEOUT_MS);

    expect(settled).toHaveBeenCalledTimes(1);
    expect((settled.mock.calls[0][0] as Error).message).toBe(EXPORT_FAILED_MESSAGE);
  });
});
