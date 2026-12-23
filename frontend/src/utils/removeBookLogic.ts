// Removing a whole PDF with many songs (code noun: collection), from the PDF viewer's ⋯ menu and from the import list
// when a newer file of a held PDF is picked. Pure logic: which PDFs are held and how many setlist lines open their
// songs, the confirm and the notices, and the import list's test for "an older PDF of this title is held". The PDF's
// write is the store's `deleteCollection` (services/removeBook.ts). A remove from the viewer also deletes the owner's
// setlist lines on the PDF's songs (`dropBookLines`, written by `removeCollectionLines`); the import list's "Remove
// the older one" keeps them (ruled 2026-12-21), and they follow the new PDF by song title when it is imported from
// that same list (bookLinesFollowLogic, ruled 2026-12-22); otherwise they show as missing.
import { DRIVE_TRASH_URL } from '@/components/draftDeleteCopyLogic';
import copy from '@/content/removeBook.json';
import { reindex, type ItemsMutation } from '@/services/setlistItemsLogic';
import { chartTitleKey } from '@/storage/chartStore';
import type { CollectionEntry } from '@/storage/driveTypes';
import { isCollectionEntry, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { entryOfLine } from './contentsLineRewriteLogic';

/** A PDF with many songs the person holds, as the remove confirm and the import list's clash rule see it. */
export interface HeldBook {
  /** The PDF's Drive file id (StoredCollection.id). */
  id: string;
  title: string;
  /** Of the PDF's bytes; absent when the file carries none. */
  sha256?: string;
  songCount: number;
  /** Lines in setlists the person owns that open one of its songs. */
  lineCount: number;
  /** The PDF's distinct song titles as chartTitleKey keys, for the "looks like" test on songs (duplicateBookLogic). */
  songTitleKeys?: readonly string[];
}

type ShelfRow = Pick<
  SongSummary,
  'title' | 'format' | 'pdf_file_id' | 'pdf_pages' | 'collection_id' | 'collection_title' | 'collection_entry_id' | 'chart_sha256'
>;
type LineSetlist = Pick<Setlist, 'ownerId'> & { items: readonly Pick<Setlist['items'][number], 'songID' | 'songTitle'>[] };

/** How many lines in setlists `uid` owns open a song of the PDF (entryOfLine: by entry id, or by pages for a line
 *  written before entry ids). A line on a song that already left the PDF is missing today and is not counted. */
export function linesOpeningBook(
  setlists: readonly LineSetlist[],
  uid: string | null | undefined,
  collectionId: string,
  entries: readonly CollectionEntry[],
): number {
  if (!uid) return 0;
  let count = 0;
  for (const s of setlists) {
    if (s.ownerId !== uid) continue;
    for (const item of s.items) if (entryOfLine(item, collectionId, entries) !== null) count += 1;
  }
  return count;
}

/** The songs of one PDF with many songs as the shelf holds them, in shelf order: what its setlist lines are matched on. */
export function entriesOfBook(shelf: readonly ShelfRow[], collectionId: string): CollectionEntry[] {
  const entries: CollectionEntry[] = [];
  for (const row of shelf) {
    if (!isCollectionEntry(row) || !row.collection_entry_id || row.collection_id !== collectionId) continue;
    entries.push({ id: row.collection_entry_id, title: row.title, first: row.pdf_pages!.first, last: row.pdf_pages!.last });
  }
  return entries;
}

/**
 * The mutation that drops every line that opens a song of the PDF (entryOfLine, the test `linesOpeningBook` counts by)
 * and renumbers the rest. `entries` are the PDF's songs as they were before it was removed. Applied by `mutateItems`
 * to the items it reads itself, so a line added or a note typed since the caller's snapshot is never lost. Null when
 * no line goes.
 */
export function dropBookLines(collectionId: string, entries: readonly CollectionEntry[]): ItemsMutation {
  return (fresh) => {
    const rest = fresh.filter((item) => entryOfLine(item, collectionId, entries) === null);
    return rest.length === fresh.length ? null : reindex(rest);
  };
}

/** Each setlist `uid` owns with a line on a song of the PDF, with the items that remain once those lines are dropped.
 *  Another owner's setlist is never listed. */
export function bookLineRemovals(
  setlists: readonly Pick<Setlist, 'id' | 'ownerId' | 'items'>[],
  uid: string | null | undefined,
  collectionId: string,
  entries: readonly CollectionEntry[],
): { setlistId: string; items: SetlistItem[] }[] {
  if (!uid) return [];
  const drop = dropBookLines(collectionId, entries);
  const removals: { setlistId: string; items: SetlistItem[] }[] = [];
  for (const s of setlists) {
    if (s.ownerId !== uid) continue;
    const items = drop(s.items);
    if (items !== null) removals.push({ setlistId: s.id, items });
  }
  return removals;
}

/** The PDFs with many songs on the shelf, in shelf order, each with its song count and the owner's line count. */
export function heldBooksOfShelf(
  shelf: readonly ShelfRow[],
  setlists: readonly LineSetlist[],
  uid: string | null | undefined,
): HeldBook[] {
  const byId = new Map<string, { title: string; sha256?: string; entries: CollectionEntry[] }>();
  for (const row of shelf) {
    if (!isCollectionEntry(row) || !row.collection_entry_id) continue;
    const id = row.collection_id!;
    let book = byId.get(id);
    if (!book) {
      book = { title: row.collection_title ?? '', ...(row.chart_sha256 ? { sha256: row.chart_sha256 } : {}), entries: [] };
      byId.set(id, book);
    }
    book.entries.push({ id: row.collection_entry_id, title: row.title, first: row.pdf_pages!.first, last: row.pdf_pages!.last });
  }
  return [...byId].map(([id, b]) => ({
    id,
    title: b.title,
    ...(b.sha256 ? { sha256: b.sha256 } : {}),
    songCount: b.entries.length,
    lineCount: linesOpeningBook(setlists, uid, id, b.entries),
    songTitleKeys: [...new Set(b.entries.map((e) => chartTitleKey(e.title)))],
  }));
}

/**
 * The PDF "Remove this PDF and its songs" removes for the open chart, or null when the row is not offered: the chart
 * is not a song of a held PDF with many songs, Drive is not connected, or the viewer is following a Groove Sync
 * session (#771, as viewerDeletePlan).
 */
export function removeBookOffer(
  row: ShelfRow | undefined,
  books: readonly HeldBook[],
  ctx: { following: boolean; connected: boolean },
): HeldBook | null {
  if (!row || ctx.following || !ctx.connected || !isUploadedPdfSong(row)) return null;
  if (!isCollectionEntry(row) || !row.collection_entry_id) return null;
  return books.find((b) => b.id === row.collection_id) ?? null;
}

/** `{pdf}`, `{count}` and `{n}` filled in one pass, so a title is never read as a pattern or as another slot. */
export function fill(template: string, values: { pdf?: string; count?: number; n?: number }): string {
  return template.replace(/\{(pdf|count|n)\}/g, (whole, slot: 'pdf' | 'count' | 'n') => {
    const value = values[slot];
    return value === undefined ? whole : String(value);
  });
}

export const pdfName = (book: Pick<HeldBook, 'title'>) => book.title.trim() || copy.thisPdf;
export const bySongs = (forms: { one: string; many: string }, book: Pick<HeldBook, 'title' | 'songCount'>) =>
  fill(book.songCount === 1 ? forms.one : forms.many, { pdf: pdfName(book), count: book.songCount });

/** What becomes of the owner's setlist lines on the PDF's songs: `removed` from the PDF viewer's menu, `kept` (they
 *  follow the new PDF by song title if it is imported from the same list, and show as missing if not) from the import
 *  list's "Remove the older one", `keptMissing` when the new file is imported as one chart, which they cannot follow. */
export type BookLinesFate = 'removed' | 'kept' | 'keptMissing';

/** The question before a PDF and its songs are removed; the setlist sentence only when a line opens one of them. */
export function removeBookConfirmText(book: Pick<HeldBook, 'title' | 'songCount' | 'lineCount'>, lines: BookLinesFate): string {
  const question = bySongs(copy.confirm, book);
  if (book.lineCount <= 0) return question;
  const forms = copy.confirmLines[lines];
  return `${question} ${fill(book.lineCount === 1 ? forms.one : forms.many, { n: book.lineCount })}`;
}

/** What App shows once it is gone, with the link to Drive Trash a single chart's delete shows. */
export function removedBookNotice(book: Pick<HeldBook, 'title' | 'songCount'>): { text: string; href: string } {
  return { text: bySongs(copy.removed, book), href: DRIVE_TRASH_URL };
}

/** The error line when the remove failed; `reason` is a sentence (driveFailureReason). */
export function removeBookFailedLine(reason: string): string {
  return copy.removeFailed.replace('{reason}', () => reason);
}

/** The import list's note on a file whose older PDF is held. */
export function olderBookLine(book: Pick<HeldBook, 'title' | 'songCount'>): string {
  return bySongs(copy.olderHeld, book);
}

/**
 * The held PDF with many songs a new one of this title would sit beside: the same title (chartTitleKey, as every
 * title rule) and other bytes. The same bytes are the same file, which the import list already refuses by its own
 * note; a file or a held PDF with no hash cannot be shown to be the same, so the title decides. No title, no clash.
 */
export function findOlderBook<B extends Pick<HeldBook, 'title' | 'sha256'>>(
  books: readonly B[],
  title: string,
  sha256: string | null | undefined,
): B | undefined {
  const key = chartTitleKey(title);
  if (key === '') return undefined;
  return books.find((b) => chartTitleKey(b.title) === key && !(sha256 && b.sha256 === sha256));
}
