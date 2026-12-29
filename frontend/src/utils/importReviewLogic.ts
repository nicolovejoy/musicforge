// The import list's logic: the guesses for one file combined into one, the catalog match, the review's reducer, the
// notes that say why a row is left out or blocks the import, and the labels.
// The order of trust between a file's name, its properties and its first page (combineGuesses) follows what a
// player's real collection of 46 PDFs showed on 2026-11-30: nearly every file printed its title at the top of page 1,
// and the few with a Title or Author property held a file name or the engraver's name there.
import copy from '@/content/pdfDetails.json';
import scoreCopy from '@/content/musicXmlImport.json';
import manySongsCopy from '@/content/manySongsPdf.json';
import { validatePdfFile } from '@/components/addChartLogic';
import {
  isMusicXmlFile,
  scoreBarstockForSave,
  scoreDraftKey,
  scoreTitleOfFileName,
} from '@/lib/musicXml/musicXmlImportLogic';
import type { ImportResult } from '@/lib/musicXml/musicXmlOpen';
import type { ImportedScore } from '@/lib/musicXml/musicXmlToBarstock';
import { chartTitleKey, findDuplicateTitle, findPdfClash, type TitleClashCandidate } from '@/storage/chartStore';
import { songGroupKey } from './songVersionsLogic';
import { sameSongOnPages } from '@/storage/collectionLogic';
import { PDF_UPLOAD_MAX_BYTES } from '@/storage/driveTypes';
import { formatKey, isCollectionEntry, isWrittenFor, type SongSummary, type WrittenFor } from '@/types/catalog';
import { isDriveSongId } from '@/types/chartRef';
import {
  copyMarkOfFileName,
  guessFromFileName,
  guessFromProperties,
  looksUntitled,
  looseTitleKey,
  type GuessSource,
  type Guessed,
  type ImportGuess,
  type PdfInfo,
} from './importGuessLogic';
import type { PageGuess } from './pageTextGuessLogic';
import type { EditorSeed } from './contentsEditorLogic';
import { findLookalikeBook, looksLikeLine, titleHeldLine } from './duplicateBookLogic';
import { findOlderBook, olderBookLine, type BookLinesFate, type HeldBook } from './removeBookLogic';
import { COLLECTION_MIN_ENTRIES, entriesFromOutline, type OutlineNode } from './pdfOutlineLogic';
import { catalogSkipTitleKey } from './catalogSkipLogic';
import {
  concertKeyOfPageKey,
  detailsFromDraft,
  PAGE_KEY_CHOICES,
  pageKeyOfConcertKey,
  type PdfDetailsDraft,
} from './pdfDetailsLogic';

export type DraftField = 'title' | 'composer' | 'writtenFor' | 'pageKey';
export interface GuessMark {
  source: GuessSource;
  label?: string;
  /** A page key only: the concert key it was derived from (Guessed.concertKey); the key follows a corrected
   *  "written for" (pageKeyForWrittenFor). */
  concertKey?: string;
}
export type CatalogTitleIndex = ReadonlyMap<string, SongSummary>;

const DRAFT_FIELDS: readonly DraftField[] = ['title', 'composer', 'writtenFor', 'pageKey'];

/** Hosted rows by looseTitleKey, the first row winning; Drive rows left out. */
export function catalogTitleIndex(hostedRows: readonly SongSummary[]): CatalogTitleIndex {
  const index = new Map<string, SongSummary>();
  for (const row of hostedRows) {
    if (isDriveSongId(row.song_id)) continue;
    const key = looseTitleKey(row.title);
    if (key !== '' && !index.has(key)) index.set(key, row);
  }
  return index;
}

/** Loose forms, spaces removed: what two titles are compared by. */
function compactTitleKey(text: string): string {
  return looseTitleKey(text).replace(/\s+/g, '');
}

/** Two titles agree when their loose forms, spaces removed, are equal, or one starts with the other and the shorter
 *  has at least 4 characters. */
function titlesAgree(a: string, b: string): boolean {
  const x = compactTitleKey(a);
  const y = compactTitleKey(b);
  if (x === '' || y === '') return false;
  if (x === y) return true;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  return shorter.length >= 4 && longer.startsWith(shorter);
}

/** Letters and no lower case: a title set in capitals, whose spelling another source gives better. */
function isAllCapitals(text: string): boolean {
  return /\p{L}/u.test(text) && !/\p{Ll}/u.test(text);
}

function guessed<T>(value: T, source: GuessSource, label?: string): Guessed<T> {
  return label === undefined ? { value, source } : { value, source, label };
}

/** A page key derived from a concert key, carrying that concert key. */
function derivedPageKey(pageKey: string, source: GuessSource, concertKey: string): Guessed<string> {
  return { value: pageKey, source, concertKey };
}

/** The guesses of one file, field by field in the order of trust each block below states. The title is always set. */
export function combineGuesses(input: {
  fileName: string;
  info: PdfInfo;
  page: PageGuess | null;
  catalog: CatalogTitleIndex;
}): ImportGuess {
  const fromName = guessFromFileName(input.fileName);
  const fromProps = guessFromProperties(input.info, input.fileName);
  const page = input.page ?? {};
  const result: ImportGuess = {};

  // Title: the page's when it agrees with the file name's or the properties', or the file name says nothing. Else the
  // properties', else the file name's. An all-capitals page title that agrees gives the spelling of what it agrees
  // with: the file name's (when it names the file), else the properties'; the page's only when the name is untitled.
  const nameUntitled = looksUntitled(fromName.title);
  const pageTitle = page.title;
  const agreesName = !!pageTitle && titlesAgree(pageTitle.value, fromName.title);
  const agreesProps =
    !!pageTitle && fromProps.title !== undefined && titlesAgree(pageTitle.value, fromProps.title);
  if (pageTitle && (agreesName || agreesProps || nameUntitled)) {
    if (!isAllCapitals(pageTitle.value)) result.title = pageTitle;
    else if (agreesName && !nameUntitled) result.title = guessed(fromName.title, 'fileName');
    else if (agreesProps) result.title = guessed(fromProps.title!, 'properties');
    else result.title = pageTitle;
  } else if (fromProps.title !== undefined) {
    result.title = guessed(fromProps.title, 'properties');
  } else {
    result.title = guessed(fromName.title, 'fileName');
  }

  // Composer: a credit on page 1; else the catalog row of the title. Never the properties' Author: in real files it
  // names the engraver or the transcriber. A credit whose whole line ("By the River") is the title is the title; a
  // line that only starts like it ("Music by Cole Porter" under "Music") is a credit.
  const credit = page.composer;
  const titleKey = compactTitleKey(result.title.value);
  const creditIsTitle =
    !!credit?.label && titleKey !== '' && compactTitleKey(`${credit.label} ${credit.value}`) === titleKey;
  const catalogComposer = (input.catalog.get(looseTitleKey(result.title.value))?.composer ?? '').trim();
  if (credit && !creditIsTitle) result.composer = credit;
  else if (catalogComposer !== '') result.composer = guessed(catalogComposer, 'catalog');

  // Written for: the file name's; else the page's (an instrument line, or 'C' from a Concert Key line).
  if (fromName.writtenFor) result.writtenFor = guessed(fromName.writtenFor, 'fileName');
  else if (page.writtenFor) result.writtenFor = page.writtenFor;

  // Key, as on the page: a Concert Key line, shown in the guessed written for (or 'C'); else the file name's (concert
  // when the name also names a B♭ or E♭ part: the tune's key, then the part); else the chords. A key derived from a
  // concert key carries it, so it follows the written for the row ends up with (mergeGuess, pageKeyForWrittenFor).
  if (page.concertKey) {
    const writtenFor = result.writtenFor?.value ?? 'C';
    const pageKey = pageKeyOfConcertKey(page.concertKey.value, writtenFor);
    if (pageKey !== '') result.pageKey = derivedPageKey(pageKey, 'pageKeyLine', page.concertKey.value);
  }
  if (!result.pageKey && fromName.key) {
    const transposing = fromName.writtenFor === 'Bb' || fromName.writtenFor === 'Eb';
    if (transposing) {
      const pageKey = pageKeyOfConcertKey(fromName.key, fromName.writtenFor!);
      if (pageKey !== '') result.pageKey = derivedPageKey(pageKey, 'fileName', fromName.key);
    } else {
      result.pageKey = guessed(fromName.key, 'fileName');
    }
  }
  if (!result.pageKey && page.pageKey) result.pageKey = page.pageKey;

  return result;
}

function heldFormat(format: SongSummary['format']): TitleClashCandidate['format'] {
  if (format === 'pdf-upload' || format === 'barstock') return format;
  return 'lilypond';
}

/** The person's own charts on the shelf (Drive rows), as the duplicate rule sees them. */
export function heldChartsOfShelf(shelf: readonly SongSummary[]): TitleClashCandidate[] {
  const held: TitleClashCandidate[] = [];
  for (const row of shelf) {
    if (!isDriveSongId(row.song_id)) continue;
    const candidate: TitleClashCandidate = { id: row.song_id, title: row.title, format: heldFormat(row.format) };
    if (candidate.format === 'pdf-upload') {
      if (row.default_key) candidate.defaultKey = row.default_key;
      if (row.written_for) candidate.writtenFor = row.written_for;
      if (row.chart_sha256) candidate.sha256 = row.chart_sha256;
      if (isCollectionEntry(row)) candidate.inCollection = true;
    }
    held.push(candidate);
  }
  return held;
}

/** Why a row is left out for good: a PDF that is not one or is too large, or a MusicXML file that is not imported. */
export type InvalidReason = 'notPdf' | 'tooBig' | 'notMusicXml' | 'noChords' | 'timewise';

/** One song of a PDF with many songs, as the list edits it: pages as typed (a whole number, 1 to the file's pages). */
export interface CollectionEntryDraft {
  key: string;
  title: string;
  first: string;
  last: string;
  /** A PAGE_KEY_CHOICES entry, or '' when the bookmark names none. Not editable in the list. */
  pageKey: string;
  included: boolean;
  /** A song the catalog already has, marked in the contents editor (MARK_SONGS) or found by its bookmark (READ with a
   *  catalog): left out, and the list offers no way to include or change it. It is part of the review alone and is saved
   *  nowhere. */
  inCatalog?: true;
}
/** The review row of a PDF whose outline gives songs. `asOne` turns it back into an ordinary single-chart row; its
 *  entries are kept meanwhile. */
export interface CollectionDraft {
  entries: CollectionEntryDraft[];
  asOne: boolean;
  makeSetlist: boolean;
  /** Bookmarks that pointed at no page and were left out (entriesFromOutline). */
  dropped: number;
  /** True when the songs came from the contents editor (MARK_SONGS), false when from the PDF's bookmarks. */
  marked: boolean;
}

export interface ReviewRow {
  id: string;
  /** 'score': a MusicXML file, saved as a BarStock score with its source kept beside it (isMusicXmlFile). */
  kind: 'pdf' | 'score';
  file: File;
  fileName: string;
  size: number;
  read: 'pending' | 'done';
  pages: number | null;
  hasText: boolean | null;
  /** Hex SHA-256 of the file's bytes, once read; null before or when it could not be computed. */
  sha256: string | null;
  draft: PdfDetailsDraft;
  marks: Partial<Record<DraftField, GuessMark>>;
  edited: readonly DraftField[];
  skipped: boolean;
  /** True from the moment READ leaves the row out for the chart title rule alone (a chart held, or an earlier one-chart
   *  row, of that title and key; never the same bytes) until the person presses Leave out or Include on it. `skipped` alone
   *  cannot tell that from a row left out by hand. MARK_SONGS includes such a row, and leaves it out again when the songs
   *  are taken away; AS_ONE leaves it out as one chart and includes it as its songs. It is not set for a row left out as
   *  "Same as" an earlier file when either has many songs (sameTitleAsEarlierBook): marking songs or turning it into one
   *  chart does not end that, so those leave the row as it is. */
  outForTitle: boolean;
  /** True from the moment a row is left out because a held PDF with many songs holds it back (bookHoldOf: an older one of
   *  its title with other bytes, or one it looks like) until the person presses Leave out, Include or Keep both on it.
   *  A PDF row of any kind is held back (ruled 2026-12-22): turning it into one chart does not free it. */
  outForBook: boolean;
  /** True from the moment the row is left out because the catalog already has every one of its songs (everySongInCatalog)
   *  until the person presses Leave out or Include on it. Include does not bring such a row in as its songs; AS_ONE brings it in as
   *  one chart and leaves it out again as its songs. */
  outForCatalog: boolean;
  /** True once the person pressed "Keep both anyway" on a row that only looks like a held PDF (KEEP_BOTH). It never
   *  frees an exact title: a row asked for its file name's copy mark (copyMarkOf) is given that mark on its title. */
  keepBoth: boolean;
  invalid: InvalidReason | null;
  /** A score row once read: what importMusicXml made of the file. Null for a PDF, or before the read. */
  score: ImportedScore | null;
  /** A PDF with many songs once read; null for every other row (set by the row factories, READ and MARK_SONGS). */
  collection: CollectionDraft | null;
  /** READ's fileTitle: what the file alone calls itself, kept for MARK_SONGS. Null before the read or when it gave none. */
  fileTitle: Guessed<string> | null;
}
export interface ReviewState {
  rows: readonly ReviewRow[];
}
export type ReviewAction =
  | {
      type: 'READ';
      id: string;
      pages: number | null;
      hasText: boolean;
      guess: ImportGuess;
      sha256: string | null;
      held: readonly TitleClashCandidate[];
      /** The PDF's bookmarks (ReadResult.outline); undefined and null alike: none. */
      outline?: OutlineNode[] | null;
      /** What the file alone calls itself: its properties' title, else its file name's (ReadResult.fileTitle). A PDF with
       *  many songs is titled by it, never by page 1. */
      fileTitle?: Guessed<string> | null;
      /** The PDFs with many songs the person holds at that moment (heldBooksOfShelf); none when absent. */
      books?: readonly HeldBook[];
      /** The hosted catalog: a bookmark song it already has (catalogSkipTitleKey) arrives left out. None when absent. */
      catalog?: CatalogTitleIndex;
    }
  | {
      type: 'READ_SCORE';
      id: string;
      result: ImportResult;
      sha256: string | null;
      /** The sources the person already keeps (ChartStore.listSources): the same bytes are left out. */
      heldSources: readonly { sha256: string }[];
    }
  | { type: 'EDIT'; id: string; field: DraftField; value: string }
  | { type: 'SKIP'; id: string }
  | { type: 'INCLUDE'; id: string }
  /** "Keep both anyway" on a row that only looks like a held PDF: the row is in and the question is not asked again.
   *  `books` are the held PDFs with many songs: a row whose title is a held one's but for its file name's copy mark
   *  (copyMarkOf) takes the mark on its title, as if typed ("Gig Book (1)"), so the two never share a title. */
  | { type: 'KEEP_BOTH'; id: string; books?: readonly HeldBook[] }
  /** "Remove the older one" finished on row `id`: that row is in, and so is every other row that was left out for a
   *  held PDF and now has none. `books` are the held PDFs with many songs that remain. */
  | { type: 'BOOK_REMOVED'; id: string; books: readonly HeldBook[] }
  | { type: 'ENTRY_EDIT'; id: string; entryKey: string; field: 'title' | 'first' | 'last'; value: string }
  | { type: 'ENTRY_SKIP' | 'ENTRY_INCLUDE'; id: string; entryKey: string }
  | { type: 'AS_ONE'; id: string; asOne: boolean; books?: readonly HeldBook[] }
  | { type: 'MAKE_SETLIST'; id: string; on: boolean }
  /** The songs the person marked in the contents editor, in page order; an empty list takes them away. `held` is the
   *  person's charts of that moment, as READ takes them: a row whose bytes are held, or are an earlier included row's,
   *  is not marked (sameBytesNote). */
  | {
      type: 'MARK_SONGS';
      id: string;
      /** `leftOut`: the catalog already has the song (the editor's MarkedSong); it arrives left out. */
      songs: readonly { title: string; first: number; last: number; leftOut?: true }[];
      held: readonly TitleClashCandidate[];
      books?: readonly HeldBook[];
    };

/** A draft with its marks and the fields the person changed. */
export interface MarkedDraft {
  draft: PdfDetailsDraft;
  marks: Partial<Record<DraftField, GuessMark>>;
  edited: readonly DraftField[];
}

/** The page key once "written for" becomes `writtenFor`: a key derived from a concert key (its mark carries it) that
 *  the person has not changed shows that concert key in the new written for; any other key stays. Shared by the list's
 *  EDIT, mergeGuess and the one-file dialog. */
export function pageKeyForWrittenFor(current: MarkedDraft, writtenFor: WrittenFor): string {
  const concertKey = current.marks.pageKey?.concertKey;
  if (!concertKey || current.edited.includes('pageKey')) return current.draft.pageKey;
  const shown = pageKeyOfConcertKey(concertKey, writtenFor);
  return shown !== '' ? shown : current.draft.pageKey;
}

function markOf(g: Guessed<unknown>): GuessMark {
  return {
    source: g.source,
    ...(g.label !== undefined ? { label: g.label } : {}),
    ...(g.concertKey !== undefined ? { concertKey: g.concertKey } : {}),
  };
}

/** A guess laid over a draft: each guessed field the person has not changed takes the guess and its mark; a field the
 *  guess lacks, or guesses empty, keeps its value and mark. Shared by the list's READ and the one-file dialog. */
export function mergeGuess(current: MarkedDraft, guess: ImportGuess): Pick<MarkedDraft, 'draft' | 'marks'> {
  const draft: PdfDetailsDraft = { ...current.draft };
  const marks: Partial<Record<DraftField, GuessMark>> = { ...current.marks };
  for (const field of DRAFT_FIELDS) {
    const g = guess[field];
    if (!g || current.edited.includes(field)) continue;
    if (field === 'writtenFor') {
      if (!isWrittenFor(g.value)) continue;
      draft.writtenFor = g.value;
    } else {
      if (typeof g.value !== 'string' || g.value.trim() === '') continue;
      draft[field] = g.value;
    }
    marks[field] = markOf(g);
  }
  // A key derived from a concert key was shown in the guessed written for (combineGuesses); show it in the written for
  // the draft ends up with, which the person may have chosen.
  draft.pageKey = pageKeyForWrittenFor({ draft, marks, edited: current.edited }, draft.writtenFor);
  return { draft, marks };
}

/** A score row before its file is read: titled from the file name, in concert ("written for" is never asked). */
function initialScoreRow(file: File, index: number, maxBytes: number): ReviewRow {
  const invalid = file.size > maxBytes ? 'tooBig' : null;
  const title = scoreTitleOfFileName(file.name);
  return {
    id: `row-${index}`,
    kind: 'score',
    file,
    fileName: file.name,
    size: file.size,
    read: invalid ? 'done' : 'pending',
    pages: null,
    hasText: null,
    sha256: null,
    draft: { title, composer: '', writtenFor: 'C', pageKey: '' },
    marks: title !== '' ? { title: { source: 'fileName' } } : {},
    edited: [],
    skipped: invalid !== null,
    outForTitle: false,
    outForBook: false,
    outForCatalog: false,
    keepBoth: false,
    invalid,
    score: null,
    collection: null,
    fileTitle: null,
  };
}

/** Rows in file order, each filled at once from its file name (marked 'fileName'); invalid files left out and read.
 *  A MusicXML file (by extension) is a score row; every other file is a PDF row. */
export function initialReview(
  files: readonly File[],
  defaultWrittenFor: WrittenFor,
  maxBytes: number = PDF_UPLOAD_MAX_BYTES,
): ReviewState {
  const rows = files.map((file, index): ReviewRow => {
    if (isMusicXmlFile(file.name)) return initialScoreRow(file, index, maxBytes);
    const invalid = validatePdfFile(file, Infinity).ok ? (validatePdfFile(file, maxBytes).ok ? null : 'tooBig') : 'notPdf';
    const blank: MarkedDraft = {
      draft: { title: '', composer: '', writtenFor: defaultWrittenFor, pageKey: '' },
      marks: {},
      edited: [],
    };
    const fromName = combineGuesses({ fileName: file.name, info: {}, page: null, catalog: new Map() });
    const { draft, marks } = mergeGuess(blank, fromName);
    return {
      id: `row-${index}`,
      kind: 'pdf',
      file,
      fileName: file.name,
      size: file.size,
      read: invalid ? 'done' : 'pending',
      pages: null,
      hasText: null,
      sha256: null,
      draft,
      marks,
      edited: [],
      skipped: invalid !== null,
      outForTitle: false,
      outForBook: false,
      outForCatalog: false,
      keepBoth: false,
      invalid,
      score: null,
      collection: null,
      fileTitle: null,
    };
  });
  return { rows };
}

function rowPdf(row: ReviewRow): { title: string; key?: string; writtenFor: WrittenFor } {
  const key = concertKeyOfPageKey(row.draft.pageKey, row.draft.writtenFor);
  return { title: row.draft.title, ...(key ? { key } : {}), writtenFor: row.draft.writtenFor };
}

function asCandidate(row: ReviewRow): TitleClashCandidate {
  const key = concertKeyOfPageKey(row.draft.pageKey, row.draft.writtenFor);
  return {
    id: row.id,
    title: row.draft.title,
    format: 'pdf-upload',
    ...(key ? { defaultKey: key } : {}),
    writtenFor: row.draft.writtenFor,
  };
}

/** The rows before `index` of one kind that a row is compared with: not skipped, not invalid. */
function earlierIncludedRows(rows: readonly ReviewRow[], index: number, kind: ReviewRow['kind']): ReviewRow[] {
  return rows.slice(0, index).filter((r) => r.kind === kind && !r.skipped && r.invalid === null);
}

/** The PDF rows before `index` a PDF row's labels are compared with. A score row never clashes with a PDF. */
function earlierIncluded(rows: readonly ReviewRow[], index: number): TitleClashCandidate[] {
  return earlierIncludedRows(rows, index, 'pdf').filter((r) => !isCollectionRow(r)).map(asCandidate);
}

/** A PDF with many songs that is imported as its songs (not turned back into one chart). Its title is not a chart's. */
function isCollectionRow(row: ReviewRow): boolean {
  return row.collection !== null && !row.collection.asOne;
}

/**
 * The held PDF with many songs a row would sit beside as a newer one: a PDF row, imported as its songs or as one chart,
 * whose title is a held one's, with other bytes (findOlderBook; ruled 2026-12-22). Such a row is left out until the
 * older PDF is removed or the row is given another title. A score row is no PDF and never clashes here, and a row not
 * read yet has only a file name's guess of a title, so it clashes with nothing until it is read.
 */
export function olderBookOf(row: ReviewRow, books: readonly HeldBook[]): HeldBook | undefined {
  return row.kind === 'pdf' && row.read === 'done' ? findOlderBook(books, row.draft.title, row.sha256) : undefined;
}

/** The titles of the songs a row would be imported as, for the "looks like" test on songs; none for one chart. */
function includedSongTitles(row: ReviewRow): string[] | undefined {
  if (!isCollectionRow(row)) return undefined;
  return row.collection!.entries.filter((e) => e.included && e.title.trim() !== '').map((e) => e.title);
}

/**
 * The copy mark of a row's file name ("(1)", "- Copy": copyMarkOfFileName) while it still counts: the row's title is
 * the file name's own guess, which left the mark out. It no longer counts once the person typed a title, or when the
 * title is the PDF's properties' Title or differs from the file name's: such a file is truly titled that.
 */
export function copyMarkOf(row: ReviewRow): string | null {
  if (row.kind !== 'pdf' || row.edited.includes('title') || row.marks.title?.source === 'properties') return null;
  const mark = copyMarkOfFileName(row.fileName);
  if (mark === null) return null;
  return chartTitleKey(guessFromFileName(row.fileName).title) === chartTitleKey(row.draft.title) ? mark : null;
}

/** What holds a PDF row back: `olderBookHeld`, a held PDF of its exact title (blocks until it is removed), or
 *  `looksLikeBook`, a held PDF it only looks like (a copy mark on the title or on the file name, most of its songs),
 *  which "Keep both anyway" answers. A file named "Gig Book (1).pdf" is titled "Gig Book" and still only looks like a
 *  held Gig Book: the mark its title left out makes it a copy, not a newer file (copyMarkOf). */
export type BookHold =
  | { kind: 'olderBookHeld'; book: HeldBook; asChart?: true }
  | { kind: 'looksLikeBook'; book: HeldBook };

export function bookHoldOf(row: ReviewRow, books: readonly HeldBook[]): BookHold | undefined {
  const older = olderBookOf(row, books);
  if (older && !row.keepBoth && copyMarkOf(row) !== null) return { kind: 'looksLikeBook', book: older };
  if (older) return { kind: 'olderBookHeld', book: older, ...(isCollectionRow(row) ? {} : { asChart: true as const }) };
  if (row.kind !== 'pdf' || row.read !== 'done' || row.keepBoth) return undefined;
  const songTitles = includedSongTitles(row);
  const lookalike = findLookalikeBook(books, {
    title: row.draft.title,
    sha256: row.sha256,
    ...(songTitles ? { songTitles } : {}),
  });
  return lookalike ? { kind: 'looksLikeBook', book: lookalike } : undefined;
}

/** What the setlist lines on a removed older PDF's songs become when this row is imported: they follow it by song title
 *  as its songs, and show as missing if it is imported as one chart (removeBookConfirmText). */
export function linesFateOfRow(row: ReviewRow): Extract<BookLinesFate, 'kept' | 'keptMissing'> {
  return isCollectionRow(row) ? 'kept' : 'keptMissing';
}

/** The earlier included PDF row of this row's title when either is imported as its songs (the same title means the same
 *  PDF, as a held one's does; two one-chart rows keep the chart rule, which also reads the key). */
function sameTitleAsEarlierBook(rows: readonly ReviewRow[], index: number): ReviewRow | undefined {
  const row = rows[index];
  const key = chartTitleKey(row.draft.title);
  if (row.kind !== 'pdf' || row.read !== 'done' || key === '') return undefined;
  return earlierIncludedRows(rows, index, 'pdf').find(
    (r) => r.read === 'done' && chartTitleKey(r.draft.title) === key && (isCollectionRow(row) || isCollectionRow(r)),
  );
}

/** A row imported as its songs whose every song the catalog already has: nothing in it to add (READ leaves it out). */
export function everySongInCatalog(row: ReviewRow): boolean {
  return isCollectionRow(row) && row.collection!.entries.length > 0 && row.collection!.entries.every((e) => e.inCatalog);
}

/** Whether the row offers "Mark the songs in this PDF": a read PDF of two or more pages that has no bookmarked songs.
 *  A row whose songs were marked keeps offering it, to change them. A row left out keeps it too: marking its songs
 *  includes a row left out for the chart title rule (outForTitle), since a PDF with many songs is not held to that rule.
 *  A held PDF's title or a "Same as" an earlier file is not that rule: marking leaves a row held back by either as it is. */
export function offersMarkSongs(row: ReviewRow): boolean {
  return (
    row.kind === 'pdf' &&
    row.read === 'done' &&
    row.invalid === null &&
    row.pages !== null &&
    row.pages >= 2 &&
    (row.collection === null || row.collection.marked)
  );
}

/** The ids of the rows the list offers "Mark the songs in this PDF" on: offersMarkSongs, less a row whose bytes are
 *  held already or are the same file as an earlier included row (sameBytesNote). No marking gets such a file imported. */
export function rowsOfferingMarkSongs(state: ReviewState, held: readonly TitleClashCandidate[]): ReadonlySet<string> {
  const out = new Set<string>();
  state.rows.forEach((row, index) => {
    if (offersMarkSongs(row) && sameBytesNote(state.rows, index, held) === null) out.add(row.id);
  });
  return out;
}

/** A marked row's songs as the contents editor starts from them. An entry whose page boxes no longer hold whole
 *  numbers is left out. */
export function markSeeds(row: ReviewRow): EditorSeed[] {
  if (!row.collection?.marked) return [];
  const seeds: EditorSeed[] = [];
  for (const e of row.collection.entries) {
    const first = wholeNumber(e.first);
    const last = wholeNumber(e.last);
    if (first === null || last === null) continue;
    seeds.push({ entryId: e.key, title: e.title, first, last });
  }
  return seeds;
}

/** The title and pages of the songs of a collection: the one place that says what is wrong with an included song.
 *  Keyed by entry key; only included songs of a row imported as its songs are checked. */
export function entryNotes(row: ReviewRow): ReadonlyMap<string, readonly EntryNote[]> {
  const out = new Map<string, readonly EntryNote[]>();
  if (!row.collection || row.collection.asOne) return out;
  const pages = row.pages ?? 0;
  // The included songs before this one with a title and good pages: a later song the same as one of them is sameSong.
  const earlier: { title: string; first: number; last: number }[] = [];
  for (const e of row.collection.entries) {
    if (!e.included) continue;
    const notes: EntryNote[] = [];
    const titled = e.title.trim() !== '';
    if (!titled) notes.push({ kind: 'noTitle' });
    const first = wholeNumber(e.first);
    const last = wholeNumber(e.last);
    const goodPages = !(first === null || last === null || first < 1 || last > pages || first > last);
    if (!goodPages) notes.push({ kind: 'badPages' });
    if (titled && goodPages) {
      const song = { title: e.title, first: first!, last: last! };
      if (sameSongOnPages(earlier, song)) notes.push({ kind: 'sameSong' });
      else earlier.push(song);
    }
    if (notes.length > 0) out.set(e.key, notes);
  }
  return out;
}

/** `sameSong`: the title and the pages of an earlier included song of the PDF; the two would be one Browse row with
 *  two versions nothing but their entry ids tells apart (sameSongOnPages). */
export type EntryNote = { kind: 'noTitle' } | { kind: 'badPages' } | { kind: 'sameSong' };

/** A whole number typed in a page box ('  8 ' is 8); null for anything else, an empty box included. */
function wholeNumber(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** The title this collection row takes from the file itself (R13): its properties' title or its file name's, never
 *  page 1's. `fileTitle` is that guess; without it only a guess from those sources is used. */
function fileLevelGuess(guess: ImportGuess, fileTitle: Guessed<string> | null | undefined): ImportGuess {
  const { title, ...rest } = guess;
  const own = fileTitle ?? (title && (title.source === 'properties' || title.source === 'fileName') ? title : undefined);
  return own ? { ...rest, title: own } : rest;
}

/** Part D: the same bytes as a held PDF, or as an earlier included row (not skipped, not invalid: leaving the first
 *  copy out frees the second). Checked before the title rule; no label change clears it. */
function sameBytesNote(rows: readonly ReviewRow[], index: number, held: readonly TitleClashCandidate[]): RowNote | null {
  const sha = rows[index].sha256;
  if (!sha) return null;
  if (held.some((c) => c.format === 'pdf-upload' && c.sha256 === sha)) return { kind: 'alreadyHeld' };
  const earlier = earlierIncludedRows(rows, index, 'pdf').find((r) => r.sha256 === sha);
  return earlier ? { kind: 'sameFile', fileName: earlier.fileName } : null;
}

/** A score row's source: the same bytes as a kept source, or as an earlier included score row (leaving out the first
 *  copy frees the second). Checked before the title rule; no edit clears it. */
function sameSourceNote(
  rows: readonly ReviewRow[],
  index: number,
  heldSources: readonly { sha256: string }[],
): RowNote | null {
  const sha = rows[index].sha256;
  if (!sha) return null;
  if (heldSources.some((s) => s.sha256 === sha)) return { kind: 'sourceHeld' };
  const earlier = earlierIncludedRows(rows, index, 'score').find((r) => r.sha256 === sha);
  return earlier ? { kind: 'sourceHeld', fileName: earlier.fileName } : null;
}

/** What a read score fills in, marked as read from the file. */
function scoreGuess(score: ImportedScore): ImportGuess {
  const pageKey = scoreDraftKey(score);
  return {
    ...(score.title ? { title: guessed(score.title, 'scoreFile') } : {}),
    ...(score.composer ? { composer: guessed(score.composer, 'scoreFile') } : {}),
    ...(pageKey ? { pageKey: guessed(pageKey, 'scoreFile') } : {}),
  };
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  const index = state.rows.findIndex((r) => r.id === action.id);
  if (index < 0) return state;
  const current = state.rows[index];
  let next: ReviewRow;
  switch (action.type) {
    case 'READ': {
      if (current.kind !== 'pdf' || current.invalid !== null) return state;
      const built =
        action.pages !== null && action.outline ? entriesFromOutline(action.outline, action.pages) : null;
      const isCollection = built !== null && built.entries.length >= COLLECTION_MIN_ENTRIES;
      const merged = mergeGuess(current, isCollection ? fileLevelGuess(action.guess, action.fileTitle) : action.guess);
      const { catalog } = action;
      const inCatalog = (title: string): boolean => {
        const key = catalog ? catalogSkipTitleKey(title) : '';
        return key !== '' && catalog!.has(key);
      };
      next = {
        ...current,
        ...merged,
        read: 'done',
        pages: action.pages,
        hasText: action.hasText,
        sha256: action.sha256,
        fileTitle: action.fileTitle ?? null,
        collection: isCollection
          ? {
              entries: built.entries.map((e, i) => ({
                key: `e${i}`,
                title: e.title,
                first: String(e.first),
                last: String(e.last),
                pageKey: e.pageKey,
                ...(inCatalog(e.title) ? { included: false, inCatalog: true as const } : { included: true }),
              })),
              asOne: false,
              makeSetlist: false,
              dropped: built.dropped,
              marked: false,
            }
          : null,
      };
      const rows = state.rows.map((r, i) => (i === index ? next : r));
      // A PDF with many songs is not one chart: only its bytes and a PDF of its title can clash.
      const pdf = rowPdf(next);
      const sameBytes = sameBytesNote(rows, index, action.held) !== null;
      const chartClash =
        !isCollection &&
        (findPdfClash(action.held, pdf) !== undefined || findPdfClash(earlierIncluded(rows, index), pdf) !== undefined);
      const sameAsEarlierBook = sameTitleAsEarlierBook(rows, index) !== undefined;
      // A row the person left out while it was still reading is out by hand, whatever the read finds. Only the chart rule
      // is a title clash that marking songs or a toggle can end (outForTitle); "Same as" an earlier file stays either way.
      if (sameBytes || chartClash || sameAsEarlierBook) {
        next = { ...next, skipped: true, outForTitle: chartClash && !sameBytes && !current.skipped };
      } else if (everySongInCatalog(next)) {
        next = { ...next, skipped: true, outForCatalog: !current.skipped };
      } else if (bookHoldOf(next, action.books ?? [])) next = { ...next, skipped: true, outForBook: !current.skipped };
      break;
    }
    case 'READ_SCORE': {
      if (current.kind !== 'score' || current.invalid !== null) return state;
      const { result } = action;
      if (!result.ok) {
        next = { ...current, read: 'done', sha256: action.sha256, invalid: result.reason, skipped: true };
        break;
      }
      const merged = mergeGuess(current, scoreGuess(result.score));
      next = { ...current, ...merged, read: 'done', sha256: action.sha256, score: result.score };
      const rows = state.rows.map((r, i) => (i === index ? next : r));
      if (sameSourceNote(rows, index, action.heldSources) !== null) next = { ...next, skipped: true };
      break;
    }
    case 'EDIT': {
      // A score is in concert, and its chart always names a key.
      if (current.kind === 'score' && (action.field === 'writtenFor' || (action.field === 'pageKey' && action.value === ''))) {
        return state;
      }
      if (action.field === 'writtenFor' && !isWrittenFor(action.value)) return state;
      if (action.field === 'pageKey' && action.value !== '' && !PAGE_KEY_CHOICES.includes(action.value)) return state;
      const draft = { ...current.draft, [action.field]: action.value } as PdfDetailsDraft;
      if (action.field === 'writtenFor') draft.pageKey = pageKeyForWrittenFor(current, draft.writtenFor);
      const marks = { ...current.marks };
      delete marks[action.field];
      const edited = current.edited.includes(action.field) ? current.edited : [...current.edited, action.field];
      next = { ...current, draft, marks, edited };
      break;
    }
    case 'SKIP':
      if (current.skipped) return state;
      next = { ...current, skipped: true, outForTitle: false, outForBook: false, outForCatalog: false };
      break;
    case 'INCLUDE':
      // A row whose every song the catalog has comes in only as one chart (AS_ONE).
      if (!current.skipped || current.invalid !== null || everySongInCatalog(current)) return state;
      next = { ...current, skipped: false, outForTitle: false, outForBook: false, outForCatalog: false };
      break;
    case 'KEEP_BOTH': {
      if (current.kind !== 'pdf' || current.invalid !== null) return state;
      next = { ...current, keepBoth: true, skipped: false, outForTitle: false, outForBook: false, outForCatalog: false };
      // Kept beside a held PDF of its very title: the file name's copy mark goes back on, as a typed title.
      const mark = copyMarkOf(current);
      if (mark !== null && olderBookOf(current, action.books ?? [])) {
        const marks = { ...current.marks };
        delete marks.title;
        next = {
          ...next,
          draft: { ...current.draft, title: `${current.draft.title.trim()} ${mark}` },
          marks,
          edited: [...current.edited, 'title'],
        };
      }
      break;
    }
    case 'ENTRY_EDIT':
    case 'ENTRY_SKIP':
    case 'ENTRY_INCLUDE': {
      const collection = current.collection;
      const entry = collection?.entries.find((e) => e.key === action.entryKey);
      // A song the catalog already has stays as the editor left it: no way back in from the list.
      if (!collection || !entry || entry.inCatalog) return state;
      let changed: CollectionEntryDraft;
      if (action.type === 'ENTRY_EDIT') {
        if (action.field !== 'title' && action.field !== 'first' && action.field !== 'last') return state;
        if (entry[action.field] === action.value) return state;
        changed = { ...entry, [action.field]: action.value };
      } else {
        const included = action.type === 'ENTRY_INCLUDE';
        if (entry.included === included) return state;
        changed = { ...entry, included };
      }
      next = {
        ...current,
        collection: { ...collection, entries: collection.entries.map((e) => (e === entry ? changed : e)) },
      };
      break;
    }
    case 'AS_ONE':
      if (!current.collection || current.collection.asOne === action.asOne) return state;
      next = { ...current, collection: { ...current.collection, asOne: action.asOne } };
      // A row out for its title is in only as its songs: one chart again it is left out again, as when unmarked.
      if (current.outForTitle) next = { ...next, skipped: action.asOne };
      // A row out because the catalog has every song is in as one chart, and out again as its songs.
      if (current.outForCatalog && action.asOne) next = { ...next, skipped: false };
      else if (!action.asOne && !next.skipped && everySongInCatalog(next)) next = { ...next, skipped: true, outForCatalog: true };
      if (action.asOne) {
        // A row held back by a held PDF stays so as one chart when its title or a copy mark holds it (ruled 2026-12-22). One
        // held only by its songs has no hold left as one chart: it is put back in, unless it is out for its title too.
        if (next.outForBook && !bookHoldOf(next, action.books ?? [])) {
          next = { ...next, skipped: next.outForTitle, outForBook: false };
        }
      } else if (!next.skipped && bookHoldOf(next, action.books ?? [])) {
        // A row in, as its songs again, is left out again if those songs are most of a held PDF's.
        next = { ...next, skipped: true, outForBook: true };
      }
      break;
    case 'MAKE_SETLIST':
      if (!current.collection || current.collection.makeSetlist === action.on) return state;
      next = { ...current, collection: { ...current.collection, makeSetlist: action.on } };
      break;
    case 'MARK_SONGS': {
      // The list's own rule (rowsOfferingMarkSongs): a bytes clash is refused here too, a title clash is not.
      if (!offersMarkSongs(current) || sameBytesNote(state.rows, index, action.held) !== null) return state;
      if (action.songs.length === 0) {
        if (current.collection === null) return state;
        // Without its songs the row is one chart again: left out as READ left it, unless the person chose since. A held
        // PDF of its title still holds a one-chart row back, so it is put out again below.
        next = {
          ...current,
          collection: null,
          skipped: (current.skipped && !current.outForBook) || current.outForTitle,
          outForBook: false,
        };
        if (!next.skipped && bookHoldOf(next, action.books ?? [])) next = { ...next, skipped: true, outForBook: true };
        break;
      }
      // A PDF with many songs is titled by the file itself, never by page 1 (R13), unless the person typed a title.
      const titled = mergeGuess(current, current.fileTitle ? { title: current.fileTitle } : {});
      next = {
        ...current,
        ...titled,
        // The marked songs replace the file's one title, so a row left out for that title alone is included. A row
        // the person left out stays out.
        skipped: current.skipped && !current.outForTitle && !current.outForBook,
        outForBook: false,
        collection: {
          entries: action.songs.map((song, i): CollectionEntryDraft => ({
            key: `e${i}`,
            title: song.title,
            first: String(song.first),
            last: String(song.last),
            pageKey: '',
            ...(song.leftOut ? { included: false, inCatalog: true } : { included: true }),
          })),
          asOne: false,
          makeSetlist: current.collection?.makeSetlist ?? false,
          dropped: 0,
          marked: true,
        },
      };
      // A held PDF of the row's title (the file's own, set above), or one these songs are most of, leaves the row out;
      // one the person left out by hand stays so.
      if (!next.skipped && bookHoldOf(next, action.books ?? [])) next = { ...next, skipped: true, outForBook: true };
      break;
    }
    case 'BOOK_REMOVED': {
      // The pressed row is in, as INCLUDE puts it, unless the catalog has every one of its songs: it adds nothing, so it
      // stays out (rowNotes offers no Remove on it). Each other row left out for a held PDF that now holds it no more is
      // in too, unless it is out for its chart title as well or is "Same as" an earlier row that is in.
      const rows = state.rows.map((r, i) => {
        if (i !== index) return r;
        if (everySongInCatalog(r)) return { ...r, skipped: true, outForTitle: false, outForBook: false, outForCatalog: true };
        return { ...r, skipped: false, outForTitle: false, outForBook: false };
      });
      rows.forEach((r, i) => {
        if (i === index || !r.skipped || !r.outForBook || bookHoldOf(r, action.books)) return;
        const freed = { ...r, skipped: r.outForTitle, outForBook: false };
        // Two rows of one title were held by that PDF: the first freed is in, the next is "Same as" it and stays out.
        rows[i] =
          !freed.skipped && sameTitleAsEarlierBook(rows.map((x, j) => (j === i ? freed : x)), i) !== undefined
            ? { ...freed, skipped: true }
            : freed;
      });
      return { rows };
    }
  }
  return { rows: state.rows.map((r, i) => (i === index ? next : r)) };
}

export type RowNote =
  | { kind: 'notPdf' }
  | { kind: 'tooBig' }
  | { kind: 'alreadyHeld' }
  | { kind: 'sameAsRow'; fileName: string }
  | { kind: 'sameFile'; fileName: string }
  | { kind: 'noTitle' }
  | { kind: 'alsoInCatalog' }
  | { kind: 'otherCopyHeld' }
  // Score rows (MusicXML import).
  | { kind: 'notMusicXml' }
  | { kind: 'noChords' }
  | { kind: 'timewise' }
  /** A score of this title is held: the duplicate-title rule of every score save (findDuplicateTitle, scoresOnly). */
  | { kind: 'scoreTitleHeld' }
  /** The same source bytes are kept already, or (fileName) picked earlier in this batch. */
  | { kind: 'sourceHeld'; fileName?: string }
  /** A PDF with many songs with no song left in it. */
  | { kind: 'noEntries' }
  /** A PDF with many songs whose every song the catalog already has (everySongInCatalog) while the row is out: said in place of noEntries. In, it is noEntries and blocks. */
  | { kind: 'allInCatalog' }
  /** A PDF with many songs with a blank title: it would name the Drive file and the setlist. */
  | { kind: 'noCollectionTitle' }
  /** A PDF with many songs of this title is held, with other bytes: this file would be a second copy beside it. `asChart`:
   *  the row is imported as one chart, so its note names both ways out (another title, or removing that PDF). */
  | { kind: 'olderBookHeld'; book: HeldBook; asChart?: true }
  /** A held PDF with many songs this file only looks like (a copy mark on its title, most of its songs): the person
   *  removes the older one or keeps both (KEEP_BOTH, after which the note is no longer made). */
  | { kind: 'looksLikeBook'; book: HeldBook };

const BLOCKING: ReadonlySet<RowNote['kind']> = new Set([
  'alreadyHeld', 'sameAsRow', 'sameFile', 'noTitle', 'notMusicXml', 'noChords', 'timewise', 'scoreTitleHeld', 'sourceHeld', 'noEntries',
  'noCollectionTitle', 'olderBookHeld', 'looksLikeBook',
]);

export function isBlockingNote(note: RowNote): boolean {
  return BLOCKING.has(note.kind);
}

/** A score row's notes after its source check: no title, a held score of the title, an earlier score row of the title;
 *  else also in the catalog; another held chart of the song when no score of the title is held. */
function scoreRowNotes(
  rows: readonly ReviewRow[],
  index: number,
  held: readonly TitleClashCandidate[],
  catalog: CatalogTitleIndex,
  heldSongKeys: ReadonlySet<string>,
): RowNote[] {
  const title = rows[index].draft.title.trim();
  if (title === '') return [{ kind: 'noTitle' }];
  const notes: RowNote[] = [];
  const heldScore = findDuplicateTitle(held, title, undefined, { scoresOnly: true });
  if (heldScore) notes.push({ kind: 'scoreTitleHeld' });
  const earlier = earlierIncludedRows(rows, index, 'score').find((r) => chartTitleKey(r.draft.title) === chartTitleKey(title));
  if (earlier) notes.push({ kind: 'sameAsRow', fileName: earlier.fileName });
  if (catalog.has(looseTitleKey(title))) notes.push({ kind: 'alsoInCatalog' });
  if (!heldScore && heldSongKeys.has(songGroupKey(title))) notes.push({ kind: 'otherCopyHeld' });
  return notes;
}

/** Each row's notes, in order: why it is invalid (alone); the same bytes (alone); a held clash; a clash with an earlier
 *  included row; no title; also in the catalog; another held chart of the song (any format). A skipped row keeps its notes.
 *  A score row's same bytes are checked against `heldSources` and earlier score rows (scoreRowNotes for the rest).
 *  A PDF row: a held PDF with many songs of its title or one it looks like (`books`) first. A PDF with many songs:
 *  then the same title as an earlier included file, no title, then no song. */
export function rowNotes(
  state: ReviewState,
  held: readonly TitleClashCandidate[],
  catalog: CatalogTitleIndex,
  heldSources: readonly { sha256: string }[] = [],
  books: readonly HeldBook[] = [],
): ReadonlyMap<string, readonly RowNote[]> {
  const out = new Map<string, readonly RowNote[]>();
  // Once per call: a Drive-filled account holds hundreds of charts, and this runs on every edit in the list.
  const heldSongKeys = new Set(held.map((c) => songGroupKey(c.title)));
  state.rows.forEach((row, index) => {
    if (row.invalid !== null) {
      out.set(row.id, [{ kind: row.invalid }]);
      return;
    }
    if (row.kind === 'score') {
      const source = sameSourceNote(state.rows, index, heldSources);
      out.set(row.id, source ? [source] : scoreRowNotes(state.rows, index, held, catalog, heldSongKeys));
      return;
    }
    const bytes = sameBytesNote(state.rows, index, held);
    if (bytes) {
      out.set(row.id, [bytes]);
      return;
    }
    if (isCollectionRow(row)) {
      const collectionNotes: RowNote[] = [];
      // A row out because the catalog has every song adds nothing, so a held PDF of its title is no hold on it: no Remove or Keep both.
      const outForCatalog = row.skipped && everySongInCatalog(row);
      const hold = outForCatalog ? undefined : bookHoldOf(row, books);
      if (hold) collectionNotes.push(hold);
      const sameTitle = sameTitleAsEarlierBook(state.rows, index);
      if (sameTitle) collectionNotes.push({ kind: 'sameAsRow', fileName: sameTitle.fileName });
      if (row.draft.title.trim() === '') collectionNotes.push({ kind: 'noCollectionTitle' });
      // The calm line only while the row is out; a row in with no song left (Keep both pressed) is blocked by noEntries.
      if (outForCatalog) collectionNotes.push({ kind: 'allInCatalog' });
      else if (!row.collection!.entries.some((e) => e.included)) collectionNotes.push({ kind: 'noEntries' });
      out.set(row.id, collectionNotes);
      return;
    }
    const notes: RowNote[] = [];
    const hold = bookHoldOf(row, books);
    if (hold) notes.push(hold);
    const pdf = rowPdf(row);
    const heldClash = findPdfClash(held, pdf);
    if (heldClash) notes.push({ kind: 'alreadyHeld' });
    const rowClash = findPdfClash(earlierIncluded(state.rows, index), pdf);
    if (rowClash) {
      const earlier = state.rows.find((r) => r.id === rowClash.chart.id);
      notes.push({ kind: 'sameAsRow', fileName: earlier?.fileName ?? '' });
    } else {
      const sameTitle = sameTitleAsEarlierBook(state.rows, index);
      if (sameTitle) notes.push({ kind: 'sameAsRow', fileName: sameTitle.fileName });
    }
    const title = row.draft.title.trim();
    if (title === '') notes.push({ kind: 'noTitle' });
    else if (catalog.has(looseTitleKey(title))) notes.push({ kind: 'alsoInCatalog' });
    if (
      title !== '' &&
      !heldClash &&
      heldSongKeys.has(songGroupKey(title))
    ) {
      notes.push({ kind: 'otherCopyHeld' });
    }
    out.set(row.id, notes);
  });
  return out;
}

export function reviewSummary(
  state: ReviewState,
  notes: ReadonlyMap<string, readonly RowNote[]>,
): { included: number; pages: number; reading: number; blocked: number; canImport: boolean } {
  const includedRows = state.rows.filter((r) => !r.skipped);
  const included = includedRows.length;
  const pages = includedRows.reduce((sum, r) => sum + (r.pages ?? 0), 0);
  // A file still reading holds up the import only while it is included: leaving out a stuck file frees Import.
  const reading = includedRows.filter((r) => r.read === 'pending').length;
  const blocked = includedRows.filter(
    (r) => (notes.get(r.id) ?? []).some(isBlockingNote) || entryNotes(r).size > 0,
  ).length;
  return { included, pages, reading, blocked, canImport: reading === 0 && included >= 1 && blocked === 0 };
}

export interface ImportItem {
  rowId: string;
  fileName: string;
  title: string;
  pageKey: string;
  pages: number | null;
  details: { composer?: string; key?: string; writtenFor: WrittenFor };
  /** A score row: the BarStock text to save, the row's title, composer and key in its header. Absent for a PDF. */
  score?: { barstock: string };
  /** A PDF with many songs imported as its songs: `title` is the file's, `details` carries only its written for. */
  collection?: {
    writtenFor: WrittenFor;
    makeSetlist: boolean;
    entries: { title: string; first: number; last: number; key?: string }[];
  };
}

/** Included rows with no blocking note, in file order, as the queue takes them. */
export function importItemsOf(state: ReviewState, notes: ReadonlyMap<string, readonly RowNote[]>): ImportItem[] {
  return state.rows
    .filter(
      (r) =>
        !r.skipped &&
        !(notes.get(r.id) ?? []).some(isBlockingNote) &&
        entryNotes(r).size === 0 &&
        (r.kind === 'pdf' || r.score !== null),
    )
    .map((r) => {
      if (r.collection && !r.collection.asOne) {
        const { collection } = r;
        const writtenFor = r.draft.writtenFor;
        return {
          rowId: r.id,
          fileName: r.fileName,
          title: r.draft.title.trim(),
          pageKey: '',
          pages: r.pages,
          details: { writtenFor },
          collection: {
            writtenFor,
            makeSetlist: collection.makeSetlist,
            entries: collection.entries
              .filter((e) => e.included)
              .map((e) => {
                const key = concertKeyOfPageKey(e.pageKey, writtenFor);
                return {
                  title: e.title.trim(),
                  first: Number(e.first.trim()),
                  last: Number(e.last.trim()),
                  ...(key ? { key } : {}),
                };
              }),
          },
        } satisfies ImportItem;
      }
      const { title, ...details } = detailsFromDraft(r.draft);
      const item: ImportItem = { rowId: r.id, fileName: r.fileName, title, pageKey: r.draft.pageKey, pages: r.pages, details };
      if (r.score) item.score = { barstock: scoreBarstockForSave(r.score, r.draft) };
      return item;
    });
}

/** Where a guess came from (copy.import.sources). A credit with no words before the name reads as the top of page 1. */
export function importSourceLine(mark: GuessMark): string {
  if (mark.source === 'scoreFile') return scoreCopy.source;
  if (mark.source === 'pageCredit') {
    return mark.label ? copy.import.sources.pageCredit.replace('{label}', mark.label) : copy.import.sources.pageTop;
  }
  return copy.import.sources[mark.source];
}

/** A note as the list shows it (copy.import.notes), placeholders filled. */
export function noteLine(note: RowNote): string {
  switch (note.kind) {
    case 'sameAsRow':
      return copy.import.notes.sameAsRow.replace('{file}', note.fileName);
    case 'sameFile':
      return copy.import.notes.sameFile.replace('{file}', note.fileName);
    case 'sourceHeld':
      return note.fileName === undefined
        ? scoreCopy.notes.sourceHeld
        : scoreCopy.notes.sourceHeldInBatch.replace('{file}', note.fileName);
    case 'noEntries':
      return manySongsCopy.notes.noEntries;
    case 'allInCatalog':
      return manySongsCopy.bookmarks.allInCatalog;
    case 'noCollectionTitle':
      return manySongsCopy.notes.noFileTitle;
    case 'olderBookHeld':
      return note.asChart ? titleHeldLine(note.book) : olderBookLine(note.book);
    case 'looksLikeBook':
      return looksLikeLine(note.book);
    case 'notMusicXml':
    case 'noChords':
    case 'timewise':
    case 'scoreTitleHeld':
      return scoreCopy.notes[note.kind];
    default:
      return copy.import.notes[note.kind];
  }
}

/** A song's note as the list shows it (manySongsPdf.json), `pages` filled in. */
export function entryNoteLine(note: EntryNote, pages: number | null): string {
  return manySongsCopy.notes[note.kind].replace('{pages}', String(pages ?? ''));
}

/** The count line over a row's songs: "4 songs found in this PDF" for its bookmarks, "2 songs marked in this PDF" for
 *  the ones the person marked. */
export function songsCountLine(collection: CollectionDraft): string {
  if (!collection.marked) return manySongsCopy.songsFound.replace('{count}', String(collection.entries.length));
  const { one, many } = manySongsCopy.songsMarked;
  return collection.entries.length === 1 ? one : many.replace('{count}', String(collection.entries.length));
}

/** The line under a PDF with many songs for its bookmarks that point at no page: singular for one. */
export function droppedLine(count: number): string {
  return count === 1 ? manySongsCopy.dropped.one : manySongsCopy.dropped.many.replace('{count}', String(count));
}

/** '1 page', '3 pages'; '' for null. */
export function pagesLabel(pages: number | null): string {
  if (pages === null) return '';
  return pages === 1 ? copy.import.count.pageOne : copy.import.count.pages.replace('{count}', String(pages));
}

/** The import list's heading: files when a score is among them ("Import 1 file"), else PDFs. */
export function importListHeading(count: number, hasScores: boolean): string {
  if (!hasScores) return count === 1 ? copy.import.headingOne : copy.import.headingMany.replace('{count}', String(count));
  return count === 1 ? scoreCopy.headingMixedOne : scoreCopy.headingMixed.replace('{count}', String(count));
}

/** '1 file', '8 files'. */
export function filesLabel(count: number): string {
  return count === 1 ? copy.import.count.fileOne : copy.import.count.files.replace('{count}', String(count));
}

/** The list's footer: "2 files, 5 pages. They are saved to your Google Drive."; one file reads "It is saved".
 *  `included` is the count of files that are in the batch (reviewSummary(...).included), left-out rows not counted. */
export function importSummaryLine(included: number, pages: number): string {
  const one = included === 1;
  const template = pages === 0
    ? (one ? copy.import.summaryOneNoPages : copy.import.summaryNoPages)
    : (one ? copy.import.summaryOne : copy.import.summary);
  return template.replace('{files}', filesLabel(included)).replace('{pages}', pagesLabel(pages));
}

/** Which column headers the list shows, from the rows on it now. A PDF's key is "on the page" (it may be written in a
 *  transposing part); a score's key is plain. Any score row makes the key header plain; a list of only scores has no
 *  "written for" column; PDFs and scores together keep it (a score row shows Concert in it). */
export function importColumns(rows: readonly { kind: ReviewRow['kind'] }[]): {
  key: 'page' | 'plain';
  writtenFor: boolean;
} {
  const scores = rows.filter((r) => r.kind === 'score').length;
  return { key: scores > 0 ? 'plain' : 'page', writtenFor: scores < rows.length || rows.length === 0 };
}

const MIB = 1024 * 1024;

/** Under 1 MiB, whole KB (at least 1); under 10 MiB, MB to one decimal; else whole MB. */
export function fileSizeLabel(bytes: number): string {
  const { sizeKb, sizeMb } = copy.import.count;
  if (bytes < MIB) return sizeKb.replace('{n}', String(Math.max(1, Math.round(bytes / 1024))));
  if (bytes < 10 * MIB) return sizeMb.replace('{n}', (bytes / MIB).toFixed(1));
  return sizeMb.replace('{n}', String(Math.round(bytes / MIB)));
}

/** A PAGE_KEY_CHOICES entry as the selects show it ("G Major", "E♭ Minor"); '' for ''. */
export function pageKeyLabel(pageKey: string): string {
  if (pageKey === '') return '';
  const minor = pageKey.length > 1 && pageKey.endsWith('m');
  const root = minor ? pageKey.slice(0, -1) : pageKey;
  return `${formatKey(root)} ${minor ? copy.fields.minor : copy.fields.major}`;
}
