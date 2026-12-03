import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getCachedPdf,
  putCachedPdf,
  listCachedPdfKeys,
  listPdfCacheEntries,
  deletePdfCacheEntries,
  sweepPdfCache,
  resetPdfCacheSweepThrottle,
  PDF_CACHE_TTL_MS,
} from './pdfCacheStorage';
import { pdfCacheRequestKey, renditionCacheKey } from './setlistPrefetch';
import type { PdfMetadata } from '@/types/app';

// Minimal in-memory Cache API stub. Real browsers key on the resolved Request
// URL, so keys() must hand back absolute URLs — that is what forces the
// storage layer to strip the origin before comparing (listCachedPdfKeys).
const ORIGIN = 'https://www.musicforge.org';

class FakeCache {
  store = new Map<string, Response>();
  failPut = false;

  private path(key: string | Request): string {
    const raw = typeof key === 'string' ? key : key.url;
    return raw.startsWith('http') ? new URL(raw).pathname : raw;
  }

  async put(key: string | Request, response: Response): Promise<void> {
    if (this.failPut) throw new DOMException('Quota exceeded', 'QuotaExceededError');
    this.store.set(this.path(key), response);
  }

  async match(key: string | Request): Promise<Response | undefined> {
    return this.store.get(this.path(key));
  }

  async keys(): Promise<Request[]> {
    return [...this.store.keys()].map(p => ({ url: `${ORIGIN}${p}` }) as Request);
  }

  async delete(key: string | Request): Promise<boolean> {
    return this.store.delete(this.path(key));
  }
}

let cache: FakeCache;

const meta = (songTitle: string): PdfMetadata => ({
  songTitle,
  songID: null,
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  crop: null,
  songRange: null,
  availableParams: [],
  availableOptions: null,
  presets: undefined,
  hasLyrics: true,
  format: 'standard',
  tempoBpm: null,
  tempoStyle: null,
  timeSignature: null,
  initialEnabledToggles: [],
  initialChoiceValues: {},
} as unknown as PdfMetadata);

const blob = (text = 'pdf-bytes') => new Blob([text], { type: 'application/pdf' });

beforeEach(() => {
  cache = new FakeCache();
  resetPdfCacheSweepThrottle();
  vi.stubGlobal('caches', { open: async () => cache as unknown as Cache });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const DAY = 24 * 60 * 60 * 1000;

describe('pinned entries (#252 save-offline)', () => {
  // The camp case: saved at home in August, opened at a jam a week later with
  // no network. Under the old shared 24h TTL every entry was deleted on read
  // long before the user arrived, which made "Save offline" a no-op.
  it('survives far beyond the TTL', async () => {
    const sig = 'camp-song';
    await putCachedPdf(sig, blob(), meta('Sunny'), { pinned: true }, 1_000);

    const weekLater = 1_000 + 7 * DAY;
    const stored = await getCachedPdf(sig, weekLater);
    expect(stored).not.toBeNull();
    expect(stored!.pinned).toBe(true);
    expect(stored!.metadata.songTitle).toBe('Sunny');
  });

  it('unpinned entries still expire at the TTL and are deleted', async () => {
    const sig = 'browsed-song';
    await putCachedPdf(sig, blob(), meta('Triste'), {}, 1_000);

    expect(await getCachedPdf(sig, 1_000 + PDF_CACHE_TTL_MS - 1)).not.toBeNull();
    expect(await getCachedPdf(sig, 1_000 + PDF_CACHE_TTL_MS)).toBeNull();
    // Expiry evicts, it does not merely hide.
    expect(cache.store.size).toBe(0);
  });

  it('pinning is recorded per entry, not globally', async () => {
    await putCachedPdf('a', blob(), meta('Pinned'), { pinned: true }, 1_000);
    await putCachedPdf('b', blob(), meta('Loose'), {}, 1_000);

    const later = 1_000 + 30 * DAY;
    expect((await getCachedPdf('a', later))?.pinned).toBe(true);
    expect(await getCachedPdf('b', later)).toBeNull();
  });

  // The window prefetch's write is fire-and-forget, so it can land AFTER a
  // "Save offline" write for the same signature. Pinning must be sticky or
  // that late write silently returns the chart to the 24h tier.
  it('an opportunistic write never downgrades an already-pinned entry', async () => {
    await putCachedPdf('sig', blob('saved'), meta('Sunny'), { pinned: true }, 1_000);
    await putCachedPdf('sig', blob('warm'), meta('Sunny'), {}, 2_000);

    const later = 2_000 + 7 * DAY;
    const stored = await getCachedPdf('sig', later);
    expect(stored).not.toBeNull();
    expect(stored!.pinned).toBe(true);
  });

  it('a pinned write still upgrades an existing unpinned entry', async () => {
    await putCachedPdf('sig', blob(), meta('Sunny'), {}, 1_000);
    await putCachedPdf('sig', blob(), meta('Sunny'), { pinned: true }, 2_000);

    expect((await getCachedPdf('sig', 2_000 + 7 * DAY))?.pinned).toBe(true);
  });
});

describe('engraved PDFs', () => {
  const key = renditionCacheKey({
    chartId: 'c1', version: 'v1', includeVersion: 'inc1', concertKey: 'c', octaveOffset: 0,
    params: {}, instrument: { transposition: 'C', clef: 'treble' },
  });

  it('an engraved PDF is stored unpinned', async () => {
    await putCachedPdf(key, blob(), meta('Sunny'), { pinned: false }, 1_000);

    const entry = [...cache.store.values()][0];
    expect(entry.headers.get('x-mf-pinned')).toBeNull();
    const stored = await getCachedPdf(key, 1_000 + 1);
    expect(stored?.pinned).toBe(false);
    // Plain LRU tier: it expires at the TTL like any opportunistic entry.
    expect(await getCachedPdf(key, 1_000 + PDF_CACHE_TTL_MS)).toBeNull();
  });

  it('an explicit { pinned: false } write keeps an already-pinned entry pinned (sticky rule)', async () => {
    await putCachedPdf(key, blob('saved'), meta('Sunny'), { pinned: true }, 1_000);
    await putCachedPdf(key, blob('engraved'), meta('Sunny'), { pinned: false }, 2_000);

    expect((await getCachedPdf(key, 2_000 + 7 * DAY))?.pinned).toBe(true);
  });
});

describe('putCachedPdf write reporting', () => {
  // Before #252 this was fire-and-forget with a swallowed catch, so the save
  // loop counted a chart as cached even when the store had failed.
  it('reports false when the store fails (quota)', async () => {
    cache.failPut = true;
    expect(await putCachedPdf('x', blob(), meta('X'), { pinned: true })).toBe(false);
    expect(await getCachedPdf('x')).toBeNull();
  });

  it('reports true when the blob actually lands', async () => {
    expect(await putCachedPdf('x', blob(), meta('X'), { pinned: true })).toBe(true);
    expect(await getCachedPdf('x')).not.toBeNull();
  });

  it('reports false when the Cache API is unavailable entirely', async () => {
    vi.stubGlobal('caches', undefined);
    expect(await putCachedPdf('x', blob(), meta('X'), { pinned: true })).toBe(false);
  });
});

describe('listCachedPdfKeys', () => {
  it('returns origin-stripped paths that match pdfCacheRequestKey', async () => {
    const sig = '["id-1","Água de Beber","ef",0,{},"C","treble",""]';
    await putCachedPdf(sig, blob(), meta('Água de Beber'), { pinned: true });

    const keys = await listCachedPdfKeys();
    expect(keys.has(pdfCacheRequestKey(sig))).toBe(true);
  });

  it('is empty, not throwing, when the Cache API is unavailable', async () => {
    vi.stubGlobal('caches', undefined);
    expect(await listCachedPdfKeys()).toEqual(new Set());
  });
});

describe('eviction sweep', () => {
  it('leaves a saved 125-chart setlist intact while trimming browsing overflow', async () => {
    // 125 pinned camp charts, then heavy browsing that blows the unpinned cap.
    for (let i = 0; i < 125; i++) {
      await putCachedPdf(`camp-${i}`, blob(), meta(`camp ${i}`), { pinned: true }, 1_000 + i);
    }
    for (let i = 0; i < 200; i++) {
      await putCachedPdf(`browse-${i}`, blob(), meta(`browse ${i}`), {}, 2_000 + i);
    }
    await sweepPdfCache(3_000);

    const remaining = [...cache.store.keys()];
    const campLeft = remaining.filter(k => k.includes('camp')).length;
    const browseLeft = remaining.filter(k => k.includes('browse')).length;
    expect(campLeft).toBe(125);
    expect(browseLeft).toBe(150); // PDF_CACHE_MAX_ENTRIES
  });

  it('does not sweep on every put (the 125-chart save would be O(n²) reads)', async () => {
    const keysSpy = vi.spyOn(cache, 'keys');
    for (let i = 0; i < 40; i++) {
      await putCachedPdf(`s-${i}`, blob(), meta(`s ${i}`), { pinned: true }, 5_000 + i);
    }
    // Throttled to one sweep for the whole burst.
    expect(keysSpy.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('metadata restored from an older bundle', () => {
  // The cache is a time capsule. Entries written before the availableOptions
  // normalization fix hold the RAW wire shape — a choices-only song stored as
  // `{choices:{…}}` with no `toggles` key — and `getCachedPdf` restores them
  // with an unchecked `as PdfMetadata`. Pinned entries never expire, so a
  // "saved offline" camp setlist keeps serving that half-shape to the viewer
  // long after the deploy, crashing Chart Options exactly as before.
  it('fills a partial availableOptions written by an older bundle', async () => {
    const stale = {
      ...meta('All of Me'),
      availableOptions: { choices: { alternateChords: ['hlrb', 'oldreal'] } },
    } as unknown as PdfMetadata;
    await putCachedPdf('sig-stale', blob(), stale, { pinned: true }, 1_000);

    const restored = await getCachedPdf('sig-stale', 2_000);

    expect(restored?.metadata.availableOptions).toEqual({
      toggles: [],
      choices: { alternateChords: ['hlrb', 'oldreal'] },
    });
  });

  it('leaves a null availableOptions null (no Customizer block for this song)', async () => {
    await putCachedPdf('sig-plain', blob(), meta('Autumn Leaves'), { pinned: true }, 1_000);

    const restored = await getCachedPdf('sig-plain', 2_000);

    expect(restored?.metadata.availableOptions).toBeNull();
  });
});

// #528: the Settings "Offline charts" panel reads and clears this cache.
describe('listPdfCacheEntries (#528)', () => {
  it('lists every stored chart with its pinned flag and its size', async () => {
    await putCachedPdf('pinned', blob('12345678'), meta('Pinned'), { pinned: true }, 1_000);
    await putCachedPdf('loose', blob('1234'), meta('Loose'), {}, 1_000);

    const entries = await listPdfCacheEntries();
    expect(entries).not.toBeNull();
    const byUrl = new Map(entries!.map(e => [e.url, e]));
    expect(byUrl.get(`${ORIGIN}${pdfCacheRequestKey('pinned')}`)).toEqual({
      url: `${ORIGIN}${pdfCacheRequestKey('pinned')}`, pinned: true, bytes: 8,
    });
    expect(byUrl.get(`${ORIGIN}${pdfCacheRequestKey('loose')}`)).toEqual({
      url: `${ORIGIN}${pdfCacheRequestKey('loose')}`, pinned: false, bytes: 4,
    });
  });

  it('takes the size from Content-Length when the response carries one, the body otherwise', async () => {
    cache.store.set(pdfCacheRequestKey('with-length'), new Response(blob('ab'), {
      headers: { 'content-length': '5000', 'x-mf-pinned': '1' },
    }));
    cache.store.set(pdfCacheRequestKey('bad-length'), new Response(blob('abc'), {
      headers: { 'content-length': 'nope' },
    }));
    cache.store.set(pdfCacheRequestKey('no-length'), new Response(blob('abcdef')));

    const sizes = Object.fromEntries((await listPdfCacheEntries())!.map(e => [new URL(e.url).pathname, [e.bytes, e.pinned]]));
    expect(sizes).toEqual({
      [pdfCacheRequestKey('with-length')]: [5000, true],
      [pdfCacheRequestKey('bad-length')]: [3, false],
      [pdfCacheRequestKey('no-length')]: [6, false],
    });
  });

  it('putCachedPdf stores the blob size as Content-Length, pinned or not', async () => {
    await putCachedPdf('pinned', blob('12345678'), meta('Pinned'), { pinned: true }, 1_000);
    await putCachedPdf('loose', blob('1234'), meta('Loose'), {}, 1_000);

    expect(cache.store.get(pdfCacheRequestKey('pinned'))!.headers.get('content-length')).toBe('8');
    expect(cache.store.get(pdfCacheRequestKey('loose'))!.headers.get('content-length')).toBe('4');
  });

  it('does not read the body when Content-Length is present', async () => {
    const response = new Response(blob('ab'), { headers: { 'content-length': '5000' } });
    const read = vi.spyOn(response, 'blob');
    cache.store.set(pdfCacheRequestKey('with-length'), response);

    const entries = await listPdfCacheEntries();
    expect(entries![0].bytes).toBe(5000);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads the body once for an older entry with no Content-Length', async () => {
    const response = new Response(blob('abcdef'));
    const read = vi.spyOn(response, 'blob');
    cache.store.set(pdfCacheRequestKey('old'), response);

    const entries = await listPdfCacheEntries();
    expect(entries![0].bytes).toBe(6);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('is an empty list for an empty cache', async () => {
    expect(await listPdfCacheEntries()).toEqual([]);
  });

  it('is null when the Cache API is missing or refuses to open (a private window)', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('caches', undefined);
    expect(await listPdfCacheEntries()).toBeNull();
    vi.stubGlobal('caches', { open: async () => { throw new DOMException('denied', 'SecurityError'); } });
    expect(await listPdfCacheEntries()).toBeNull();
  });
});

describe('deletePdfCacheEntries (#528)', () => {
  it('deletes exactly the URLs it is handed and reports how many went', async () => {
    await putCachedPdf('pinned', blob(), meta('Pinned'), { pinned: true }, 1_000);
    await putCachedPdf('loose-1', blob(), meta('Loose 1'), {}, 1_000);
    await putCachedPdf('loose-2', blob(), meta('Loose 2'), {}, 1_000);

    const unpinned = (await listPdfCacheEntries())!.filter(e => !e.pinned).map(e => e.url);
    expect(await deletePdfCacheEntries(unpinned)).toBe(2);
    expect([...(await listCachedPdfKeys())]).toEqual([pdfCacheRequestKey('pinned')]);
  });

  it('reports zero and does not throw when the Cache API is missing', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('caches', undefined);
    expect(await deletePdfCacheEntries(['x'])).toBe(0);
  });
});

// Review, Blocking 1: a chart pinned after the panel listed it (Save offline
// still running after the setlist page unmounted, or a second tab) must
// survive a plain Clear built from that older list.
describe('deletePdfCacheEntries keeps a chart pinned since it was listed (#528)', () => {
  it('a plain clear skips an entry whose stored copy is now pinned', async () => {
    await putCachedPdf('later-pinned', blob(), meta('Later Pinned'), {}, 1_000);
    await putCachedPdf('loose', blob(), meta('Loose'), {}, 1_000);
    const listed = (await listPdfCacheEntries())!;
    expect(listed.every(e => !e.pinned)).toBe(true);

    await putCachedPdf('later-pinned', blob(), meta('Later Pinned'), { pinned: true }, 2_000);
    expect(await deletePdfCacheEntries(listed.map(e => e.url))).toBe(1);
    expect([...(await listCachedPdfKeys())]).toEqual([pdfCacheRequestKey('later-pinned')]);
  });

  it('with includePinned, removes it as well', async () => {
    await putCachedPdf('later-pinned', blob(), meta('Later Pinned'), {}, 1_000);
    const listed = (await listPdfCacheEntries())!;
    await putCachedPdf('later-pinned', blob(), meta('Later Pinned'), { pinned: true }, 2_000);
    expect(await deletePdfCacheEntries(listed.map(e => e.url), { includePinned: true })).toBe(1);
    expect([...(await listCachedPdfKeys())]).toEqual([]);
  });
});
