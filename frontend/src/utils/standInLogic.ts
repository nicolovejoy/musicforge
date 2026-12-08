import copy from '@/content/songVersions.json';
import { formatKey, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import { formatPageRange } from '@/types/chartRef';
import { holdingOf } from '@/utils/chartHolding';
import { uploadedPdfKey } from '@/utils/chartRowPointer';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { pdfIsTransposingPart, pdfKeyInSentence } from '@/utils/pdfKeyLogic';
import { groupSongs, isOwnVersion, songGroupKey, type Reader, type SongGroup } from '@/utils/songVersionsLogic';

/** The reader's own chart of a song, standing in for a chart they do not hold. Chart import Phase 3, Part B. */
export interface StandIn {
  entry: SongSummary;
  /** 'hash': the same bytes, an exact match (no line). 'song': another chart of the song. */
  via: 'hash' | 'song';
  /** isOwnVersion: 'catalog' for a publisher's chart, a Drive copy of one included. */
  whose: 'own' | 'catalog';
  /** Concert keys, API form, set only when the stand-in is a PDF with a key, `theirKey` is set, and they differ.
   *  Compared in concert; a line names the stand-in by the key on its page (`pdfKeyInSentence`). */
  keys?: { own: string; theirs: string };
}

/** What finding a stand-in needs: the version a tap on the song opens (`usePreferredVersion`'s pick) and who reads (uid and publisher name). */
export interface StandInContext extends Reader {
  pick: (group: SongGroup) => SongSummary;
}

/** The API-form key of an uploaded PDF stand-in, or null for a score or a PDF with no key. */
function pdfOwnKey(entry: SongSummary): string | null {
  return uploadedPdfKey(entry) ?? null;
}

/**
 * The reader's uploaded PDF with the wanted bytes, then the same page range:
 * with `pages` set (`7-12`, one song of a PDF with many songs) only a row of
 * those pages of those bytes; unset, only a row with no page range, so a
 * whole-file match never lands on one song of a file. Of several, the one
 * with the wanted title first, else the first in shelf order. Never a row on
 * the file `notFileId`: the caller looked for one named entry of that file and
 * it is gone, so the file's other songs on those pages are other songs.
 */
export function samePdfBytes(
  wanted: { sha256: string; title: string; pages?: string | null; notFileId?: string | null },
  shelf: readonly SongSummary[],
): SongSummary | undefined {
  const sameBytes = shelf.filter((r) => isUploadedPdfSong(r) && r.chart_sha256 === wanted.sha256
    && (wanted.pages ? !!r.pdf_pages && formatPageRange(r.pdf_pages) === wanted.pages : !r.pdf_pages)
    && !(wanted.notFileId && r.pdf_file_id === wanted.notFileId));
  return sameBytes.find((r) => r.title === wanted.title) ?? sameBytes[0];
}

export function standInFor(
  wanted: { title: string; sha256?: string | null; theirKey?: string | null; pages?: string | null; notFileId?: string | null },
  shelf: readonly SongSummary[],
  ctx: StandInContext,
): StandIn | null {
  if (wanted.sha256) {
    const hit = samePdfBytes({ sha256: wanted.sha256, title: wanted.title, pages: wanted.pages, notFileId: wanted.notFileId }, shelf);
    if (hit) return { entry: hit, via: 'hash', whose: isOwnVersion(hit, ctx) ? 'own' : 'catalog' };
  }
  const key = songGroupKey(wanted.title);
  // Grouped as Browse groups the shelf, so twins of one chart (a hosted row and its Drive copy) are one
  // candidate and the pick is the chart a tap on the song in Browse opens.
  const group = groupSongs(shelf.filter((r) => holdingOf(r) !== null)).find((g) => g.key === key);
  if (!group) return null;
  const entry = ctx.pick(group);
  const standIn: StandIn = { entry, via: 'song', whose: isOwnVersion(entry, ctx) ? 'own' : 'catalog' };
  const own = pdfOwnKey(entry);
  if (own && wanted.theirKey) {
    const theirs = normalizeKeyToApi(wanted.theirKey);
    if (own !== theirs) standIn.keys = { own, theirs };
  }
  return standIn;
}

/** The reader's PDF in a line: the key on its page and its part (ruled 2026-12-05); its concert key if that fails. */
function ownKeyText(entry: SongSummary, concertKey: string): string {
  return pdfKeyInSentence(entry) ?? formatKey(concertKey);
}

/** Whether a concert key is marked "concert" beside this stand-in: its PDF is a B♭ or E♭ part, so the key on its page is
 *  not the concert key and the two are not read on one base. Bare for a concert or bass clef PDF. */
function concertKeyIsMarked(entry: SongSummary): boolean {
  return pdfIsTransposingPart(entry);
}

/** The other chart's concert key in a line: marked "concert" when the reader's own PDF is a B♭ or E♭ part; bare when it
 *  is in concert or bass clef. */
function theirKeyText(entry: SongSummary, concertKey: string): string {
  const key = formatKey(concertKey);
  return concertKeyIsMarked(entry) ? copy.standIn.concertKey.replace('{key}', key) : key;
}

/** The key-change toast for a follower on the reader's own uploaded PDF, "Key: concert Fm", when it is a B♭ or E♭ part
 *  (the same test as `theirKeyText`); null for a score, a concert or bass clef PDF, an exact match, or no stand-in, so
 *  the caller keeps the toast as it was (`keyChangeNoticeText`). `leaderKey` is the leader's concert key. */
export function standInKeyChangeText(s: StandIn | null, leaderKey: string): string | null {
  if (!s || s.via === 'hash' || !isUploadedPdfSong(s.entry) || !concertKeyIsMarked(s.entry)) return null;
  return copy.standIn.keyChangeConcert.replace('{key}', formatKey(leaderKey));
}

/** The follower's line, or null for a hash match. Keys are compared in concert; the reader's own PDF is named by the
 *  key on its page, the leader's key as sent (marked concert beside a transposing part). */
export function standInLine(s: StandIn, title: string): string | null {
  if (s.via === 'hash') return null;
  if (s.whose === 'catalog') return copy.standIn.catalog.replace('{title}', title);
  if (!s.keys) return copy.standIn.own.replace('{title}', title);
  return copy.standIn.ownKeys
    .replace('{title}', title)
    .replace('{own}', ownKeyText(s.entry, s.keys.own))
    .replace('{theirs}', theirKeyText(s.entry, s.keys.theirs));
}

/**
 * The setlist row's text, or null for a hash match. `itemKey` is the row's
 * effective key; `rowPdfKey` the PDF key the row stored (`pdfKey`), which
 * stands for the setlist's key when the row has none of its own (a PDF row's
 * rendition stores none).
 */
export function standInRowLine(s: StandIn, itemKey: string | null, rowPdfKey?: string | null): string | null {
  if (s.via === 'hash') return null;
  if (s.whose === 'catalog') return copy.standIn.rowCatalog;
  const own = pdfOwnKey(s.entry);
  const theirs = itemKey || rowPdfKey;
  if (own && theirs && normalizeKeyToApi(theirs) !== own) {
    return copy.standIn.rowOwnKeys.replace('{own}', ownKeyText(s.entry, own)).replace('{theirs}', theirKeyText(s.entry, normalizeKeyToApi(theirs)));
  }
  return copy.standIn.rowOwn;
}

/**
 * The key a setlist row opens in, given its effective key (stored, or the
 * reader's preference on a book) and the stand-in its route took. The
 * effective key wins. With none, a score (LilyPond or BarStock, the catalog's
 * or the reader's own) standing in for a PDF row opens in the PDF's key the
 * row stored, as a Groove Sync follower's score stand-in opens in the
 * leader's key (`standInOpenKey`). A PDF standing in opens as itself, and an
 * exact match or a row with no `pdfKey` keeps the effective key, so nothing
 * changes for them.
 */
export function standInRowOpenKey(
  itemKey: string | null,
  row: { pdfKey?: string },
  standIn: StandIn | undefined,
): string | null {
  if (itemKey || !standIn || !row.pdfKey || isUploadedPdfSong(standIn.entry)) return itemKey;
  return row.pdfKey;
}
