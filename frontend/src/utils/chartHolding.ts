// Chart library model, stage 1: the private half. A Holding is one person's
// copy of a chart, derived on the device from the shelf (the merged catalog
// from useCatalog: hosted charts plus the viewer's own Drive charts). Nothing
// here is ever written to a shared document.

import type { StoredChart, StoredFormat } from '@/storage/driveTypes';
import { isBarstockSong, isCollectionEntry, isDriveLilypondSong, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import {
  chartPublisher, collectionEntrySongId, driveFileIdOf, driveSongId, entryIdOfSongId, isPlainEntrySongId,
  plainEntrySongId, refFromRow,
  type ChartForm, type ChartRef, type HoldingStore, type RowPointer,
} from '@/types/chartRef';

export interface Holding {
  store: HoldingStore;
  form: ChartForm;
  title: string;
  /** Canonical `publisher/song-id`, once the chart has one. */
  chartId?: string;
  /** Which printing: the sha256 of the source bytes. */
  version?: string;
  /** The Drive file id, for a Drive holding. */
  fileId?: string;
}

/** A holding found on the shelf, with the entry that opens it. */
export interface ShelfHolding extends Holding {
  entry: SongSummary;
}

/** The form a stored chart's bytes are in. `pdf-upload` is the store's name for a PDF. */
export function formOfStoredFormat(format: StoredFormat): ChartForm {
  return format === 'pdf-upload' ? 'pdf' : format;
}

/** A chart in the person's Drive, as a holding. No shelf entry: bundle import plans against the store's own list. */
export function holdingOfStoredChart(chart: Pick<StoredChart, 'id' | 'title' | 'format' | 'chartId' | 'sha256'>): Holding {
  return {
    store: 'drive',
    form: formOfStoredFormat(chart.format),
    title: chart.title,
    fileId: chart.id,
    ...(chart.chartId ? { chartId: chart.chartId } : {}),
    ...(chart.sha256 ? { version: chart.sha256 } : {}),
  };
}

/**
 * The holding a shelf entry is, or null when the entry is a Drive chart this
 * device cannot use yet (a Drive BarStock chart whose text has not loaded).
 * Hosted charts are LilyPond unless they are BarStock with content: a hosted
 * BarStock entry with no content needs the PDF path, as it always has.
 */
export function holdingOf(entry: SongSummary): ShelfHolding | null {
  const base = {
    title: entry.title,
    ...(entry.chart_id ? { chartId: entry.chart_id } : {}),
    ...(entry.chart_sha256 ? { version: entry.chart_sha256 } : {}),
    entry,
  };
  if (isUploadedPdfSong(entry)) return { ...base, store: 'drive', form: 'pdf', fileId: entry.pdf_file_id as string };
  if (isDriveLilypondSong(entry)) return { ...base, store: 'drive', form: 'lilypond', fileId: entry.ly_file_id as string };
  const driveFileId = driveFileIdOf(entry.song_id);
  if (isBarstockSong(entry)) {
    return driveFileId !== null
      ? { ...base, store: 'drive', form: 'barstock', fileId: driveFileId }
      : { ...base, store: 'hosted', form: 'barstock' };
  }
  if (driveFileId !== null) return null;
  return { ...base, store: 'hosted', form: 'lilypond' };
}

/** The number in an `eN` entry id; ids of any other shape sort after every `eN`, by text. */
export function compareEntryIds(a: string, b: string): number {
  const na = /^e(\d+)$/.exec(a);
  const nb = /^e(\d+)$/.exec(b);
  if (na && nb) return Number(na[1]) - Number(nb[1]);
  if (na || nb) return na ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The shelf rows a stored song id names. The rows carrying exactly that id;
 * with none, and a plain entry id (`drv:<file>#p5-5`, written before the
 * entry id went into the song id on 2026-12-07), the songs of that PDF on
 * those pages. Lowest entry id first, so the pick among several does not
 * depend on shelf order. An entry-id form whose entry is gone names nothing:
 * never another song on its pages.
 */
export function rowsNamedBy(shelf: readonly SongSummary[], songID: string | null | undefined): SongSummary[] {
  if (!songID) return [];
  const exact = shelf.filter((s) => s.song_id === songID);
  const rows = exact.length > 0 || !isPlainEntrySongId(songID)
    ? exact
    : shelf.filter((s) => plainEntrySongId(s.song_id) === songID);
  if (rows.length < 2) return rows;
  const entryIdOf = (s: SongSummary) => s.collection_entry_id ?? entryIdOfSongId(s.song_id) ?? '';
  return [...rows].sort((a, b) => compareEntryIds(entryIdOf(a), entryIdOf(b)));
}

/**
 * The shelf row a songID names: the row with that `song_id`, else the Drive
 * row that carries it as its hosted twin. On the render switch driveWins drops
 * the hosted row, so a viewer opened under the hosted id (a setlist item
 * naming it) still finds the Drive row that stands in for it. Never by title:
 * `title` only breaks a tie between Drive rows that carry the same hosted id
 * (Drive rows sharing a hosted twin: two copies of one chart).
 */
export function findRowForOpenSong(
  shelf: readonly SongSummary[],
  songID: string | null | undefined,
  title?: string,
): SongSummary | undefined {
  if (!songID) return undefined;
  // A plain entry id (written before 2026-12-07) can name two songs of a PDF
  // with many songs on one page: the title picks between them, else the
  // lowest entry id (rowsNamedBy's order).
  const own = rowsNamedBy(shelf, songID);
  if (own.length > 0) return own.find((s) => s.title === title) ?? own[0];
  const standIns = shelf.filter((s) => s.hosted_twin?.song_id === songID);
  return standIns.find((s) => s.title === title) ?? standIns[0];
}

/** What a viewer knows of its open song. A song of a PDF with many songs also carries its PDF's file id and its
 *  entry id (`PdfMetadata.collectionId`, `collectionEntryId`): those name it exactly. */
export interface OpenSongKey {
  songID: string | null | undefined;
  title?: string;
  collectionId?: string;
  collectionEntryId?: string;
}

/** The shelf row of one song of a PDF with many songs, by that PDF's file id and the song's entry id. */
export function findCollectionEntryRow(
  shelf: readonly SongSummary[], collectionId: string, entryId: string,
): SongSummary | undefined {
  return shelf.find((s) => isCollectionEntry(s) && s.collection_id === collectionId && s.collection_entry_id === entryId);
}

function entryKeyOf(open: OpenSongKey): { collectionId: string; entryId: string } | null {
  return open.collectionId && open.collectionEntryId ? { collectionId: open.collectionId, entryId: open.collectionEntryId } : null;
}

/**
 * The open song's row for what it reads (the chart id a setlist line or a
 * Groove Sync share writes, its version, its hosted twin): by its entry id
 * when the viewer has one (none when that entry has left the shelf, so no
 * other song lends its fields), else `findRowForOpenSong`.
 */
export function findOpenSongRow(shelf: readonly SongSummary[], open: OpenSongKey): SongSummary | undefined {
  const key = entryKeyOf(open);
  if (key) return findCollectionEntryRow(shelf, key.collectionId, key.entryId);
  return findRowForOpenSong(shelf, open.songID, open.title);
}

/**
 * The row Edit details and Delete act on; none means neither is offered.
 * - A song of a PDF with many songs whose viewer has its entry id: the row
 *   with that entry id, whatever the titles (a retitle not yet re-listed), and
 *   none once that entry has left the shelf (removed on another device).
 * - A plain page-range song id (no entry id in it, none in the viewer): the
 *   one row it names with the open song's title. Two songs on one page answer
 *   to that id, so a lone row of another title is never taken for the open song.
 * - Any other song id, the entry-id form of a page-range id included: several
 *   rows carrying it are told apart by title (one match, else none); one row
 *   (or a hosted twin) is `findRowForOpenSong`'s.
 */
export function resolveOpenSongRow(shelf: readonly SongSummary[], open: OpenSongKey): SongSummary | undefined {
  const key = entryKeyOf(open);
  if (key) return findCollectionEntryRow(shelf, key.collectionId, key.entryId);
  const { songID, title } = open;
  if (!songID) return undefined;
  const carrying = rowsNamedBy(shelf, songID);
  if (carrying.length <= 1 && !isPlainEntrySongId(songID)) return findRowForOpenSong(shelf, songID, title);
  const named = carrying.filter((s) => s.title === title);
  return named.length === 1 ? named[0] : undefined;
}

/**
 * A row handed to a viewer (a route's resolved row), found again on the
 * current shelf: a song of a PDF with many songs by its entry id, any other
 * row by its song id with the title breaking a tie. None when it is not there.
 */
export function sameShelfRow(shelf: readonly SongSummary[], row: SongSummary): SongSummary | undefined {
  if (isCollectionEntry(row) && row.collection_entry_id) {
    return findCollectionEntryRow(shelf, row.collection_id!, row.collection_entry_id);
  }
  if (!row.song_id) return undefined;
  const carrying = rowsNamedBy(shelf, row.song_id);
  return carrying.find((s) => s.title === row.title) ?? carrying[0];
}

/**
 * The shelf entry a ref names, whether or not it is usable as a holding.
 * - chart: by chart id (the copies the row's own songID names first; among
 *   those, the row's title picks the rendering), then by that songID. Never
 *   by title to find the chart.
 * - catalog: by id, then by the hosted twin's id on a Drive-won row, then by
 *   exact title (rows whose id went stale, #88).
 * - drive: by file id only. Someone else's file is simply not here.
 * - title: the first exact title match.
 *
 * A chart id reaches the shelf once (the catalog has one row per Core). The
 * title tiebreaks below and the suffix handling exist for saved ids and old
 * cached catalogs that still name a dropped second row; there they resolve to
 * the surviving row.
 */
export function findShelfEntry(ref: ChartRef, shelf: readonly SongSummary[]): SongSummary | undefined {
  switch (ref.kind) {
    case 'chart': {
      const sameChart = shelf.filter((s) => s.chart_id === ref.chartId);
      // The copies the row's songID names: that row, and any other row on the
      // same Drive file (a saved `drv:<file>#<title>` id from before one row per
      // Core; a bundle import names the file's own row, `drv:<file>`, whatever
      // the title).
      const fileId = driveFileIdOf(ref.songID);
      const named = ref.songID
        ? sameChart.filter((s) => s.song_id === ref.songID || (fileId !== null && driveFileIdOf(s.song_id) === fileId))
        : [];
      // Several rows can share a chart AND a songID (two catalog rows from one
      // Core); the row's own title picks the rendering. A tiebreak, not a lookup.
      const pool = named.length > 0 ? named : sameChart;
      // A suffixed rendition id (`drv:<file>#<title>`) is a saved id from when
      // the catalog hosted a Core as two rows. Against an old cached two-row
      // catalog the widening above finds just the file's own row, so look for
      // the row of that title on the chart first. An unsuffixed id (a renamed
      // own copy) keeps resolving to itself.
      const suffixed = fileId !== null && ref.songID !== driveSongId(fileId);
      const byTitle = suffixed && !pool.some((s) => s.title === ref.title)
        ? sameChart.find((s) => s.title === ref.title)
        : undefined;
      // No row on the chart: the row the songID itself names (a plain entry
      // id by its pages, the title first among several, as the drive case below).
      const bySongId = pool.length > 0 ? [] : rowsNamedBy(shelf, ref.songID);
      return byTitle
        ?? pool.find((s) => s.title === ref.title)
        ?? pool.find((s) => s.song_id === ref.songID)
        ?? pool[0]
        ?? bySongId.find((s) => s.title === ref.title)
        ?? bySongId[0];
    }
    case 'catalog':
      // A hosted songID whose row Drive won (render switch) is the Drive row
      // that names it as its hosted twin, before any title match.
      return findRowForOpenSong(shelf, ref.songID, ref.title)
        ?? shelf.find((s) => s.title === ref.title);
    case 'drive': {
      // One entry of a collection file: that range of that file, nothing
      // else. Another range is another chart, so no title fallback. With its
      // entry id the id names one entry, whatever its title (a retitle), and
      // nothing once that entry is gone. The plain form (written before
      // 2026-12-07) names every song on those pages: a lone row stands
      // whatever its title; of several the line's title picks, else the
      // lowest entry id.
      if (ref.pages) {
        const carrying = rowsNamedBy(shelf, collectionEntrySongId(ref.fileId, ref.pages, ref.entryId));
        return carrying.find((s) => s.title === ref.title) ?? carrying[0];
      }
      // One file can stand behind two rows only in an old cached catalog or
      // a saved `drv:<file>#<title>` id: the row's title picks between them,
      // else the file's own row. A tiebreak, not a lookup.
      const songID = driveSongId(ref.fileId);
      const sameFile = shelf.filter((s) => driveFileIdOf(s.song_id) === ref.fileId);
      const own = shelf.find((s) => s.song_id === songID);
      // The ref keeps the file id and the title but not the rendition suffix.
      // Against an old cached two-row catalog the second row is a hosted row on
      // the file's chart, so when the title names neither a row on the file nor
      // the file's own row,
      // the hosted row of that title on the file's chart is the one.
      const hostedSibling = own?.chart_id && own.title !== ref.title
        ? shelf.find((s) => s.chart_id === own.chart_id && s.title === ref.title && driveFileIdOf(s.song_id) === null)
        : undefined;
      return (sameFile.length > 1 ? sameFile.find((s) => s.title === ref.title) : undefined)
        ?? hostedSibling
        ?? own;
    }
    case 'title':
      return shelf.find((s) => s.title === ref.title);
  }
}

export type Resolution =
  | { held: true; ref: ChartRef; holding: ShelfHolding }
  /** `publisher` is set for a chart ref: where to get the chart. */
  | { held: false; ref: ChartRef; publisher?: string };

/** The one resolver: a reference plus the viewer's shelf gives held or not held. */
export function resolveChart(ref: ChartRef, shelf: readonly SongSummary[]): Resolution {
  const entry = findShelfEntry(ref, shelf);
  const holding = entry ? holdingOf(entry) : null;
  if (holding) return { held: true, ref, holding };
  return ref.kind === 'chart' ? { held: false, ref, publisher: chartPublisher(ref.chartId) } : { held: false, ref };
}

export function resolveRow(row: RowPointer, shelf: readonly SongSummary[]): Resolution {
  return resolveChart(refFromRow(row), shelf);
}
