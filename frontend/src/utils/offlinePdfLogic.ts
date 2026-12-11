// Which uploaded-PDF rows cannot be opened without a network, and the words for a
// PDF that could not be read. Pure: no React, no storage, no Firebase.
// Spec: docs/superpowers/specs/2026-12-08-uploaded-pdfs-offline-design.md

import copy from '@/content/offlinePdfs.json';
import type { DriveErrorKind } from '@/storage/driveTypes';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import type { DriveListingSource } from '@/storage/keptListingLogic';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import { isUploadedPdfSong, type SongSummary } from '@/types/catalog';

/** The sentence a reader gets when no storage is connected and the device is online. */
export const CONNECT_STORAGE_TEXT = 'Connect your storage to open this chart.';

export function keptFileIds(heads: readonly Pick<PdfHead, 'fileId'>[]): ReadonlySet<string> {
  return new Set(heads.map((head) => head.fileId));
}

/**
 * 'notSaved' only for an uploaded PDF with no kept copy while the list on screen is the
 * kept listing (Drive was not reachable). Scores keep their own behaviour.
 * `kept` is null until the device's PDFs have been read (or when that read failed): a row
 * is not called unsaved on a guess, and a tap goes to the open, which says why it failed.
 */
export function pdfRowOfflineState(
  row: Pick<SongSummary, 'format' | 'pdf_file_id'>,
  kept: ReadonlySet<string> | null,
  source: DriveListingSource,
): 'opens' | 'notSaved' {
  if (source !== 'kept' || kept === null) return 'opens';
  if (!isUploadedPdfSong(row)) return 'opens';
  return kept.has(row.pdf_file_id as string) ? 'opens' : 'notSaved';
}

export type PdfReadFailure = { cause: 'noStore' } | { cause: 'drive'; kind: DriveErrorKind };

/**
 * The one place for the choice between "not saved on this device" and "connect your
 * storage" (call 13, amended 2026-12-08). null means: show Drive's own message.
 *
 * `online` is `navigator.onLine` read by the caller at the moment of the failure; the
 * status cannot tell an offline reload from an online 'error'. `ctx.status` is kept in
 * the signature, unread by today's rule, so a per-status wording is a change to this
 * body and its table only.
 */
export function uploadedPdfOpenFailureText(
  failure: PdfReadFailure,
  ctx: { status: ConnectionStatus; online: boolean },
): string | null {
  if (failure.cause === 'drive') {
    return failure.kind === 'network' ? copy.viewer.notSaved : null;
  }
  return ctx.online ? CONNECT_STORAGE_TEXT : copy.viewer.notSaved;
}

// --- Save offline for a setlist's uploaded PDFs ---

/** The file a setlist row's PDF is kept as, and the version it must be (the row's chart_sha256) when it names one. */
export interface PdfRowRef { fileId: string; version?: string }

/** Null for a row with no Drive file id. A song of a PDF with many songs names the collection's file. */
export function pdfRowRef(entry: Pick<SongSummary, 'pdf_file_id' | 'chart_sha256'>): PdfRowRef | null {
  const fileId = entry.pdf_file_id;
  if (typeof fileId !== 'string' || fileId.length === 0) return null;
  return entry.chart_sha256 ? { fileId, version: entry.chart_sha256 } : { fileId };
}

/**
 * Saved means a head of that file with `pinnedAt` (kept by Save offline, not merely
 * kept on open), and, when the row names a version, that version.
 */
export function pdfRowSaved(row: PdfRowRef, heads: readonly PdfHead[]): boolean {
  return heads.some((head) =>
    head.fileId === row.fileId
    && head.pinnedAt !== undefined
    && (row.version === undefined || head.version === row.version));
}

/** The rows grouped by file, in first-seen order: the songs of one collection are one save. */
export function pdfSaveTargets<T extends PdfRowRef>(rows: readonly T[]): { fileId: string; rows: T[] }[] {
  const byFile = new Map<string, T[]>();
  for (const row of rows) {
    const group = byFile.get(row.fileId);
    if (group) group.push(row);
    else byFile.set(row.fileId, [row]);
  }
  return [...byFile].map(([fileId, grouped]) => ({ fileId, rows: grouped }));
}

/** Bytes the saved copies of these rows' files take on the device, each file once. */
export function keptSizeBytes(rows: readonly PdfRowRef[], heads: readonly PdfHead[]): number {
  const fileIds = new Set(rows.map((row) => row.fileId));
  let total = 0;
  for (const fileId of fileIds) {
    const saved = heads.find((head) => head.fileId === fileId && head.pinnedAt !== undefined);
    if (saved) total += saved.bytes;
  }
  return total;
}

/** The title a kept PDF carries: its file's, which for a song of a PDF with many songs is the collection's. */
export function keptPdfTitleOf(song: Pick<SongSummary, 'title' | 'collection_title'>): string {
  return song.collection_title ?? song.title;
}

/** True when a status check expects an uploaded PDF line, so it needs the device's kept PDFs. */
export function hasPdfLine(expected: readonly { pdf?: unknown }[]): boolean {
  return expected.some(e => e.pdf !== undefined);
}

/**
 * Two reads of the kept PDFs that found the same list: same length and, at each index, the same
 * file, version, size, last use, saved mark and title.
 */
export function samePdfHeads(a: readonly PdfHead[], b: readonly PdfHead[]): boolean {
  return a.length === b.length && a.every((h, i) => {
    const o = b[i];
    return h.fileId === o.fileId && h.version === o.version && h.bytes === o.bytes
      && h.lastUsedAt === o.lastUsedAt && h.pinnedAt === o.pinnedAt && h.title === o.title;
  });
}

/** The "PDFs kept for this setlist" line shows on a saved or partly saved setlist, and only when some bytes are kept. */
export function keptSizeShown(status: string, keptBytes: number): boolean {
  return (status === 'saved' || status === 'partial') && keptBytes > 0;
}
