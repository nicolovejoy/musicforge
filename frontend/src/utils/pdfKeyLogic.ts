// An uploaded PDF's key label: the key on the page, for every reader (ruled
// 2026-12-05). A PDF is fixed pages and cannot be transposed, so its label
// names what is printed, never the reader's pitch and never concert.
//
// A PDF's key is stored in concert (`default_key`, API form, from Edit details
// or import, `detailsFromDraft`) beside what it is written for (`written_for`,
// absent is concert). The key on the page is that concert key written back up
// for the part, the same way Edit details seeds its "Key, as written on the
// page" field (`draftFromRow`). Scores transpose and keep their own labels.

import copy from '@/content/pdfDetails.json';
import { formatKey, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import { pageKeyOfConcertKey, writtenForParts } from './pdfDetailsLogic';

type PdfKeyRow = Pick<SongSummary, 'default_key' | 'written_for'>;

/** The key printed on the PDF's page, API form; null when it has no key. */
export function pdfKeyOnThePage(row: PdfKeyRow): string | null {
  if (!row.default_key) return null;
  return pageKeyOfConcertKey(row.default_key, row.written_for ?? 'C') || null;
}

/** "B♭ part", "E♭ part", "Bass clef"; null for concert. */
function partLabel(row: PdfKeyRow): string | null {
  const w = row.written_for;
  return w && w !== 'C' ? copy.rowLabel[w] : null;
}

/** The key on the page in the caller's format, then the part when not concert, joined by " · ";
 *  null when there is neither. Every list that labels a PDF's key goes through here. */
export function pdfKeyLabel(row: PdfKeyRow, format: (apiKey: string) => string): string | null {
  const key = pdfKeyOnThePage(row);
  const parts = [key ? format(key) : null, partLabel(row)].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Whether the PDF is a B♭ or E♭ part, so the key on its page is not its concert key. Bass clef is concert pitch. */
export function pdfIsTransposingPart(row: PdfKeyRow): boolean {
  return writtenForParts(row.written_for).transposition !== 'C';
}

/** The key on the page inside a sentence: "Am", "Am (B♭ part)"; null when it has no key. */
export function pdfKeyInSentence(row: PdfKeyRow): string | null {
  const key = pdfKeyOnThePage(row);
  if (!key) return null;
  const part = partLabel(row);
  return part ? `${formatKey(key)} (${part})` : formatKey(key);
}

/** A viewed chart's key text (History, Home's recents). An uploaded PDF shows the key on its page from its row, since
 *  it has one key; a score, or a view whose chart is no longer found, shows the concert key the view recorded. */
export function viewedKeyText(recordedConcertKey: string, row: SongSummary | undefined): string {
  if (row && isUploadedPdfSong(row)) return pdfKeyLabel(row, formatKey) ?? '';
  return formatKey(recordedConcertKey);
}
