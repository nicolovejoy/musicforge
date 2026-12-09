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
