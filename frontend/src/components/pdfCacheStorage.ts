// Persistent PDF cache via the browser Cache API (#160 part 2, #252).
//
// SetlistViewer's in-memory blob cache dies with the component, so reopening
// a setlist mid-gig re-fetched every chart. This layer survives reopen and
// page reload. Entries are keyed by the item fetch signature, so any change
// to key/octave/options/instrument misses naturally.
//
// Two tiers, because they have opposite lifetimes:
//
//   - Opportunistic (window prefetch): 24h TTL, capped at
//     PDF_CACHE_MAX_ENTRIES, oldest evicted first. Unchanged from #160.
//   - Pinned ("Save offline", #252): no TTL, its own PDF_CACHE_MAX_PINNED
//     budget. The motivating case is "saved at home, opened at a gig days later
//     with no network" — under a 24h TTL every entry was deleted on read long
//     before the user got there, which made the feature a no-op for its stated
//     purpose. Staleness is still handled correctly without a TTL: the fetch
//     signature folds in `chartVersion`, so an upstream Core/include push
//     changes the key and the old blob is simply never matched.
//
// Every function is fail-soft: when the Cache API is unavailable (private
// browsing, insecure context) or throws (quota), callers fall back to the
// existing network path. Pure logic lives in setlistPrefetch.ts.

import type { PdfMetadata } from '@/types/app';
import { normalizeAvailableOptions } from '@/types/catalog';
import {
  pdfCacheRequestKey,
  isCacheEntryFresh,
  selectCacheEvictions,
  type CacheEntryInfo,
} from './setlistPrefetch';

const CACHE_NAME = 'musicforge-pdf-v1';
const STORED_AT_HEADER = 'x-mf-stored-at';
const PINNED_HEADER = 'x-mf-pinned';
// Metadata is URI-encoded JSON: header values must be ISO-8859-1-safe and
// song titles carry diacritics ("Água de Beber").
const META_HEADER = 'x-mf-meta';

export const PDF_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const PDF_CACHE_MAX_ENTRIES = 150;
// Eric's ask on #252 is a setlist per book, and the largest single book is 125
// charts — the old shared 150 cap meant saving a second book silently evicted
// the first. Pinned charts get their own budget sized for several books.
export const PDF_CACHE_MAX_PINNED = 900;

export interface StoredPdf {
  blob: Blob;
  metadata: PdfMetadata;
  pinned: boolean;
  /** When the entry was written, ms since the epoch (NaN when the header is missing). */
  storedAt: number;
}

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined';
}

/** Cache-key path for a stored Request, origin stripped (see summarizeOfflineCache). */
function keyPathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

export async function getCachedPdf(sig: string, now = Date.now()): Promise<StoredPdf | null> {
  if (!cacheAvailable()) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const key = pdfCacheRequestKey(sig);
    const response = await cache.match(key);
    if (!response) return null;

    const pinned = response.headers.get(PINNED_HEADER) === '1';
    const storedAt = Number(response.headers.get(STORED_AT_HEADER));
    // Pinned entries never expire — see the tier note at the top of the file.
    if (!pinned && !isCacheEntryFresh(storedAt, now, PDF_CACHE_TTL_MS)) {
      await cache.delete(key);
      return null;
    }

    const metaRaw = response.headers.get(META_HEADER);
    if (!metaRaw) return null;
    // Untyped JSON written by whichever bundle stored this entry — possibly an
    // old one, and pinned entries never expire. Re-normalize `availableOptions`
    // on the way out: bundles before this fix persisted the raw partial wire
    // shape (a choices-only song with no `toggles` key), which crashes Chart
    // Options. `PdfMetadata` promises the complete shape; make that true here.
    const metadata = JSON.parse(decodeURIComponent(metaRaw)) as PdfMetadata;
    return {
      blob: await response.blob(),
      metadata: {
        ...metadata,
        availableOptions: normalizeAvailableOptions(metadata.availableOptions),
      },
      pinned,
      storedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Store a rendered chart. Resolves `true` only when the write actually landed —
 * the "Save offline" path awaits this so its n/N count reflects bytes in the
 * Cache API rather than successful downloads. (Quota exhaustion used to be
 * swallowed here while the UI still counted the chart as saved.)
 */
export async function putCachedPdf(
  sig: string,
  blob: Blob,
  metadata: PdfMetadata,
  options: { pinned?: boolean } = {},
  now = Date.now(),
): Promise<boolean> {
  if (!cacheAvailable()) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    const key = pdfCacheRequestKey(sig);
    // Pinning is sticky: an opportunistic write NEVER downgrades an entry the
    // user deliberately saved. The window prefetch is fire-and-forget, so its
    // put can land after a "Save offline" put for the same signature — without
    // this the chart would silently drop back into the 24h TTL tier and be
    // gone by the gig (#252).
    let pinned = options.pinned === true;
    if (!pinned) {
      const existing = await cache.match(key);
      if (existing?.headers.get(PINNED_HEADER) === '1') pinned = true;
    }
    const headers = new Headers({
      'content-type': 'application/pdf',
      // The size reader in listPdfCacheEntries takes this instead of reading
      // every body; entries written before it existed still fall back to that.
      'content-length': String(blob.size),
      [STORED_AT_HEADER]: String(now),
      [META_HEADER]: encodeURIComponent(JSON.stringify(metadata)),
    });
    if (pinned) headers.set(PINNED_HEADER, '1');
    await cache.put(key, new Response(blob, { headers }));
    if (now - lastSweepAt >= SWEEP_THROTTLE_MS) {
      lastSweepAt = now;
      await evictOverflow(cache, now);
    }
    return true;
  } catch {
    // Quota exceeded or private mode — the in-memory cache still works.
    return false;
  }
}

/**
 * Cache-key paths currently stored, for verifying a saved setlist. One
 * `cache.keys()` call, no bodies read — cheap enough to run on setlist open,
 * which is what lets the button report evidence instead of intent.
 */
export async function listCachedPdfKeys(): Promise<Set<string>> {
  if (!cacheAvailable()) return new Set();
  try {
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    return new Set(keys.map(request => keyPathOf(request.url)));
  } catch {
    return new Set();
  }
}

/** One stored chart, as the Settings "Offline charts" panel sees it (#528). */
export interface PdfCacheEntry {
  /** The stored Request URL, absolute; `deletePdfCacheEntries` takes it back. */
  url: string;
  pinned: boolean;
  /** Content-Length when the stored response carries a usable one, else the body's size. */
  bytes: number;
}

async function storedSize(response: Response): Promise<number> {
  const header = Number(response.headers.get('content-length'));
  if (response.headers.has('content-length') && Number.isFinite(header) && header >= 0) return header;
  try {
    return (await response.blob()).size;
  } catch {
    return 0;
  }
}

/**
 * Every stored chart with its tier and size, for the Settings panel (#528).
 * `null` means the Cache API is missing or refused to open (a private window),
 * which the panel reports as such rather than as an empty cache. Expired
 * unpinned entries are listed too: they still hold bytes until a read or a
 * sweep deletes them, and Clear removes them with the rest.
 */
export async function listPdfCacheEntries(): Promise<PdfCacheEntry[] | null> {
  if (!cacheAvailable()) return null;
  let cache: Cache;
  try {
    cache = await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
  try {
    const entries: PdfCacheEntry[] = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (!response) continue;
      entries.push({
        url: request.url,
        pinned: response.headers.get(PINNED_HEADER) === '1',
        bytes: await storedSize(response),
      });
    }
    return entries;
  } catch {
    // A read that fails part-way would undercount; offer nothing instead.
    return null;
  }
}

/**
 * Delete the given stored charts (URLs from `listPdfCacheEntries`). Resolves how
 * many went. Each entry's pinned header is read again at delete time and a
 * pinned one is skipped unless `includePinned`: the list may be older than the
 * cache, because Save offline keeps running after the setlist page unmounts and
 * another tab can pin the same chart, both re-storing it as pinned at the same
 * URL. A plain Clear must never take a saved-offline chart (#528 ruling 6).
 * "Never" is as strong as the Cache API allows: `match` and `delete` are two
 * operations with no transaction, so a Save offline re-pin that lands between
 * them is still deleted after Save offline reported success. Re-reading per URL
 * narrows that window from the age of the list to one storage operation; it
 * cannot close it.
 */
export async function deletePdfCacheEntries(
  urls: readonly string[],
  options: { includePinned?: boolean } = {},
): Promise<number> {
  if (!cacheAvailable() || urls.length === 0) return 0;
  try {
    const cache = await caches.open(CACHE_NAME);
    const results = await Promise.all(urls.map(async (url) => {
      try {
        if (!options.includePinned) {
          const current = await cache.match(url);
          if (current?.headers.get(PINNED_HEADER) === '1') return false;
        }
        return await cache.delete(url);
      } catch {
        return false;
      }
    }));
    return results.filter(Boolean).length;
  } catch {
    return 0;
  }
}

/**
 * Ask the browser to exempt this origin from routine eviction. Safari clears
 * Cache API storage for sites not interacted with for ~7 days, which is
 * precisely the save-at-home-play-later gap. Best effort: Chrome grants on
 * engagement heuristics, Safari effectively only for installed web apps, and a
 * denial is not an error — the save still works, it is just evictable.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/**
 * Sweeping reads the headers of every stored entry, so doing it on each put
 * turned a 125-chart save into ~10^5 cache reads once the pinned budget grew.
 * Throttle it; the save path calls `sweepPdfCache` once when it finishes.
 */
const SWEEP_THROTTLE_MS = 30_000;
let lastSweepAt = 0;

/** Force an eviction sweep now (used after a bulk save). Fail-soft. */
export async function sweepPdfCache(now = Date.now()): Promise<void> {
  if (!cacheAvailable()) return;
  try {
    lastSweepAt = now;
    await evictOverflow(await caches.open(CACHE_NAME), now);
  } catch {
    // Nothing to do — the cap is a disk-usage guard, not correctness.
  }
}

/** Test seam — lets a suite exercise the sweep without waiting out the throttle. */
export function resetPdfCacheSweepThrottle(): void {
  lastSweepAt = 0;
}

/** Sweep only when over a cap; expired unpinned entries also die on read. */
async function evictOverflow(cache: Cache, now: number): Promise<void> {
  const keys = await cache.keys();
  if (keys.length <= PDF_CACHE_MAX_ENTRIES) return;

  const entries: CacheEntryInfo[] = [];
  for (const request of keys) {
    const response = await cache.match(request);
    entries.push({
      url: request.url,
      storedAt: Number(response?.headers.get(STORED_AT_HEADER)),
      pinned: response?.headers.get(PINNED_HEADER) === '1',
    });
  }
  const evictions = selectCacheEvictions(
    entries, now, PDF_CACHE_TTL_MS, PDF_CACHE_MAX_ENTRIES, PDF_CACHE_MAX_PINNED,
  );
  await Promise.all(evictions.map(url => cache.delete(url)));
}
