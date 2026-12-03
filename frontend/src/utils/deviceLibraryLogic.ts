// The device library's pure half (Phase 2, docs/superpowers/plans/2026-11-14-device-library-phase-2-the-device-loop.md):
// which hosted rows are the library, where its files live in the public bucket,
// what one pass must fetch, restamp and drop to make the mirror's `rel:` heads
// equal the catalog, and the check that the bucket's Include zip is the set its
// name claims. No fetching and no mirror writes: the loop that runs this plan is
// elsewhere.

import { unzipSync } from 'fflate';
import type { ChartProviders } from '@/components/setlistPrefetch';
import { RELEASE_BUCKET_ORIGIN } from '@/services/releaseDownloadLogic';
import { isReleaseKey, releaseKeyOf, type MirrorHead, type MirroredInclude } from '@/storage/scoreMirrorLogic';
import type { SongSummary } from '@/types/catalog';
import { sha256Hex } from './bundleHash';

/** A hosted row is the library's when its chart id starts here: the five custom rows carry a hash and have no file. */
export const LIBRARY_ID_PREFIX = 'neonscribe/';
/** The catalog provider whose Include version names the zip. */
export const LIBRARY_PROVIDER_KEY = 'standard';

const SHA256_RE = /^[0-9a-f]{64}$/;
const INCLUDE_VERSION_RE = /^[0-9a-f]{12}$/;
const INCLUDE_ENTRY_RE = /^Include\/[A-Za-z0-9._-]+\.ily$/;

/** An Include zip past any of these is refused before the memory is spent (the real set is a few dozen small files). */
const MAX_INCLUDE_ENTRIES = 512;
const MAX_INCLUDE_ENTRY_BYTES = 2 * 1024 * 1024;
const MAX_INCLUDE_TOTAL_BYTES = 16 * 1024 * 1024;

export interface LibraryRow { chartId: string; sha256: string }

/** Hosted rows that have a file in the bucket, one per chart id (the first wins). */
export function libraryRowsOf(rows: readonly SongSummary[]): LibraryRow[] {
  const seen = new Set<string>();
  const out: LibraryRow[] = [];
  for (const r of rows) {
    const chartId = r.chart_id;
    const sha256 = r.chart_sha256;
    if (!chartId?.startsWith(LIBRARY_ID_PREFIX) || !sha256 || !SHA256_RE.test(sha256) || seen.has(chartId)) continue;
    seen.add(chartId);
    out.push({ chartId, sha256 });
  }
  return out;
}

/** providers.standard.includeVersion when it is 12 lowercase hex, else undefined. */
export function libraryIncludeVersionOf(providers: ChartProviders | undefined): string | undefined {
  const v = providers?.[LIBRARY_PROVIDER_KEY]?.includeVersion;
  return v && INCLUDE_VERSION_RE.test(v) ? v : undefined;
}

export function coreUrl(sha256: string): string {
  if (!SHA256_RE.test(sha256)) throw new Error('A Core is named by its sha256: 64 lowercase hex.');
  return `${RELEASE_BUCKET_ORIGIN}/${LIBRARY_ID_PREFIX}cores/${sha256}.ly`;
}

/** A Core's form file: the catalog build writes one per Core, named by the Core's hash. */
export function formUrl(sha256: string): string {
  if (!SHA256_RE.test(sha256)) throw new Error('A form file is named by its Core sha256: 64 lowercase hex.');
  return `${RELEASE_BUCKET_ORIGIN}/${LIBRARY_ID_PREFIX}forms/v1/${sha256}.json`;
}

export function includeZipUrl(includeVersion: string): string {
  if (!INCLUDE_VERSION_RE.test(includeVersion)) throw new Error('An Include zip is named by its version: 12 lowercase hex.');
  return `${RELEASE_BUCKET_ORIGIN}/${LIBRARY_ID_PREFIX}includes/${includeVersion}.zip`;
}

export interface LibraryPlan {
  /** No `rel:` head, or one with another version (`replaces: true`). */
  fetch: (LibraryRow & { replaces: boolean })[];
  /** A head current by hash whose Include version differs: `version` is the head's own (the merge's guard), not the Include version. */
  restamp: { key: string; version: string }[];
  /** `rel:` heads whose chart id no row names. */
  drop: string[];
  /** The mirror held no `rel:` head at all. */
  firstFill: boolean;
}

export function planLibraryPass(rows: readonly LibraryRow[], heads: readonly MirrorHead[], includeVersion: string): LibraryPlan {
  const releaseHeads = new Map<string, MirrorHead>();
  for (const h of heads) if (isReleaseKey(h.key)) releaseHeads.set(h.key, h);

  const fetch: LibraryPlan['fetch'] = [];
  const restamp: LibraryPlan['restamp'] = [];
  const named = new Set<string>();
  for (const r of rows) {
    const key = releaseKeyOf(r.chartId);
    named.add(key);
    const head = releaseHeads.get(key);
    if (!head) fetch.push({ ...r, replaces: false });
    else if (head.version !== r.sha256) fetch.push({ ...r, replaces: true });
    else if (head.includeVersion !== includeVersion) restamp.push({ key, version: head.version });
  }
  const drop = [...releaseHeads.keys()].filter((key) => !named.has(key));
  return { fetch, restamp, drop, firstFill: releaseHeads.size === 0 };
}

/**
 * The bucket's Include zip as the mirror stores it. Throws when it is not the
 * set `includeVersion` names. The version is `compute_include_version` in
 * build_catalog.py: the first 12 hex of the sha256 of each file's name (no
 * folder) then its bytes, in name order. The `files` keys stay the entry names
 * (`Include/utilities.ily`), the names the bundle import stores.
 */
export async function includeSetFromZip(zip: Uint8Array, includeVersion: string): Promise<MirroredInclude> {
  const entries = readEntries(zip);
  const names = Object.keys(entries).sort();
  if (names.length === 0) throw new Error('That Include zip holds no Include files.');
  const bad = names.find((n) => !INCLUDE_ENTRY_RE.test(n));
  if (bad !== undefined) throw new Error(`That Include zip holds a file the Include set does not cover: ${bad}`);

  const parts = names.flatMap((n) => [new TextEncoder().encode(n.slice('Include/'.length)), entries[n]]);
  const bytes = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  if ((await sha256Hex(bytes)).slice(0, 12) !== includeVersion) throw new Error('That Include zip is not the set its name claims.');

  const decoder = new TextDecoder();
  const files: Record<string, string> = {};
  for (const n of names) files[n] = decoder.decode(entries[n]);
  return { includeVersion, files };
}

/** Unzip with the limits checked on each entry's header, before it is inflated. */
function readEntries(zip: Uint8Array): Record<string, Uint8Array> {
  let count = 0;
  let declaredTotal = 0;
  const refused = new Error('That Include zip is too large.');
  try {
    return unzipSync(zip, {
      filter: (file) => {
        if (++count > MAX_INCLUDE_ENTRIES) throw refused;
        if (file.originalSize > MAX_INCLUDE_ENTRY_BYTES) throw refused;
        declaredTotal += file.originalSize;
        if (declaredTotal > MAX_INCLUDE_TOTAL_BYTES) throw refused;
        return true;
      },
    });
  } catch (err) {
    throw err === refused ? err : new Error('That file is not a zip.');
  }
}

export interface LibraryPassResult { fetched: number; replaced: number; missing: number; restamped: number; dropped: number; includeFetched: boolean; firstFill: boolean }

/** The `library_fill` beacon's facts for one finished pass, before the beacon stringifies them. No titles, no file contents. */
export interface LibraryFillEvent {
  mode: 'fill' | 'update';
  fetched: number;
  changed: number;
  restamped: number;
  removed: number;
  missing: number;
  includeVersion: string;
  /** True when the Include zip was downloaded in this pass. */
  includeFetched: boolean;
  ms: number;
}

/**
 * The last missing-only count this browser sent, or null when none is stored,
 * or 'unreadable' when storage cannot be read. Any method may throw; the caller guards.
 */
export interface MissingMemory {
  read(): number | null | 'unreadable';
  write(count: number): void;
  clear(): void;
}

const LAST_MISSING_KEY = 'mf_library_last_missing';

/** The memory in localStorage under one key. Every access is guarded: a blocked store reads 'unreadable'. */
export function localStorageMissingMemory(): MissingMemory {
  return {
    read() {
      try {
        const raw = localStorage.getItem(LAST_MISSING_KEY);
        if (raw === null) return null;
        const n = Number(raw);
        return Number.isInteger(n) && n > 0 ? n : 'unreadable';
      } catch {
        return 'unreadable';
      }
    },
    write(count) { localStorage.setItem(LAST_MISSING_KEY, String(count)); },
    clear() {
      try { localStorage.removeItem(LAST_MISSING_KEY); } catch { /* nothing to clear */ }
    },
  };
}

/**
 * The beacon row for a pass, or null for none. Never throws.
 *
 * Every app load runs an update check, and a Core the bucket does not hold yet
 * is not written to the mirror, so the next load plans it again. So `missing`
 * alone is not news:
 * - A pass that fetched, restamped or removed something, or downloaded the
 *   Include zip, always sends (with `missing` as a field).
 * - A pass whose only news is missing Cores (an update, or a first fill that
 *   fetched nothing) sends only when its count differs from the last count sent
 *   this way, kept in `memory`. If the memory cannot be read or written, it
 *   sends nothing.
 * - A pass with nothing missing clears the memory, so a new outage reports again.
 * - A pass that did nothing sends nothing.
 */
export function libraryPassEvent(result: LibraryPassResult, includeVersion: string, ms: number, memory: MissingMemory): LibraryFillEvent | null {
  const { fetched, replaced, missing, restamped, dropped, includeFetched, firstFill } = result;
  const event: LibraryFillEvent = {
    mode: firstFill ? 'fill' : 'update',
    fetched, changed: replaced, restamped, removed: dropped, missing,
    includeVersion, includeFetched, ms: Math.round(ms),
  };
  const didWork = fetched > 0 || restamped > 0 || dropped > 0 || includeFetched;
  try {
    if (missing === 0) {
      memory.clear();
      return didWork ? event : null;
    }
    if (didWork) {
      // Sent; remember the count so the same shortfall on the next load is not news again.
      try { memory.write(missing); } catch { /* the row still goes */ }
      return event;
    }
    const last = memory.read();
    if (last === 'unreadable' || last === missing) return null;
    memory.write(missing); // before the send: a store that cannot hold it would send on every load
    return event;
  } catch {
    return didWork ? event : null;
  }
}

const MAX_SKIP_MESSAGE = 160;

/** The `library_skipped` beacon's facts: the error's message on one line, cut to 160 characters. */
export function librarySkipEvent(err: unknown): { message: string } {
  let text: string;
  try {
    text = err instanceof Error ? err.message : String(err);
  } catch {
    text = '';
  }
  const message = text.replace(/\s+/g, ' ').trim().slice(0, MAX_SKIP_MESSAGE);
  return { message: message || 'unknown error' };
}

/** One line for a pass that did something, null for a pass that did nothing. */
export function libraryPassLine(result: LibraryPassResult, includeVersion: string, ms: number): string | null {
  const { fetched, replaced, missing, restamped, dropped, includeFetched, firstFill } = result;
  if (fetched === 0 && missing === 0 && restamped === 0 && dropped === 0 && !includeFetched) return null;
  return `[library] ${firstFill ? 'fill' : 'update'}: ${fetched} fetched (${replaced} changed), ${restamped} restamped, ${dropped} removed, ${missing} missing, Include ${includeVersion}, ${(ms / 1000).toFixed(1)} s`;
}

export interface FormPassPlan {
  /** Core hashes whose form file is not held, one each, in row order. */
  fetch: string[];
  /** Held form keys that no row's hash names, in held order. */
  drop: string[];
}

/** Which form files to fetch and drop so the held forms are the rows' Core hashes. Pure: an empty row list drops everything, so the pass guards it. */
export function planFormPass(rows: readonly LibraryRow[], held: readonly string[]): FormPassPlan {
  const heldSet = new Set(held);
  const named = new Set(rows.map((r) => r.sha256));
  return {
    fetch: [...named].filter((sha256) => !heldSet.has(sha256)),
    drop: held.filter((key) => !named.has(key)),
  };
}

export interface FormPassResult { fetched: number; missing: number; dropped: number; stopped: boolean }

/** One line for a form pass that did something, null for one that did nothing. */
export function formPassLine(result: FormPassResult, ms: number): string | null {
  const { fetched, missing, dropped, stopped } = result;
  if (fetched === 0 && missing === 0 && dropped === 0) return null;
  return `[forms] ${fetched} fetched, ${missing} missing, ${dropped} removed, ${(ms / 1000).toFixed(1)} s${stopped ? ', stopped' : ''}`;
}
