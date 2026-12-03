/**
 * Pure mapping from a Firestore `publishedSongs` doc to the catalog row, and the
 * catalog's title order. Mirrors the backend route it replaces:
 * `catalog_row_from_published_song` (app.py:1163-1208) and `_sort_key_title`
 * (app.py:1655-1671). Pinned against the route by the shared fixture
 * `tests/fixtures/catalog-row-contract.json` (lane 1 owns it; never edit it here).
 * Lane 5 deletes the route and keeps this file: the mapping stays.
 *
 * The sort deliberately does not reuse `titleSortKey` (storage/catalogMergeLogic.ts):
 * that key strips only combining marks and is compared with `localeCompare`, so it
 * disagrees with the route on titles with no ASCII form (the Hebrew fixture title)
 * and on curly double quotes ("The “In” Crowd"). This is an exact port.
 */
import type { SongSummary } from '@/types/catalog';
import { foldQuotes } from '@/utils/textNormalize';
import { normalizeKeyToApi } from '@/utils/keyConvert';

export type PublishedSongDoc = Record<string, unknown>;

const present = (d: PublishedSongDoc, k: string) => Object.prototype.hasOwnProperty.call(d, k) && d[k] !== undefined;
/** Python's `d.get(k)`: absent reads as null, an explicit null stays null. */
const get = (d: PublishedSongDoc, k: string): unknown => (present(d, k) ? d[k] : null);
/** Python's `d.get(k, fallback)`: absent reads as the fallback, an explicit null stays null. */
const getOr = (d: PublishedSongDoc, k: string, fallback: unknown): unknown => (present(d, k) ? d[k] : fallback);

/** A Firestore Timestamp from the JS SDK (duck-typed: no firebase import here). */
export function isFirestoreTimestamp(v: unknown): v is { seconds: number; nanoseconds: number; toDate(): Date } {
  const t = v as { seconds?: unknown; nanoseconds?: unknown; toDate?: unknown } | null;
  return typeof v === 'object' && v !== null && typeof t!.seconds === 'number'
    && typeof t!.nanoseconds === 'number' && typeof t!.toDate === 'function';
}

/** Python truthiness for Firestore values. */
export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (isFirestoreTimestamp(v)) return true;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

/** datetime.isoformat() of a UTC instant: microseconds when non-zero, then +00:00. */
export function pythonUtcIsoformat(seconds: number, nanoseconds: number): string {
  const base = new Date(seconds * 1000).toISOString().slice(0, 19);
  const micros = Math.floor(nanoseconds / 1000);
  return micros === 0 ? `${base}+00:00` : `${base}.${String(micros).padStart(6, '0')}+00:00`;
}

/** One publishedSongs doc as the route's catalog_row_from_published_song maps it (app.py:1163-1208). */
export function publishedSongToSummary(doc: PublishedSongDoc): SongSummary {
  const row: Record<string, unknown> = {};
  row.title = get(doc, 'title');
  row.work_title = get(doc, 'workTitle');
  row.title_qualifier = get(doc, 'titleQualifier');
  const defaultKey = getOr(doc, 'defaultKey', 'c');
  row.default_key = normalizeKeyToApi(typeof defaultKey === 'string' ? defaultKey : 'c');
  row.whatkey_octave = getOr(doc, 'whatkeyOctave', 0);
  row.composer = get(doc, 'composer');
  row.low_note_midi = get(doc, 'lowNoteMidi');
  row.high_note_midi = get(doc, 'highNoteMidi');
  row.score_id = get(doc, 'scoreId');
  row.part_name = get(doc, 'partName');
  row.tempo_style = get(doc, 'tempoStyle');
  row.tempo_source = get(doc, 'tempoSource');
  row.tempo_bpm = get(doc, 'tempoBpm');
  row.tempo_note_value = get(doc, 'tempoNoteValue');
  row.time_signature = get(doc, 'timeSignature');
  row.available_params = getOr(doc, 'availableParams', []);
  row.available_options = get(doc, 'availableOptions');
  row.presets = getOr(doc, 'presets', []);
  row.has_lyrics = getOr(doc, 'hasLyrics', true);
  row.song_id = get(doc, 'songID');
  row.core_modified = get(doc, 'coreModified');
  row.public = pyTruthy(get(doc, 'public'));
  const format = getOr(doc, 'format', 'standard');
  row.format = format;
  row.owner_id = get(doc, 'ownerId');
  if (pyTruthy(get(doc, 'chartId'))) row.chart_id = get(doc, 'chartId');
  if (pyTruthy(get(doc, 'chartSha256'))) row.chart_sha256 = get(doc, 'chartSha256');
  if (pyTruthy(get(doc, 'firstPublishedAt'))) row.first_published_at = get(doc, 'firstPublishedAt');
  if (format === 'barstock') {
    row.chart_content = getOr(doc, 'chartContent', '');
    const updatedAt = get(doc, 'updatedAt');
    if (pyTruthy(updatedAt)) {
      row.updated_at = isFirestoreTimestamp(updatedAt)
        ? pythonUtcIsoformat(updatedAt.seconds, updatedAt.nanoseconds)
        : typeof updatedAt === 'string' ? updatedAt : String(updatedAt);
    }
  }
  return row as unknown as SongSummary;
}

// Python's str.isspace() over ASCII, which str.lstrip() strips.
const PY_ASCII_SPACE = new Set([9, 10, 11, 12, 13, 28, 29, 30, 31, 32]);

/** app._sort_key_title (app.py:1655-1671), exactly. */
export function routeTitleSortKey(title: unknown): string {
  let t = foldQuotes((typeof title === 'string' ? title : '').toLowerCase());
  // encode('ascii', 'ignore') after NFD: every code point above 127 goes.
  t = Array.from(t.normalize('NFD')).filter((c) => c.charCodeAt(0) < 128).join('');
  if (t.startsWith('(')) {
    const close = t.indexOf(')');
    if (close >= 0) {
      let i = close + 1;
      while (i < t.length && PY_ASCII_SPACE.has(t.charCodeAt(i))) i++;
      t = t.slice(i);
    }
  }
  for (const article of ['the ', 'an ', 'a ']) {
    if (t.startsWith(article)) return t.slice(article.length);
  }
  return t;
}

/** A stable sort by routeTitleSortKey; a new array, the input untouched. */
export function sortByRouteTitle<T extends { title?: unknown }>(rows: readonly T[]): T[] {
  return rows
    .map((row, i) => ({ row, i, key: routeTitleSortKey(row.title) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i))
    .map((x) => x.row);
}

/** Map, then sort: what the route returns for the same docs. */
export function snapshotToCatalogRows(docs: readonly PublishedSongDoc[]): SongSummary[] {
  return sortByRouteTitle(docs.map(publishedSongToSummary));
}
