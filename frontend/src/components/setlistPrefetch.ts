// Pure logic extracted from SetlistViewer.tsx prefetch scheduling

import type { SetlistItem } from '@/types/setlist';
import { resolveItemKey, resolveItemOctaveOffset, resolveItemPdfConfig, resolveItemTempoBpm, resolveItemTimeSignature } from '@/types/setlist';
import type { PdfMetadata } from '@/types/app';
import { type Instrument, type SongSummary } from '@/types/catalog';
import { routeRow, type RowRoute, type StandInContext } from './setlistRowLogic';
import type { ServiceWorkerStatus } from '@/services/serviceWorkerStatus';
import { mergeRenderParams, TWO_LEVEL_PARAM_NAMES, type RenderParams } from '@/utils/chartLayout';
import { pdfRowSaved, type PdfRowRef } from '@/utils/offlinePdfLogic';
import type { PdfHead } from '@/storage/scoreMirrorLogic';

export interface IndexedItem {
  item: SetlistItem;
  index: number;
}

/** Filter set breaks and return song items with their original indices */
export function getSongItems(items: SetlistItem[]): IndexedItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.isSetBreak);
}

/** Split items into batches of the given size */
export function buildBatches<T>(items: T[], batchSize: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    batches.push(items.slice(i, i + batchSize));
  }
  return batches;
}

/**
 * Indices to prefetch: the anchor song ± `window` songs, where positions
 * count songs (set breaks are skipped). A null anchor — setlist just
 * opened, nothing viewed yet — yields the first `window + 1` songs.
 * Ordered nearest-first so the charts the user is most likely to open
 * next are fetched first. (#160)
 */
export function computePrefetchWindow(items: SetlistItem[], anchor: number | null, window = 3): number[] {
  const songIndices = getSongItems(items).map(({ index }) => index);
  const pos = anchor === null ? -1 : songIndices.indexOf(anchor);
  if (pos === -1) return songIndices.slice(0, window + 1);
  const lo = Math.max(0, pos - window);
  const hi = Math.min(songIndices.length - 1, pos + window);
  return songIndices
    .slice(lo, hi + 1)
    .sort((a, b) => Math.abs(a - anchor!) - Math.abs(b - anchor!));
}

/**
 * Whether the generate route may be called for this row. The background window
 * prefetch only asks the server for a row that resolved to a catalog entry: a
 * `generate` route with no entry is the title fallback, which also catches a
 * row whose catalog entry has not arrived yet (a BarStock chart then 404s at S3,
 * #876). Such a row stays pending and is re-evaluated when the catalog changes.
 * An explicit Save offline (`pin`) keeps the title path, since it is the user's
 * own request and the offline count includes those rows.
 */
export function isWindowPrefetchable(route: RowRoute, opts: { pin: boolean }): boolean {
  return route.route === 'generate' && (route.entry !== undefined || opts.pin);
}

/** Per-source provider info from the catalog response. */
export interface ChartProvider {
  includeVersion?: string | null;
}
export type ChartProviders = Record<string, ChartProvider | undefined>;

/**
 * Version token for a chart: the song's core_modified plus its provider's
 * includeVersion — the same two values the backend compares against S3
 * metadata to decide a cached PDF is stale (#163). Folding it into the fetch
 * signature means an upstream Core/Include push invalidates persisted cache
 * entries naturally instead of waiting out the 24h TTL.
 */
export function chartVersionToken(
  entry: { core_modified?: string | null; format?: string } | undefined,
  providers: ChartProviders | undefined,
): string {
  const source = entry?.format === 'custom' ? 'custom' : 'standard';
  return `${entry?.core_modified ?? ''}|${providers?.[source]?.includeVersion ?? ''}`;
}

/**
 * The `chartVersion` a setlist row signs with (itemFetchSignature). For a row
 * that is not a stand-in it is chartVersionToken exactly, so every existing
 * signature and every offline-pinned blob keyed by one stays byte-identical.
 * For a stand-in route (chart import Phase 3, Part B) the stand-in's song id is
 * appended: two charts of one song can share a version token, and the row's
 * cached PDF must change when the chart standing in does. Used by every
 * signature site (window prefetch, the engraved prefetch, the open, the
 * last-saved fallback, Save offline's expected keys), so they cannot disagree.
 */
export function rowChartVersion(
  entry: { core_modified?: string | null; format?: string } | undefined,
  providers: ChartProviders | undefined,
  standIn?: { entry: Pick<SongSummary, 'song_id'> },
): string {
  const token = chartVersionToken(entry, providers);
  return standIn ? `${token}|${standIn.entry.song_id}` : token;
}

/**
 * The params slot of itemFetchSignature (#987, #1030): one spelling per
 * drawing. The personal Layout and Hide lyrics names merged under the item's
 * own params (mergeRenderParams, the same merge every render request makes,
 * which drops a two-level name that is not `true`), keys sorted, undefined
 * when empty. So an item whose own choice decides Layout and Lyrics has one
 * key under every preference, an explicit Compact stored with
 * `noSectionBreaks: false` and an untouched item under a Compact preference
 * share one key, and an explicit Spacious with lyrics shown signs like an
 * untouched item with no preference. Names outside the two-level set are kept
 * exactly as stored (a `false` included), since the request carries them as
 * they are; they are never read from `personal` (printNoteNames is a known
 * gap). Before #1030 the item's params were kept in stored order when the
 * preference added nothing, so a chart saved offline under that spelling
 * reads as missing once and is fetched again.
 */
function signatureParams(own: RenderParams | undefined, personal: RenderParams | undefined): RenderParams | undefined {
  const twoLevel: RenderParams = {};
  for (const name of TWO_LEVEL_PARAM_NAMES) {
    if (personal && personal[name] !== undefined) twoLevel[name] = personal[name];
  }
  const merged = mergeRenderParams(twoLevel, own);
  const names = Object.keys(merged).sort();
  if (names.length === 0) return undefined;
  const sorted: RenderParams = {};
  for (const name of names) sorted[name] = merged[name];
  return sorted;
}

/**
 * Identity of a fetched chart for one setlist item. When this matches, the
 * cached PDF blob is still valid; Firestore listener re-emits change array
 * identity without changing content, so compare this instead of `items`.
 * `chartVersion` comes from chartVersionToken; '' when the catalog hasn't
 * resolved (entries cached without a version age out via TTL).
 *
 * `effectiveKey` overrides the item's own key when the reader's per-user
 * override applies (#300, book-bound setlists). Omitting it reproduces the
 * item key exactly, so every non-book signature — and every book signature
 * with no override — is byte-identical to the pre-#300 one and existing
 * cached blobs keep hitting.
 *
 * `personal` (#987) is the player's personal render params. Only its two-level
 * names (the three layout names and hideLyrics) can change the signature, since
 * they change what the server draws, and only where the item's own choice does
 * not already decide them; see signatureParams.
 */
export function itemFetchSignature(
  item: SetlistItem,
  instrument: Instrument,
  chartVersion = '',
  effectiveKey?: string | null,
  personal?: RenderParams,
): string {
  return JSON.stringify([
    item.id,
    item.songTitle,
    effectiveKey === undefined ? resolveItemKey(item) : effectiveKey,
    resolveItemOctaveOffset(item),
    signatureParams(resolveItemPdfConfig(item).params, personal),
    instrument.transposition,
    instrument.clef,
    chartVersion,
    // The retired clef-displacement slot, kept as '' so every signature (and
    // every offline-pinned blob keyed by one) is byte-identical to before.
    '',
  ]);
}

/**
 * Cache key for a PDF engraved on the device. Separate key space from
 * itemFetchSignature (leading 'engraved' tag; the server signature starts with
 * an item id, so the two can never collide). Folds in everything that changes
 * the engraving: the chart version, the Include hash, and the rendition
 * (concert key, octave, params, instrument transposition and clef), and the
 * wrapper's base octave when it is not 0 (the bundle manifest and the catalog
 * may disagree about it; a 0 leaves the key as it was). Params are
 * sorted so insertion order never changes the key. Pure. An empty version
 * (an edited copy has no sha256) is refused: the caller passes sha256(text).
 */
export function renditionCacheKey(input: {
  chartId: string;
  version: string;
  includeVersion: string;
  concertKey: string;
  octaveOffset: number;
  baseOctave?: number;
  params: Record<string, string | boolean>;
  instrument: { transposition: string; clef: string };
  /** The engraved subtitle (#232), given only when it is not the preset label alone that every
   *  older key was drawn with; absent leaves the key as it was. */
  subtitle?: string;
  /** True when the wrapper wrote the engraving date (#232); absent or false leaves the key as it was. */
  dated?: boolean;
}): string {
  if (input.version === '') throw new Error('renditionCacheKey: version is empty; pass sha256(text) for an edited copy');
  const params = Object.keys(input.params)
    .sort()
    .map(name => [name, input.params[name]]);
  return JSON.stringify([
    'engraved',
    input.chartId,
    input.version,
    input.includeVersion,
    input.concertKey,
    input.octaveOffset,
    params,
    input.instrument.transposition,
    input.instrument.clef,
    ...(input.baseOctave ? [input.baseOctave] : []),
    // Tagged so it can never read as a base octave in an older key's last slot.
    ...(input.subtitle !== undefined ? [`subtitle:${input.subtitle}`] : []),
    // A tag, never the day: a dated PDF stays a hit on later days.
    ...(input.dated ? ['dated'] : []),
  ]);
}

/**
 * Leak 7: a cached chart's metadata was built when it was fetched; the item's
 * tempo override may have changed since (metronome persist, SetlistViewer's
 * tempo edit). Tempo is deliberately NOT in itemFetchSignature — it does not
 * change the engraving, and the signature also keys offline-pinned blobs — so
 * every cache hit re-applies the item's CURRENT tempo, falling back to the
 * catalog's, exactly as the tap path builds fresh metadata.
 */
export function withItemTempo(
  metadata: PdfMetadata,
  item: SetlistItem,
  catalogEntry?: Pick<SongSummary, 'tempo_bpm' | 'time_signature'> | null,
): PdfMetadata {
  return {
    ...metadata,
    tempoBpm: resolveItemTempoBpm(item) ?? catalogEntry?.tempo_bpm ?? null,
    timeSignature: resolveItemTimeSignature(item) ?? catalogEntry?.time_signature ?? null,
  };
}

// --- Persistent PDF cache helpers (#160 part 2) ---
// Pure pieces of pdfCacheStorage.ts, kept here so they're testable without
// the browser Cache API.

/** Synthetic Request URL for a fetch signature — the Cache API key. */
export function pdfCacheRequestKey(sig: string): string {
  return `/__pdf-cache/${encodeURIComponent(sig)}`;
}

/** True while a stored entry is within its TTL. Bad/missing storedAt = stale. */
export function isCacheEntryFresh(storedAt: number, now: number, ttlMs: number): boolean {
  return Number.isFinite(storedAt) && storedAt > 0 && now - storedAt < ttlMs;
}

export interface CacheEntryInfo {
  url: string;
  storedAt: number;
  /**
   * Written by an explicit "Save offline" rather than the opportunistic window
   * prefetch. Pinned entries never expire by TTL and are evicted only when the
   * pinned set itself overflows — the motivating case is "saved at home,
   * opened at a gig a week later with no network", which the 24h TTL used to
   * delete out from under the user (#252).
   */
  pinned?: boolean;
}

/**
 * URLs to delete from the persistent cache.
 *
 * Unpinned (window-prefetch) entries: every expired one, plus the oldest fresh
 * ones beyond `maxUnpinned`. Pinned (saved-offline) entries: never expired by
 * TTL — only the oldest beyond `maxPinned`, so a runaway can't fill the disk.
 * The two budgets are separate so browsing a second setlist can never evict a
 * setlist the user deliberately saved.
 */
export function selectCacheEvictions(
  entries: CacheEntryInfo[],
  now: number,
  ttlMs: number,
  maxUnpinned: number,
  maxPinned: number,
): string[] {
  const oldestFirst = (a: CacheEntryInfo, b: CacheEntryInfo) => a.storedAt - b.storedAt;

  const unpinned = entries.filter(e => !e.pinned);
  const expired = unpinned.filter(e => !isCacheEntryFresh(e.storedAt, now, ttlMs));
  const fresh = unpinned
    .filter(e => isCacheEntryFresh(e.storedAt, now, ttlMs))
    .sort(oldestFirst);
  const unpinnedOverflow = fresh.slice(0, Math.max(0, fresh.length - maxUnpinned));

  const pinned = entries.filter(e => e.pinned).sort(oldestFirst);
  const pinnedOverflow = pinned.slice(0, Math.max(0, pinned.length - maxPinned));

  return [...expired, ...unpinnedOverflow, ...pinnedOverflow].map(e => e.url);
}

// --- "Cache this setlist" for offline (#256) ---

/**
 * Original indices of the items that need a PDF pre-cached: every non-break
 * song EXCEPT barstock charts and, unless the account keeps PDFs, uploaded PDFs.
 * Barstock renders client-side from Firestore / catalog data — it has no PDF, so
 * it's excluded from the "n of m" count and the caching loop. An uploaded PDF
 * (#drv, slice 1 of docs/user-held-data.md) lives in the user's own storage —
 * there is nothing to generate or backend-cache — but when the account keeps PDFs
 * on the device (`ctx.keepsPdfs`, Save offline for uploaded PDFs) a `pdf` route
 * is counted, and its copy is held in the device's PDF store, not in this cache
 * (see ExpectedCacheEntry.pdf). Without `keepsPdfs` it is excluded as before.
 * A Drive-held LilyPond chart is excluded
 * too: the setlist does open it, but by rendering it on demand through the
 * render route, which keeps nothing to pre-cache or hold offline. Songs missing from the catalog are
 * still included (they fall back to the standard PDF render path in the viewer).
 * A `drv:` row whose file is not on this device is not held: there is nothing
 * here to render or cache (chart library stage 1).
 *
 * `engravesHere` (render on device): a Drive-held LilyPond chart the browser
 * engraves from its score mirror counts too, since the engraved PDF fills the
 * same cache. Not passed by SetlistViewer yet: its prefetch and open still
 * refuse a Drive-held LilyPond row, so counting one there would leave the
 * offline count permanently short.
 *
 * `ctx` is the row open's own routing context: `driveListed`, so a row the
 * prefetch refuses while the Drive list loads is not counted, and `standIn`
 * (chart import Phase 3, Part B), the reader's own chart of the song for a row
 * they do not hold, so Save offline keeps what the row opens. A `not-held` PDF
 * line is a `refuse` route and is never counted; a stand-in PDF line is a `pdf`
 * route and is counted with `keepsPdfs`.
 */
export function selectCacheableSongIndices(
  items: SetlistItem[],
  catalog: SongSummary[],
  engravesHere?: (entry: SongSummary) => boolean,
  ctx: { driveListed?: boolean; standIn?: StandInContext; keepsPdfs?: boolean } = {},
): number[] {
  return getSongItems(items)
    // The generate route has a PDF to pre-cache: a hosted LilyPond chart, or a
    // row whose title the catalog does not know (the PDF path by title).
    .filter(({ item }) => {
      const route = routeRow(item, catalog, undefined, ctx);
      return route.route === 'generate'
        || (route.route === 'render' && engravesHere?.(route.entry) === true)
        || (route.route === 'pdf' && ctx.keepsPdfs === true);
    })
    .map(({ index }) => index);
}

/** One chart that is not in the offline cache, with enough to name it. */
export interface OfflineCacheMiss {
  index: number;
  title: string;
}

/**
 * `idle`      — never saved (or the save marker is gone): call to action.
 * `checking`  — probing the Cache API for what's actually stored.
 * `caching`   — a save/retry run is in flight.
 * `saved`     — every cacheable chart is verified present in the Cache API.
 * `partial`   — some are missing; `misses` names them and drives retry.
 *
 * `saved`/`partial` are reported from a real Cache API probe, never from a
 * localStorage boolean. Before #252 the button said "Saved offline" purely
 * because a marker existed — it kept saying that after the 24h TTL had
 * deleted every entry, which is exactly the lie an offline user cannot afford.
 */
export type OfflineCacheStatus = 'idle' | 'checking' | 'caching' | 'saved' | 'partial';

export interface OfflineCacheState {
  status: OfflineCacheStatus;
  /** Charts verified present (or cached so far during a run). */
  done: number;
  /** Cacheable charts in this setlist (barstock and set breaks excluded). */
  total: number;
  misses: OfflineCacheMiss[];
}

export const IDLE_OFFLINE_STATE: OfflineCacheState = {
  status: 'idle', done: 0, total: 0, misses: [],
};

/** Button copy for the offline-cache control. */
export function offlineCacheLabel(s: OfflineCacheState): string {
  switch (s.status) {
    case 'checking':
      return 'Checking…';
    case 'caching':
      return `Caching ${s.done}/${s.total}…`;
    case 'saved':
      return `Saved offline (${s.total})`;
    case 'partial':
      return `Save ${s.misses.length} missing`;
    default:
      return 'Save offline';
  }
}

/** True when the control should read as "already cached" (check state). */
export function offlineCacheIsSaved(s: OfflineCacheState): boolean {
  return s.status === 'saved';
}

/**
 * Sub-label naming what is missing, so a partial save is actionable rather
 * than a bare count. Up to three titles, then "+N more".
 */
export function offlineCacheDetail(s: OfflineCacheState): string | null {
  if (s.status !== 'partial' || s.misses.length === 0) return null;
  const names = s.misses.slice(0, 3).map(m => m.title);
  const rest = s.misses.length - names.length;
  const list = rest > 0 ? `${names.join(', ')} +${rest} more` : names.join(', ');
  return `${s.done}/${s.total} cached — missing: ${list}`;
}

/** Shown under Save offline when this visitor has no service worker (#359). */
export const OFFLINE_UNAVAILABLE_NOTICE = 'Offline saving is unavailable in this browser';

/**
 * With no service worker the app shell is not precached, so a saved setlist
 * cannot open after a reload with no network: the charts would land in the
 * Cache API but the app itself will not boot. Say so as soon as the
 * registration is known to have failed, with Save offline disabled beside it
 * (setlistTitleActions), rather than after a download that cannot deliver.
 * Nothing while the registration is pending (always, in dev).
 */
export function offlineUnavailableNotice(sw: ServiceWorkerStatus): string | null {
  return sw === 'unavailable' ? OFFLINE_UNAVAILABLE_NOTICE : null;
}

/**
 * Indices a "Save offline" tap should fetch: only the known misses when we
 * have a verified partial state, otherwise everything. This is what makes a
 * 125-song save resumable — a failed run retries 7 charts, not 125.
 */
export function offlineRetryIndices(s: OfflineCacheState, allCacheable: number[]): number[] {
  if (s.status === 'partial' && s.misses.length > 0) {
    const missing = new Set(s.misses.map(m => m.index));
    return allCacheable.filter(i => missing.has(i));
  }
  return allCacheable;
}

/** One cacheable chart and the cache key its blob would be stored under. */
export interface ExpectedCacheEntry {
  index: number;
  title: string;
  /** `pdfCacheRequestKey(itemFetchSignature(...))` — a path, not a full URL. '' for an entry with `pdf`. */
  key: string;
  /** An uploaded PDF, kept in the device's PDF store rather than the Cache API: judged by the heads, not the keys. */
  pdf?: PdfRowRef;
}

/**
 * Compare what the setlist expects against what the Cache API actually holds.
 * `presentKeys` are cache-key paths (the storage layer strips origin off
 * `Request.url` before handing them over). An entry with `pdf` is present when
 * `pdfRowSaved` finds it among `heads`.
 */
export function summarizeOfflineCache(
  expected: ExpectedCacheEntry[],
  presentKeys: Set<string>,
  heads: readonly PdfHead[] = [],
): OfflineCacheState {
  const misses = expected
    .filter(e => !(e.pdf ? pdfRowSaved(e.pdf, heads) : presentKeys.has(e.key)))
    .map(({ index, title }) => ({ index, title }));
  return {
    status: misses.length === 0 ? 'saved' : 'partial',
    done: expected.length - misses.length,
    total: expected.length,
    misses,
  };
}

/** Build initial prefetch status map (all non-break items → 'pending') */
export function buildInitialStatus(items: SetlistItem[]): Record<number, 'pending'> {
  const status: Record<number, 'pending'> = {};
  items.forEach((item, i) => {
    if (!item.isSetBreak) {
      status[i] = 'pending';
    }
  });
  return status;
}
