import type { SongSummary } from '@/types/catalog';
import type { CollectionEntry, StoredChart, StoredCollection } from './driveTypes';
import { parseHeaderFields } from '@/lib/chartParser';
import { foldQuotes, stripDiacritics, stripLeadingArticle, stripLeadingParenthetical } from '@/utils/textNormalize';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { collectionEntrySongId, driveSongId } from '@/types/chartRef';
import { readHeaderField } from '@/lib/barstockHeaderLogic';

/**
 * Full-title sort key mirroring the backend's `_sort_key_title` (app.py) and
 * the retired iOS app's `SortKeyUtils.swift`: fold quote look-alikes, strip diacritics,
 * strip a leading parenthesized prefix, strip a leading article, lowercase.
 * `sortLetter` (textNormalize.ts) only exposes the first letter for the
 * alphabet sidebar — this is the same rule applied to the whole title so
 * Drive charts interleave into the catalog in the same order the backend
 * would return them in.
 */
export function titleSortKey(title: string): string {
  const folded = stripDiacritics(foldQuotes(title)).toLowerCase();
  return stripLeadingArticle(stripLeadingParenthetical(folded));
}

/** Chart-form or word-form key from a barstock header to API form ('f', 'ef'). Missing/unrecognized falls back to 'c'. */
function keyFromHeader(chartKey: string | undefined): string {
  if (!chartKey) return 'c';
  return normalizeKeyToApi(chartKey) || 'c';
}

/** #721: the header's tempo as the backend accepts it (a leading integer, 20–400), else null. */
function tempoFromHeader(content: string): number | null {
  const raw = readHeaderField(content, 'tempo');
  if (raw === null) return null;
  // Like parseHeaderFields: the leading integer ("96 bpm" reads as 96).
  const n = parseInt(raw, 10);
  return n >= 20 && n <= 400 ? n : null;
}

/** #721: the header's time signature as the backend accepts it (`N/N`), else null. */
function timeFromHeader(content: string): string | null {
  const raw = readHeaderField(content, 'time');
  return raw !== null && /^\d+\/\d+$/.test(raw) ? raw : null;
}

export function storedChartToSummary(chart: StoredChart, uid: string): SongSummary {
  const base = {
    title: chart.title,
    song_id: driveSongId(chart.id),
    owner_id: uid,
    available_params: [] as string[],
    has_lyrics: false,
    ...(chart.chartId ? { chart_id: chart.chartId } : {}),
    ...(chart.sha256 ? { chart_sha256: chart.sha256 } : {}),
    ...(chart.createdAt ? { added_at: chart.createdAt } : {}),
  };
  if (chart.format === 'barstock') {
    const content = chart.content ?? '';
    const headers = parseHeaderFields(content);
    return {
      ...base,
      format: 'barstock',
      chart_content: content,
      default_key: keyFromHeader(headers.key),
      // #721: the viewer and the metronome read these; before, a Drive chart
      // opened with no tempo even when its header carried one.
      tempo_bpm: tempoFromHeader(content),
      time_signature: timeFromHeader(content),
      updated_at: chart.updatedAt,
    };
  }
  if (chart.format === 'lilypond') {
    // #682: the Core's own key, recorded at import (or by the viewer's
    // backfill on first open); 'c' until then.
    return { ...base, format: 'lilypond', ly_file_id: chart.id, default_key: chart.defaultKey ?? 'c' };
  }
  return {
    ...base,
    format: 'pdf-upload',
    pdf_file_id: chart.id,
    default_key: chart.defaultKey ?? '',
    ...(chart.composer ? { composer: chart.composer } : {}),
    ...(chart.writtenFor ? { written_for: chart.writtenFor } : {}),
  };
}

/**
 * One song of a PDF with many songs as a shelf row: a `pdf-upload` row on the
 * collection's PDF, its pages named by `pdf_pages` and its id by the page range
 * and the entry id (`drv:<file id>#p<first>-<last>.<entry id>`), so two songs
 * on the same pages are two song ids. The chart identity and the PDF's hash
 * are the entry's chart id and the file's hash.
 */
export function collectionEntryToSummary(c: StoredCollection, e: CollectionEntry, uid: string): SongSummary {
  return {
    title: e.title,
    song_id: collectionEntrySongId(c.id, { first: e.first, last: e.last }, e.id),
    owner_id: uid,
    available_params: [],
    has_lyrics: false,
    format: 'pdf-upload',
    pdf_file_id: c.id,
    default_key: e.key ?? '',
    ...(e.composer ? { composer: e.composer } : {}),
    ...(e.writtenFor ? { written_for: e.writtenFor } : {}),
    ...(e.chartId ? { chart_id: e.chartId } : {}),
    ...(c.sha256 ? { chart_sha256: c.sha256 } : {}),
    ...(c.createdAt ? { added_at: c.createdAt } : {}),
    pdf_pages: { first: e.first, last: e.last },
    collection_id: c.id,
    collection_title: c.title,
    collection_entry_id: e.id,
  };
}

/**
 * The hosted row's catalog fields a Drive row takes over when Drive wins: what
 * a Core alone cannot say (the wrapper's base octave, the song options Eric's
 * wrapper offers, the lyrics flag, tempo and time, the note range, the
 * composer, and the Public domain flag the /browse filter reads), and the
 * catalog's title: a Drive file named from its Core filename ("St Louis Blues")
 * shows as the catalog names it ("St. Louis Blues", Gate B item c).
 */
const TWIN_FIELDS = [
  'title',
  'whatkey_octave', 'available_params', 'available_options', 'presets', 'has_lyrics',
  'tempo_bpm', 'tempo_style', 'tempo_source', 'tempo_note_value', 'time_signature',
  'low_note_midi', 'high_note_midi', 'composer', 'public',
  'first_published_at',
] as const;

/**
 * The Drive row with its hosted twin's catalog fields, title included; the
 * Drive row's own id, format and chart identity (chart_id, chart_sha256) stay
 * the row's. The Drive file keeps its own name: only the shelf row shows the twin's.
 */
function withHostedTwin(row: SongSummary, twin: SongSummary): SongSummary {
  const carried: Record<string, unknown> = {};
  for (const field of TWIN_FIELDS) {
    if (twin[field] !== undefined) carried[field] = twin[field];
  }
  const hostedTwin = {
    song_id: twin.song_id ?? null,
    title: twin.title,
    ...(twin.chart_sha256 ? { chart_sha256: twin.chart_sha256 } : {}),
  };
  return { ...row, ...carried, hosted_twin: hostedTwin } as SongSummary;
}

/**
 * Merge the API catalog with the signed-in user's Drive charts (slice 1 of
 * docs/user-held-data.md). Drive charts are interleaved into the same sort
 * order the API list already uses, not appended — a title collision between
 * a catalog song and a Drive chart is expected and both are kept (different
 * `song_id`s, `drv:` prefix distinguishes the Drive one).
 *
 * `driveWins` (render on device, on the per-user switch): a hosted row whose
 * chart id a Drive LilyPond chart also holds is dropped, so the shelf shows
 * one row per id. Its catalog fields move onto every Drive row with that id
 * (`withHostedTwin`), and `hosted_twin` names it, so the base octave, the song
 * options and the server fallback survive the drop. Off, both rows stay as
 * today and nothing is copied.
 *
 * Returns the `apiSongs` array UNCHANGED (same reference) when there are no
 * Drive charts, so a memoized consumer of the API list alone sees no churn.
 */
export function mergeCatalog(
  apiSongs: SongSummary[],
  driveCharts: StoredChart[],
  uid: string,
  opts?: { driveWins?: boolean; collections?: readonly StoredCollection[] },
): SongSummary[] {
  const collections = opts?.collections ?? [];
  if (driveCharts.length === 0 && collections.length === 0) return apiSongs;
  const driveIds = opts?.driveWins
    ? new Set(driveCharts.filter((c) => c.format === 'lilypond' && c.chartId).map((c) => c.chartId))
    : null;
  // Every hosted row with a Drive chart's id, in API order.
  const twins = new Map<string, SongSummary[]>();
  const hosted = driveIds && driveIds.size > 0
    ? apiSongs.filter((s) => {
      if (!(s.chart_id && driveIds.has(s.chart_id))) return true;
      twins.set(s.chart_id, [...(twins.get(s.chart_id) ?? []), s]);
      return false;
    })
    : apiSongs;
  const driveRows = driveCharts.map((c) => {
    const row = storedChartToSummary(c, uid);
    const candidates = c.format === 'lilypond' && c.chartId ? twins.get(c.chartId) : undefined;
    if (!candidates) return row;
    // Two hosted rows on one chart id: the one with the Drive chart's title,
    // else the first in API order.
    const twin = candidates.find((t) => t.title === c.title) ?? candidates[0];
    return withHostedTwin(row, twin);
  });
  // Each song of a PDF with many songs is a Drive row too; none is a LilyPond twin.
  const entryRows = collections.flatMap((c) => c.entries.map((e) => collectionEntryToSummary(c, e, uid)));
  const merged = [...hosted, ...driveRows, ...entryRows];
  return merged.sort((a, b) => titleSortKey(a.title).localeCompare(titleSortKey(b.title)));
}
