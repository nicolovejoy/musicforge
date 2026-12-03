/**
 * #267 P3 — derived BarStock charts for LilyPond songs.
 *
 * `tools/materialize_barstock_derived.py` converts each LilyPond song's Core
 * file into a BarStock chord chart and writes it to the `derivedCharts`
 * Firestore collection (kept out of `publishedSongs` because a derived chart
 * shares its source song's title, and song identity is the title string —
 * see docs/archive.md). This module holds the pure half of
 * reading one back: deciding whether/how to look it up, and decoding the doc.
 */

/** One materialized derived chart, decoded from its Firestore doc. */
export interface DerivedChart {
  /** `derivedCharts` doc id it was read from. */
  docId: string;
  title: string;
  chartContent: string;
  /** Concert key the conversion was materialized at (the source song default). */
  defaultKey: string;
  composer: string | null;
  tempoBpm: number | null;
  timeSignature: string | null;
  sourceSongId: string | null;
  /** Converter warnings (bar-count mismatches and the like). Kept for support;
   *  the viewer doesn't surface them — the chart text itself is stripped of
   *  the `# WARNING:` comment lines by the materializer. */
  warnings: string[];
}

/**
 * How to find a song's derived chart, or that we shouldn't try.
 *
 * `doc` mirrors the materializer's `derived_doc_id()` songID branch, which is
 * the case for essentially the whole catalog. Its title-slug fallback is NOT
 * reproduced here: the backend slug comes from Python's `\w` (unicode-aware,
 * so "Água de Beber" keeps its accent) while the web `toSongSlug` strips to
 * ASCII — reconstructing it client-side would silently miss. Songs without a
 * songID match on the stored `sourceTitle` field instead.
 */
export type DerivedChartLookup =
  | { kind: 'doc'; docId: string }
  | { kind: 'query'; sourceTitle: string }
  | { kind: 'skip' };

const SKIP: DerivedChartLookup = { kind: 'skip' };

/** Doc id the materializer writes for a song carrying a songID. */
export function derivedChartDocId(songID: string): string {
  return `${songID}-derived`;
}

/**
 * Whether a song being viewed can have a derived chart, and how to fetch it.
 * Only LilyPond songs qualify — a barstock song already IS a chord chart, and
 * pdf-upload has no Core file to convert.
 */
export function resolveDerivedChartLookup(song: {
  title?: string | null;
  songID?: string | null;
  format?: string | null;
} | null | undefined): DerivedChartLookup {
  if (!song) return SKIP;
  const format = song.format ?? 'standard';
  if (format !== 'standard' && format !== 'custom') return SKIP;
  const songID = song.songID?.trim();
  if (songID) return { kind: 'doc', docId: derivedChartDocId(songID) };
  const title = song.title?.trim();
  if (title) return { kind: 'query', sourceTitle: title };
  return SKIP;
}

/** Stable cache/dedupe key for a lookup. */
export function derivedChartLookupKey(lookup: DerivedChartLookup): string {
  switch (lookup.kind) {
    case 'doc': return `doc:${lookup.docId}`;
    case 'query': return `title:${lookup.sourceTitle}`;
    case 'skip': return 'skip';
  }
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Tolerant decode of a `derivedCharts` doc. Returns null unless the doc really
 * is a derived barstock chart with content — a half-written or future-shaped
 * doc must never reach the viewer.
 */
export function parseDerivedChartDoc(docId: string, data: unknown): DerivedChart | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.derived !== true) return null;
  if (d.format !== 'barstock') return null;
  const chartContent = typeof d.chartContent === 'string' ? d.chartContent : '';
  if (chartContent.trim().length === 0) return null;
  const title = optionalString(d.title) ?? optionalString(d.sourceTitle);
  if (!title) return null;

  return {
    docId,
    title,
    chartContent,
    defaultKey: optionalString(d.defaultKey) ?? 'c',
    composer: optionalString(d.composer),
    tempoBpm: typeof d.tempoBpm === 'number' ? d.tempoBpm : null,
    timeSignature: optionalString(d.timeSignature),
    sourceSongId: optionalString(d.sourceSongId),
    warnings: Array.isArray(d.warnings) ? d.warnings.filter((w): w is string => typeof w === 'string') : [],
  };
}
