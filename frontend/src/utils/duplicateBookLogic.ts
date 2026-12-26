// Making it hard to hold two copies of one PDF with many songs (code noun: collection). Pure logic for the three rules
// the import list and the Upload dialog share (ruled 2026-12-22): the same bytes are refused, a file titled like a held
// PDF is held back until the older one is removed, and a near match (a title that differs by a copy suffix, or most of
// the same songs) asks. The stores enforce bytes only; the title rules live in the dialogs, which call `uploadHold`.
import copy from '@/content/removeBook.json';
import { chartTitleKey, type TitleClashCandidate } from '@/storage/chartStore';
import { bySongs, fill, findOlderBook, pdfName, type HeldBook } from './removeBookLogic';

/** A held PDF needs at least this many distinct songs to be matched on its songs: two songs of a short PDF can sit
 *  inside any big one without the two being the same file. */
export const MIN_SONGS_FOR_OVERLAP = 5;
/** The share of a held PDF's songs a new file must carry to look like it. */
export const SONG_OVERLAP_BAR = 0.8;

/**
 * A title with the marks of a copy taken off, so "Country Book (1)", "Country Book copy" and "Copy of Country Book" read
 * as "Country Book". Off the end, repeatedly: "(n)", "copy", "copy n", "- copy", "vN" and "vN.N"; off the front, Drive's
 * own "Copy of " (repeatedly: a copy of a copy). Bare numbers, years and "Vol 2" are kept, and a title is never stripped to nothing. Empty for a blank title.
 */
export function nearTitleKey(title: string): string {
  let key = chartTitleKey(title).replace(/\s+/g, ' ');
  const strip = (pattern: RegExp): boolean => {
    const next = key.replace(pattern, '').trim();
    if (next === '' || next === key) return false;
    key = next;
    return true;
  };
  while (strip(/^copy of /));
  while (
    strip(/\s*\(\d+\)$/) ||
    strip(/(?:\s+-)?\s+copy(?:\s+\d+)?$/) ||
    strip(/\s+v\d+(?:\.\d+)?$/)
  );
  return key;
}

const distinct = (keys: readonly string[]): Set<string> => new Set(keys);

/** The share of the held PDF's distinct song keys that the new file's songs carry: 0 to 1, 0 when either side has none. */
export function songOverlap(heldKeys: readonly string[], newTitles: readonly string[]): number {
  const held = distinct(heldKeys);
  if (held.size === 0) return 0;
  const incoming = distinct(newTitles.map(chartTitleKey));
  let shared = 0;
  for (const key of held) if (incoming.has(key)) shared += 1;
  return shared / held.size;
}

/** What is known of a file about to be saved. `songTitles` are its songs when it is a PDF with many songs. */
export interface IncomingPdf {
  title: string;
  sha256?: string | null;
  songTitles?: readonly string[];
}

const sameBytes = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && a === b;

/**
 * The held PDF with many songs a new file looks like without being it: not the same bytes, not the same title (the
 * title rule is `findOlderBook`), but a title that differs only by a copy mark, or most of the same songs (the bar and
 * the floor above). A held PDF with no song keys is never matched by songs.
 * A copy mark that only the file name carries ("Gig Book (1).pdf", titled "Gig Book") is the import list's to see:
 * `copyMarkOf` in importReviewLogic.
 */
export function findLookalikeBook(books: readonly HeldBook[], file: IncomingPdf): HeldBook | undefined {
  const fileKey = chartTitleKey(file.title);
  const near = nearTitleKey(file.title);
  return books.find((book) => {
    if (sameBytes(book.sha256, file.sha256) || (fileKey !== '' && chartTitleKey(book.title) === fileKey)) return false;
    if (near !== '' && nearTitleKey(book.title) === near) return true;
    const keys = book.songTitleKeys;
    if (!keys || !file.songTitles?.length || distinct(keys).size < MIN_SONGS_FOR_OVERLAP) return false;
    return songOverlap(keys, file.songTitles) >= SONG_OVERLAP_BAR;
  });
}

/** A held chart as the same-bytes test reads it: `heldChartsOfShelf` rows fit. */
export type HeldPdfBytes = Pick<TitleClashCandidate, 'title' | 'sha256' | 'inCollection'>;

export type UploadHold =
  | { kind: 'sameBytes'; title: string }
  | { kind: 'olderBook'; book: HeldBook }
  | { kind: 'looksLike'; book: HeldBook };

/**
 * Why a file must not be saved as it is, or null. In order: the same bytes as a held PDF or chart (`title` is what to
 * call it: a PDF with many songs by its own title, never by one of its songs); the same title as a held PDF with many
 * songs (the older one has to go first); a near match (the person decides).
 */
export function uploadHold(file: IncomingPdf, held: readonly HeldPdfBytes[], books: readonly HeldBook[]): UploadHold | null {
  const sameBook = books.find((b) => sameBytes(b.sha256, file.sha256));
  if (sameBook) return { kind: 'sameBytes', title: sameBook.title };
  const sameChart = held.find((c) => !c.inCollection && sameBytes(c.sha256, file.sha256));
  if (sameChart) return { kind: 'sameBytes', title: sameChart.title };
  const older = findOlderBook(books, file.title, file.sha256);
  if (older) return { kind: 'olderBook', book: older };
  const lookalike = findLookalikeBook(books, file);
  return lookalike ? { kind: 'looksLike', book: lookalike } : null;
}

/** The note on a file that looks like a held PDF: "Remove the older one" or "Keep both anyway". */
export function looksLikeLine(book: Pick<HeldBook, 'title' | 'songCount'>): string {
  return bySongs(copy.looksLike, book);
}

/** The note on a file whose exact bytes are already held, as `title`. */
export function sameBytesLine(title: string): string {
  return fill(copy.sameBytes, { pdf: pdfName({ title }) });
}

/** The refusal when a title typed or guessed equals a held PDF's. */
export function titleHeldLine(book: Pick<HeldBook, 'title' | 'songCount'>): string {
  return bySongs(copy.titleHeld, book);
}
