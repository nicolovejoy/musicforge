// Chart library model, stage 1: the one place a setlist row's pointer fields
// are built. Every writer of rows (both viewers' Add to Setlist, search inside
// a setlist, My Compositions, Copy, JSON import, bundle import) goes through
// `rowPointer`; `buildItem` in setlistFirestoreService.ts accepts nothing else.
// Browse's new setlist from the songs shown (#943) builds its rows outside
// `buildItem`, in `itemsFromBrowseRows`, and takes its pointer from here too.
//
// Stage 1 ruling 4: a row for a Drive chart still writes `songID: drv:<file id>`,
// plus `chartId` when the holding already has one. Ids are minted at export.

import { isCollectionEntry, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import { formatPageRange, type WrittenRowPointer } from '@/types/chartRef';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { findOpenSongRow } from './chartHolding';

export function rowPointer(fields: { songTitle: string; songID?: string | null; chartId?: string | null; pdfSha256?: string | null; pdfKey?: string | null; pdfPages?: string | null }): WrittenRowPointer {
  return {
    songTitle: fields.songTitle,
    ...(fields.songID ? { songID: fields.songID } : {}),
    ...(fields.chartId ? { chartId: fields.chartId } : {}),
    ...(fields.pdfSha256 ? { pdfSha256: fields.pdfSha256 } : {}),
    ...(fields.pdfKey ? { pdfKey: fields.pdfKey } : {}),
    ...(fields.pdfPages ? { pdfPages: fields.pdfPages } : {}),
  } as WrittenRowPointer;
}

/**
 * An uploaded PDF entry's own key in API form, or undefined for a PDF with no
 * key and for every score. A row stores it (`pdfKey`), and a PDF standing in
 * for a row compares it, in this one form.
 */
export function uploadedPdfKey(entry: SongSummary | undefined): string | undefined {
  return entry && isUploadedPdfSong(entry) && entry.default_key ? normalizeKeyToApi(entry.default_key) : undefined;
}

/** An uploaded PDF entry's file hash, the only entry kind a row stores one for (chart import Phase 3, Part B). Its key rides beside it (`uploadedPdfKey`). */
function pdfSha256Of(entry: SongSummary | undefined): string | undefined {
  return entry && isUploadedPdfSong(entry) ? entry.chart_sha256 || undefined : undefined;
}

/** One song of a PDF with many songs: its pages in `formatPageRange` form, stored beside its file hash. Undefined for every other entry. */
function pdfPagesOf(entry: SongSummary | undefined): string | undefined {
  return entry && isCollectionEntry(entry) && entry.pdf_pages ? formatPageRange(entry.pdf_pages) : undefined;
}

/** From a shelf entry (search inside a setlist). `songTitle` defaults to the entry's own. */
export function rowPointerForEntry(entry: SongSummary, songTitle: string = entry.title): WrittenRowPointer {
  return rowPointer({ songTitle, songID: entry.song_id, chartId: entry.chart_id, pdfSha256: pdfSha256Of(entry), pdfKey: uploadedPdfKey(entry), pdfPages: pdfPagesOf(entry) });
}

/** What a viewer knows of its open chart. A song of a PDF with many songs also knows its PDF and entry id. */
export interface OpenChart {
  songTitle: string;
  songID?: string | null;
  collectionId?: string;
  collectionEntryId?: string;
}

function openEntry(open: OpenChart, shelf: readonly SongSummary[]): SongSummary | undefined {
  return findOpenSongRow(shelf, {
    songID: open.songID, title: open.songTitle, collectionId: open.collectionId, collectionEntryId: open.collectionEntryId,
  });
}

/**
 * From a chart open in a viewer, which knows its title and songID but not the
 * shelf. The chart id comes only from the entry that songID names, never from
 * a same-titled one; on the render switch that is the Drive row standing in
 * for a dropped hosted row (findRowForOpenSong). A song of a PDF with many
 * songs takes it from its own entry (findOpenSongRow): a plain song id (before
 * 2026-12-07) can name two songs on one page, and one gone from the shelf
 * lends no other its fields.
 */
export function rowPointerForOpenChart(
  open: OpenChart,
  shelf: readonly SongSummary[],
): WrittenRowPointer {
  const entry = openEntry(open, shelf);
  return rowPointer({ songTitle: open.songTitle, songID: open.songID, chartId: entry?.chart_id, pdfSha256: pdfSha256Of(entry), pdfKey: uploadedPdfKey(entry), pdfPages: pdfPagesOf(entry) });
}

/**
 * The version (`chart_sha256`) of a chart open in a viewer, from the same
 * entry `rowPointerForOpenChart` takes its chart id from: the one its songID
 * names, never a same-titled one. A Groove Sync leader broadcasts it with the
 * chart id (#683). Undefined with no songID, no entry or no version.
 */
export function chartVersionOfOpenChart(
  open: OpenChart,
  shelf: readonly SongSummary[],
): string | undefined {
  const entry = openEntry(open, shelf);
  return entry?.chart_sha256 || undefined;
}
