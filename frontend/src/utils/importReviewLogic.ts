// The import list's logic (chart import Phase 2, Task 6): the guesses for one file combined into one, the catalog
// match, the review's reducer, the notes that say why a row is left out or blocks the import, and the labels.
// Order of trust: docs/superpowers/plans/2026-11-30-chart-import-phase-2.md, "What a real collection changed", part A.
import copy from '@/content/pdfDetails.json';
import scoreCopy from '@/content/musicXmlImport.json';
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
import { PDF_UPLOAD_MAX_BYTES } from '@/storage/driveTypes';
import { formatKey, isWrittenFor, type SongSummary, type WrittenFor } from '@/types/catalog';
import { isDriveSongId } from '@/types/chartRef';
import {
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

/** The guesses of one file, field by field in part A's order of trust. The title is always set. */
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
  // when the name also names a B♭ or E♭ part, Decision 4); else the chords. A key derived from a concert key carries
  // it, so it follows the written for the row ends up with (mergeGuess, pageKeyForWrittenFor).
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
    }
    held.push(candidate);
  }
  return held;
}

/** Why a row is left out for good: a PDF that is not one or is too large, or a MusicXML file that is not imported. */
export type InvalidReason = 'notPdf' | 'tooBig' | 'notMusicXml' | 'noChords' | 'timewise';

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
  invalid: InvalidReason | null;
  /** A score row once read: what importMusicXml made of the file. Null for a PDF, or before the read. */
  score: ImportedScore | null;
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
  | { type: 'INCLUDE'; id: string };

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
    invalid,
    score: null,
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
      invalid,
      score: null,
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
  return earlierIncludedRows(rows, index, 'pdf').map(asCandidate);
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
      const merged = mergeGuess(current, action.guess);
      next = {
        ...current,
        ...merged,
        read: 'done',
        pages: action.pages,
        hasText: action.hasText,
        sha256: action.sha256,
      };
      const rows = state.rows.map((r, i) => (i === index ? next : r));
      const pdf = rowPdf(next);
      const clashes =
        sameBytesNote(rows, index, action.held) !== null ||
        findPdfClash(action.held, pdf) !== undefined ||
        findPdfClash(earlierIncluded(rows, index), pdf) !== undefined;
      if (clashes) next = { ...next, skipped: true };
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
      next = { ...current, skipped: true };
      break;
    case 'INCLUDE':
      if (!current.skipped || current.invalid !== null) return state;
      next = { ...current, skipped: false };
      break;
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
  | { kind: 'sourceHeld'; fileName?: string };

const BLOCKING: ReadonlySet<RowNote['kind']> = new Set([
  'alreadyHeld', 'sameAsRow', 'sameFile', 'noTitle', 'notMusicXml', 'noChords', 'timewise', 'scoreTitleHeld', 'sourceHeld',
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
 *  A score row's same bytes are checked against `heldSources` and earlier score rows (scoreRowNotes for the rest). */
export function rowNotes(
  state: ReviewState,
  held: readonly TitleClashCandidate[],
  catalog: CatalogTitleIndex,
  heldSources: readonly { sha256: string }[] = [],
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
    const notes: RowNote[] = [];
    const pdf = rowPdf(row);
    const heldClash = findPdfClash(held, pdf);
    if (heldClash) notes.push({ kind: 'alreadyHeld' });
    const rowClash = findPdfClash(earlierIncluded(state.rows, index), pdf);
    if (rowClash) {
      const earlier = state.rows.find((r) => r.id === rowClash.chart.id);
      notes.push({ kind: 'sameAsRow', fileName: earlier?.fileName ?? '' });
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
  const blocked = includedRows.filter((r) => (notes.get(r.id) ?? []).some(isBlockingNote)).length;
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
}

/** Included rows with no blocking note, in file order, as the queue takes them. */
export function importItemsOf(state: ReviewState, notes: ReadonlyMap<string, readonly RowNote[]>): ImportItem[] {
  return state.rows
    .filter((r) => !r.skipped && !(notes.get(r.id) ?? []).some(isBlockingNote) && (r.kind === 'pdf' || r.score !== null))
    .map((r) => {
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
    case 'notMusicXml':
    case 'noChords':
    case 'timewise':
    case 'scoreTitleHeld':
      return scoreCopy.notes[note.kind];
    default:
      return copy.import.notes[note.kind];
  }
}

/** '1 page', '3 pages'; '' for null. */
export function pagesLabel(pages: number | null): string {
  if (pages === null) return '';
  return pages === 1 ? copy.import.count.pageOne : copy.import.count.pages.replace('{count}', String(pages));
}

/** The import list's heading: files when a score is among them ("Import 1 file"), else PDFs. */
export function importListHeading(count: number, hasScores: boolean): string {
  if (!hasScores) return copy.import.headingMany.replace('{count}', String(count));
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
