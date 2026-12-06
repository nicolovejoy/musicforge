// Chart library model, stage 1 (docs/chart-library-model.md,
// docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md).
//
// A ChartRef is the shared half of the model: which chart a row means. It is
// read from a row's stored pointer fields by `refFromRow` and by nothing else;
// no other code inspects `songID` / `chartId` to decide what a row is. This
// file also owns the `drv:` prefix: every parse and build of a Drive song id
// goes through the helpers here.

/** What the bytes of a held chart are. */
export type ChartForm = 'lilypond' | 'barstock' | 'pdf';
/** Where a held chart's bytes live. */
export type HoldingStore = 'hosted' | 'drive';

export const DRIVE_SONG_ID_PREFIX = 'drv:';

/** A `song_id` naming a file in one person's Drive (`drv:<file id>`). */
export function isDriveSongId(songID: string | null | undefined): songID is `drv:${string}` {
  return typeof songID === 'string' && songID.startsWith(DRIVE_SONG_ID_PREFIX);
}

/** Ends the file id in a Drive rendition id (`drv:<file id>#<title>`), which earlier builds wrote into setlist items and history. Drive file ids never contain it. */
const DRIVE_RENDITION_SEPARATOR = '#';

/** `drv:abc` → `abc`, `drv:abc#Title` → `abc`; anything else → null. */
export function driveFileIdOf(songID: string | null | undefined): string | null {
  if (!isDriveSongId(songID)) return null;
  const rest = songID.slice(DRIVE_SONG_ID_PREFIX.length);
  const end = rest.indexOf(DRIVE_RENDITION_SEPARATOR);
  return end < 0 ? rest : rest.slice(0, end);
}

/** `abc` → `drv:abc`. */
export function driveSongId(fileId: string): string {
  return `${DRIVE_SONG_ID_PREFIX}${fileId}`;
}

/** Pages of one PDF, 1-based and inclusive (`first <= last`). One song of a collection file is one range. */
export interface PageRange { first: number; last: number }

/** `{ first: 12, last: 13 }` → `12-13`. */
export function formatPageRange(r: PageRange): string {
  return `${r.first}-${r.last}`;
}

/** `12-13` → a range; anything that is not two whole page numbers in order → null. */
export function parsePageRange(text: string | null | undefined): PageRange | null {
  if (typeof text !== 'string') return null;
  const m = /^([1-9]\d*)-([1-9]\d*)$/.exec(text);
  if (!m) return null;
  const first = Number(m[1]);
  const last = Number(m[2]);
  return first <= last ? { first, last } : null;
}

/** The song id of one entry of a collection file: `drv:<file id>#p<first>-<last>`. */
export function collectionEntrySongId(fileId: string, r: PageRange): string {
  return `${driveSongId(fileId)}${DRIVE_RENDITION_SEPARATOR}p${formatPageRange(r)}`;
}

/** `drv:abc#p3-5` → its range. A bare file id, a rendition id (`drv:abc#Wave`) or anything else → null. */
export function pageRangeOfSongId(songID: string | null | undefined): PageRange | null {
  if (!isDriveSongId(songID)) return null;
  const rest = songID.slice(DRIVE_SONG_ID_PREFIX.length);
  const at = rest.indexOf(DRIVE_RENDITION_SEPARATOR);
  if (at < 0) return null;
  const suffix = rest.slice(at + 1);
  return suffix.startsWith('p') ? parsePageRange(suffix.slice(1)) : null;
}

/** `eric/all-of-me` → `eric`. */
export function chartPublisher(chartId: string): string {
  const slash = chartId.indexOf('/');
  return slash < 0 ? chartId : chartId.slice(0, slash);
}

/** The pointer fields a row stores. Setlist items and history entries both fit. */
export interface RowPointer {
  songTitle: string;
  songID?: string | null;
  /** Canonical `publisher/song-id`. */
  chartId?: string;
  /** An uploaded PDF row's file hash (the entry's `chart_sha256`), so a reader holding the same bytes opens them as an exact match. Not part of the ChartRef: only the stand-in step reads it. */
  pdfSha256?: string;
  /** An uploaded PDF row's own key in API form, so a score standing in opens in it. Not part of the ChartRef. */
  pdfKey?: string;
  /** One song of a PDF with many songs: its pages (`formatPageRange` form, `7-12`), so a reader holding the same bytes opens the same song. Written with `pdfSha256`; only the stand-in step reads it. */
  pdfPages?: string;
}

declare const writtenRowPointer: unique symbol;
/** A RowPointer built by rowPointer(): the only shape buildItem accepts, so the single-writer rule is a type, not a convention. */
export type WrittenRowPointer = RowPointer & { readonly [writtenRowPointer]: true };

/**
 * Which chart a row means. Legacy rows are read by the first shape that
 * matches (spec ruling 2); nothing in Firestore is rewritten.
 */
export type ChartRef =
  /** Canonical: names a chart by `publisher/song-id`. `songID` is the row's own hint at a copy. Never matched by title. */
  | { kind: 'chart'; chartId: string; title: string; songID?: string }
  /** A hosted catalog chart, by catalog id. */
  | { kind: 'catalog'; songID: string; title: string }
  /** A file in the row writer's Drive. Held only by whoever has that file. `pages` names one song of a collection file. */
  | { kind: 'drive'; fileId: string; title: string; pages?: PageRange }
  /** Title only: rows written before ids, compositions. */
  | { kind: 'title'; title: string };

export function refFromRow(row: RowPointer): ChartRef {
  const title = row.songTitle;
  const songID = row.songID || undefined;
  if (row.chartId) return { kind: 'chart', chartId: row.chartId, title, ...(songID ? { songID } : {}) };
  const fileId = driveFileIdOf(songID);
  if (fileId !== null) {
    const pages = pageRangeOfSongId(songID);
    return { kind: 'drive', fileId, title, ...(pages ? { pages } : {}) };
  }
  if (songID) return { kind: 'catalog', songID, title };
  return { kind: 'title', title };
}
