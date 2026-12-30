import type {
  ChartIdentity, ChartNow, CollectionEntry, PdfDetails, StoredChart, StoredCollection, StoredDraft, StoredCatalogStatus, StoredFormat, StoredSource,
} from './driveTypes';
import { entryIds, sameSongOnPages } from './collectionLogic';
import { parseHeaderFields } from '@/lib/chartParser';
import { extractRefrainKey } from '@/utils/lilypondRender';
import { isCanonicalChartId, mintChartId } from '@/utils/bundleManifest';
import { pageKeyChoice } from '@/utils/pdfDetailsLogic';
import type { WrittenFor } from '@/types/catalog';

/**
 * A caller that already holds the chart listing (a bundle import lists once
 * and keeps it current) passes it here, so a save checks titles against it
 * and makes no listing request of its own. Absent: the store lists itself.
 */
export interface ImportWriteOptions {
  listed?: readonly StoredChart[];
}

/**
 * A read of a chart's bytes that the caller can give up on (#1035). The Drive
 * store hands the signal to its fetch; the in-memory store has nothing to
 * abort and only refuses a signal that is already aborted.
 */
export interface ChartReadOptions {
  signal?: AbortSignal;
}

/** What a new PDF upload may carry beside its title and bytes. */
export interface PdfUploadInput extends PdfDetails {
  sha256?: string;                       // of the file's bytes (services/pdfFacts)
  pages?: number;
  publisherSlug?: string;                // a chart id is minted when present and valid
  takenChartIds?: ReadonlySet<string>;   // ids the shelf shows; the store adds its own listing's
}

/** Whether a new upload will be given a chart id: a publisher slug that makes a valid one. */
export function mintsUploadChartId(input: Pick<PdfUploadInput, 'publisherSlug'> | undefined): boolean {
  const slug = input?.publisherSlug;
  return !!slug && isCanonicalChartId(`${slug}/x`);
}

/** The chart id a new upload gets: minted when the slug is valid, else none. It is never one the shelf's ids,
 *  a listed chart or a song of a listed PDF with many songs holds. */
export function mintUploadChartId(
  title: string, input: PdfUploadInput | undefined, listed: readonly StoredChart[], collections: readonly StoredCollection[] = [],
): string | undefined {
  if (!input || !mintsUploadChartId(input)) return undefined;
  const taken = new Set<string>(input.takenChartIds);
  for (const c of listed) if (c.chartId) taken.add(c.chartId);
  for (const col of collections) for (const e of col.entries) if (e.chartId) taken.add(e.chartId);
  return mintChartId(input.publisherSlug!, title, taken);
}

/** The picked file a score was imported from (MusicXML import), kept as it came. */
export interface ScoreSourceInput {
  fileName: string;   // as picked; the kept file takes it unchanged
  bytes: Uint8Array;  // as picked (an .mxl stays a zip)
  sha256: string;     // hex, of `bytes` (utils/bundleHash sha256Hex)
}

/** A score imported from a file: the BarStock text, its source, and what a chart id is minted from. */
export interface ScoreWithSourceInput {
  title: string;
  barstock: string;
  source: ScoreSourceInput;
  publisherSlug?: string;                // a chart id is minted when present and valid, as for an upload
  takenChartIds?: ReadonlySet<string>;   // ids the shelf shows; the store adds its own listing's
}

/** `sourceKept` false: the score was saved and the source was not (the score stays; nothing is rolled back). */
export interface ScoreWithSourceSaved {
  chart: StoredChart;
  sourceKept: boolean;
}

/** The sources whose score is still listed: a source left behind by a gone score is never "held". */
export function liveSources(sources: readonly StoredSource[], charts: readonly StoredChart[]): StoredSource[] {
  const ids = new Set(charts.map((c) => c.id));
  return sources.filter((s) => ids.has(s.sourceOf));
}

/** A PDF with many songs to save: the PDF's bytes and the songs it holds as page ranges. */
export interface CollectionSaveInput {
  title: string;
  file: Blob;
  sha256?: string;                       // of the PDF's bytes; a second save of the same hash is refused
  pages?: number;
  writtenFor: WrittenFor;                // every entry takes it
  entries: readonly { title: string; first: number; last: number; key?: string }[]; // key: concert, API form
  publisherSlug?: string;                // chart ids are minted when present and valid
  takenChartIds?: ReadonlySet<string>;   // ids the shelf shows; the store adds its own listing's
}

/** A second save of a PDF with many songs whose bytes (sha256) are already held as one. */
export class DuplicateCollectionError extends Error {
  readonly title: string;
  constructor(title: string) {
    super(`You already have this PDF: ${title}`);
    this.name = 'DuplicateCollectionError'; this.title = title;
  }
}

/**
 * The entries of a new collection, ids `e1`, `e2`, ... in order. A chart id is
 * minted per entry when the slug is valid, past `takenChartIds`, the listed
 * charts' ids, every listed collection's entry ids and the entries before it.
 */
export function newCollectionEntries(
  input: CollectionSaveInput, charts: readonly StoredChart[], collections: readonly StoredCollection[],
): Pick<StoredCollection, 'entries' | 'nextEntry'> {
  const mint = chartIdMinter(input, charts, collections);
  const { ids, nextEntry } = entryIds(1, input.entries.length);
  const entries = input.entries.map((e, i): CollectionEntry => {
    const chartId = mint(e.title);
    return {
      id: ids[i], title: e.title.trim(), first: e.first, last: e.last, // trimmed, as parseContents reads it back
      ...(chartId ? { chartId } : {}),
      ...(e.key ? { key: e.key } : {}),
      writtenFor: input.writtenFor,
    };
  });
  return { entries, nextEntry };
}

/** The held collection with these bytes, if any (none without a hash). */
export function findCollectionBySha(collections: readonly StoredCollection[], sha256: string | undefined): StoredCollection | undefined {
  return sha256 ? collections.find((c) => c.sha256 === sha256) : undefined;
}

/** A PDF whose bytes (sha256) are already held, as a chart or as a PDF with many songs. Raised by both PDF saves. */
export class DuplicateBytesError extends Error {
  /** The held PDF's title. */
  readonly title: string;
  constructor(title: string) {
    super(`You already have this PDF: ${title}`);
    this.name = 'DuplicateBytesError'; this.title = title;
  }
}

/** The held PDF with these bytes, a chart or a PDF with many songs, if any (none without a hash). A chart counts
 *  only when it is an uploaded PDF. */
export function findPdfBySha(
  charts: readonly Pick<StoredChart, 'title' | 'format' | 'sha256'>[], collections: readonly Pick<StoredCollection, 'title' | 'sha256'>[],
  sha256: string | undefined,
): { title: string } | undefined {
  if (!sha256) return undefined;
  return charts.find((c) => c.format === 'pdf-upload' && c.sha256 === sha256) ?? collections.find((c) => c.sha256 === sha256);
}

/** A title that would make one song of a PDF with many songs the same song as another on its pages (sameSongOnPages). */
export class DuplicateEntryError extends Error {
  /** The other song's title. */
  readonly title: string;
  constructor(title: string) {
    super(`Another song on these pages is called ${title}`);
    this.name = 'DuplicateEntryError'; this.title = title;
  }
}

/**
 * The entries with one entry's details replaced: title, and the three details,
 * absent ones cleared (the composer trimmed). Its id, pages and chart id stay.
 * Throws 'not found' for an unknown entry, and `DuplicateEntryError` for a
 * title another entry on the same pages already reads as (sameSongOnPages).
 */
export function withEntryDetails(
  entries: readonly CollectionEntry[], entryId: string, details: PdfDetails & { title: string },
): CollectionEntry[] {
  const own = entries.find((e) => e.id === entryId);
  if (!own) throw new Error('not found');
  const same = sameSongOnPages(entries, { id: entryId, title: details.title, first: own.first, last: own.last });
  if (same) throw new DuplicateEntryError(same.title);
  const composer = details.composer?.trim();
  return entries.map((e) => (e.id !== entryId ? e : {
    id: e.id, title: details.title.trim(), first: e.first, last: e.last,
    ...(e.chartId ? { chartId: e.chartId } : {}),
    ...(composer ? { composer } : {}),
    ...(details.key ? { key: details.key } : {}),
    ...(details.writtenFor ? { writtenFor: details.writtenFor } : {}),
  }));
}

/** The entries without one. Throws 'not found' for an unknown entry. */
export function withoutEntry(entries: readonly CollectionEntry[], entryId: string): CollectionEntry[] {
  if (!entries.some((e) => e.id === entryId)) throw new Error('not found');
  return entries.filter((e) => e.id !== entryId);
}

/** One song as the contents editor saves it. `entryId`: the entry it already is; absent: a new song. */
export interface ContentsEditSong { entryId?: string; title: string; first: number; last: number }

/** What a contents edit mints a new song's chart id from: a valid slug, past `takenChartIds` and the listings'. */
export interface ContentsEditOptions { publisherSlug?: string; takenChartIds?: ReadonlySet<string> }

/**
 * The chart id of a new song, as `newCollectionEntries` mints one per entry: a
 * chart id when the slug is valid, else none. Never one in `takenChartIds`, a
 * listed chart's, a listed collection's entry's, or one this minter gave before.
 */
export function chartIdMinter(
  opts: ContentsEditOptions | undefined, charts: readonly StoredChart[], collections: readonly StoredCollection[],
): (title: string) => string | undefined {
  const slug = opts?.publisherSlug;
  const minting = !!slug && isCanonicalChartId(`${slug}/x`);
  const taken = new Set<string>(opts?.takenChartIds);
  for (const c of charts) if (c.chartId) taken.add(c.chartId);
  for (const col of collections) for (const e of col.entries) if (e.chartId) taken.add(e.chartId);
  return (title) => {
    if (!minting) return undefined;
    const chartId = mintChartId(slug!, title, taken);
    if (chartId) taken.add(chartId);
    return chartId;
  };
}

/** A page count worth keeping: a positive integer. */
export function validPageCount(pages: number | undefined): number | undefined {
  return Number.isInteger(pages) && pages! > 0 ? pages : undefined;
}

/**
 * The entries after an edit, ordered by first page then by the order given. A
 * song with an `entryId` is that entry (its id, chart id, composer, key and
 * written for stay) with the song's trimmed title and pages; a song without
 * one is new: the next id from `entryIds`, `mint(title)` as its chart id, and
 * `fresh.writtenFor`. An entry no song names is gone, and its id is not handed
 * out again (`nextEntry` only grows). Throws 'no songs' for an empty list,
 * 'not found' for an unknown entry or one named twice, and `DuplicateEntryError`
 * for two songs that read as one on the same pages (sameSongOnPages).
 */
export function withEditedEntries(
  c: Pick<StoredCollection, 'entries' | 'nextEntry'>, songs: readonly ContentsEditSong[],
  mint: (title: string) => string | undefined, fresh?: { writtenFor?: WrittenFor },
): Pick<StoredCollection, 'entries' | 'nextEntry'> {
  if (songs.length === 0) throw new Error('no songs');
  const named = new Set<string>();
  for (const s of songs) {
    if (s.entryId === undefined) continue;
    if (!c.entries.some((e) => e.id === s.entryId) || named.has(s.entryId)) throw new Error('not found');
    named.add(s.entryId);
  }
  const { ids, nextEntry } = entryIds(c.nextEntry, songs.filter((s) => s.entryId === undefined).length);
  let nextNew = 0;
  const built = songs.map((s, order) => {
    const title = s.title.trim();
    const own = s.entryId === undefined ? undefined : c.entries.find((e) => e.id === s.entryId);
    const entry: CollectionEntry = own
      ? { ...own, title, first: s.first, last: s.last }
      : (() => {
        const chartId = mint(title);
        return {
          id: ids[nextNew++], title, first: s.first, last: s.last,
          ...(chartId ? { chartId } : {}),
          ...(fresh?.writtenFor ? { writtenFor: fresh.writtenFor } : {}),
        };
      })();
    return { entry, order };
  });
  built.sort((a, b) => a.entry.first - b.entry.first || a.order - b.order);
  const entries = built.map((b) => b.entry);
  for (const e of entries) {
    const same = sameSongOnPages(entries, e);
    if (same) throw new DuplicateEntryError(same.title);
  }
  return { entries, nextEntry };
}

export interface ChartStore {
  listCharts(): Promise<StoredChart[]>;
  /** Every PDF with many songs, with its entries. Never in `listCharts`. */
  listCollections(): Promise<StoredCollection[]>;
  /**
   * Save a PDF with many songs and its contents file. A hash already held as a
   * collection is refused with `DuplicateCollectionError`, writing nothing. If
   * the contents file cannot be saved the PDF is removed and the save fails.
   */
  saveCollection(input: CollectionSaveInput): Promise<StoredCollection>;
  /** Replace one entry's title and details (absent ones cleared); its pages and chart id stay. */
  updateCollectionEntry(collectionId: string, entryId: string, details: PdfDetails & { title: string }): Promise<StoredCollection>;
  /**
   * Rewrite every song of a PDF with many songs in one write (the contents
   * editor's save). A song with an `entryId` keeps that entry's id, chart id and
   * details; one without is new (`e<nextEntry>`, a chart id minted when
   * `opts.publisherSlug` is valid, the first entry's written for). An entry no
   * song names is removed. Rejects 'not found' (collection or entry), 'no songs',
   * or `DuplicateEntryError`, writing nothing.
   */
  replaceCollectionEntries(collectionId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions): Promise<StoredCollection>;
  /**
   * Turn an uploaded one-chart PDF into a PDF with many songs, in place: the same
   * Drive file, now a collection. The contents file is written first and the PDF's
   * tag flipped second; a failure at either leaves the chart as it was. The PDF's
   * bytes and file name are never written. Rejects 'not found', 'not a PDF', or
   * as `replaceCollectionEntries` does (a song may not carry an `entryId`).
   */
  splitPdfIntoCollection(chartId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions & { pages?: number }): Promise<StoredCollection>;
  /** Remove one entry. Null: that was the last entry, and the PDF and its contents file are gone. */
  removeCollectionEntry(collectionId: string, entryId: string): Promise<StoredCollection | null>;
  /** Remove the PDF, then its contents file. */
  deleteCollection(collectionId: string): Promise<void>;
  saveBarstockChart(title: string, content: string, existingId?: string): Promise<StoredChart>;
  /**
   * Save an imported score as a new BarStock chart, under `saveBarstockChart`'s
   * duplicate-title rule and with a chart id as an upload gets, then keep its
   * source beside it. A refused title writes nothing. A source that fails to
   * save leaves the score saved and answers `sourceKept: false`.
   */
  saveScoreWithSource(input: ScoreWithSourceInput, opts?: ImportWriteOptions): Promise<ScoreWithSourceSaved>;
  /** Every kept source whose score is still listed, metadata only (no file bodies are read). */
  listSources(): Promise<StoredSource[]>;
  uploadPdf(title: string, file: Blob, input?: PdfUploadInput, opts?: ImportWriteOptions): Promise<StoredChart>;
  /**
   * Rename and relabel an uploaded PDF, metadata only: the title (file name and
   * mfTitle) and the three detail tags, absent ones cleared. Never the bytes,
   * mfSha256, mfChartId or mfPages. The relaxed PDF rule of `findPdfClash`.
   */
  updatePdfDetails(id: string, details: PdfDetails & { title: string }): Promise<StoredChart>;
  getPdfBlob(id: string, opts?: ChartReadOptions): Promise<Blob>;
  /**
   * Save a chart's bytes as they arrived in a bundle, with the canonical
   * identity written into its metadata (bundle redesign, 2026-10-03). Same
   * duplicate-title rule as every other save. `id` is one `reserveIds` issued:
   * the new chart takes it.
   */
  saveImportedChart(
    input: { title: string; format: StoredFormat; bytes: Uint8Array; identity: ChartIdentity; id?: string },
    opts?: ImportWriteOptions,
  ): Promise<StoredChart>;
  /**
   * Overwrite an imported chart's bytes and identity in place: the `revise`
   * step of a bundle import. The file id and format stay; the title stays
   * unless one is given (same duplicate-title rule as every save).
   */
  updateImportedChart(id: string, input: { bytes: Uint8Array; identity: ChartIdentity; title?: string }, opts?: ImportWriteOptions): Promise<StoredChart>;
  /**
   * One chart as its file is now, read by id: never from a listing, which may
   * be old. For a caller about to overwrite the file on the word of a listing.
   * Null: the file is gone, or is no longer a chart. A file in the trash
   * answers with `trashed` true. Any other failed read rejects.
   */
  readChartNow(id: string): Promise<ChartNow | null>;
  /** `count` fresh chart ids, issued ahead of the saves that will use them (count <= 0: none). */
  reserveIds(count: number): Promise<string[]>;
  /**
   * Merge a canonical identity into a chart's metadata without touching its
   * bytes or title: export writes the id it minted (and the hash of the bytes
   * that travelled) back, so a later rename keeps the chart's identity. The
   * viewer also records a LilyPond chart's `defaultKey` here when an import
   * from before #682 lacks one.
   */
  setChartIdentity(id: string, identity: ChartIdentity & { defaultKey?: string }): Promise<void>;
  /** A text-format chart's source (BarStock or LilyPond). */
  getChartText(id: string, opts?: ChartReadOptions): Promise<string>;
  /** Deletes the chart, then its source if it has one; a source that fails to go does not fail the delete. */
  deleteChart(id: string): Promise<void>;
  listDrafts(): Promise<StoredDraft[]>;
  createDraft(content: string): Promise<StoredDraft>;
  updateDraftContent(id: string, content: string): Promise<void>;
  setDraftCatalogStatus(id: string, status: StoredCatalogStatus, savedChartFileId?: string): Promise<void>;
  deleteDraft(id: string): Promise<void>;
}

export class DuplicateTitleError extends Error {
  readonly title: string;
  /** True when the clash is another uploaded PDF with the same key and written for. */
  readonly sameLabels: boolean;
  constructor(title: string, sameLabels = false) {
    super(`You already have a chart called ${title}`);
    this.name = 'DuplicateTitleError'; this.title = title; this.sameLabels = sameLabels;
  }
}

/** The form of a title the duplicate-title rule compares: trimmed, case-insensitive. */
export function chartTitleKey(title: string): string {
  return title.trim().toLowerCase();
}

/**
 * Same-title check, case-insensitive, trimmed; ignores `exceptId`. `scoresOnly`:
 * uploaded PDFs are not counted (a score save beside a PDF of its title).
 */
export function findDuplicateTitle<C extends Pick<StoredChart, 'id' | 'title' | 'format'>>(
  charts: readonly C[], title: string, exceptId?: string, opts?: { scoresOnly?: boolean },
): C | undefined {
  const t = chartTitleKey(title);
  return charts.find((c) => c.id !== exceptId && chartTitleKey(c.title) === t && !(opts?.scoresOnly && c.format === 'pdf-upload'));
}

/** What `findPdfClash` reads of a held chart. A StoredChart fits. */
export interface TitleClashCandidate {
  id: string;
  title: string;
  format: StoredFormat;
  defaultKey?: string;
  writtenFor?: WrittenFor;
  /** Hex SHA-256 of a held PDF's bytes, when the shelf has it; `findPdfClash` ignores it. */
  sha256?: string;
  /** One song of a PDF with many songs: `findPdfClash` skips it (its labels are never compared with another PDF's). */
  inCollection?: boolean;
}

/**
 * The rule for an uploaded PDF (Decision 11): another uploaded PDF clashes only
 * when its title (chartTitleKey), key (pageKeyChoice; absent equals absent) and
 * written for (absent is 'C') all match. A score never clashes with a PDF, so
 * `sameLabels` is always true. `exceptId` is skipped. Both stores use this one
 * function.
 */
export function findPdfClash(
  charts: readonly TitleClashCandidate[],
  pdf: { title: string; key?: string; writtenFor?: WrittenFor },
  exceptId?: string,
): { chart: TitleClashCandidate; sameLabels: true } | undefined {
  const t = chartTitleKey(pdf.title);
  const key = pdf.key ? pageKeyChoice(pdf.key) : '';
  const writtenFor = pdf.writtenFor ?? 'C';
  for (const c of charts) {
    if (c.id === exceptId || c.inCollection || c.format !== 'pdf-upload' || chartTitleKey(c.title) !== t) continue;
    if ((c.defaultKey ? pageKeyChoice(c.defaultKey) : '') === key && (c.writtenFor ?? 'C') === writtenFor) {
      return { chart: c, sameLabels: true };
    }
  }
  return undefined;
}

/**
 * #682: the key an imported chart's bytes declare, recorded with the chart so
 * a listing shows it without downloading them. LilyPond only (the Core's
 * `refrainKey`, 'c' when it names none); undefined for other formats.
 */
export function importedDefaultKey(format: StoredFormat, bytes: Uint8Array): string | undefined {
  return format === 'lilypond' ? extractRefrainKey(new TextDecoder().decode(bytes)) : undefined;
}

export class InMemoryChartStore implements ChartStore {
  private charts: StoredChart[];
  private drafts: StoredDraft[];
  private blobs = new Map<string, Blob>();
  private bytes = new Map<string, Uint8Array>();
  private sources: StoredSource[] = []; // metadata only: nothing reads a source's bytes back
  private collections: StoredCollection[] = []; // a collection's PDF is in `blobs` under its id
  private sourceSaveFails = false;
  private trashedIds = new Set<string>(); // still held and listed, as Drive's index shows a trashed file for a while
  private seq = 0;
  constructor(seed?: { charts?: StoredChart[]; drafts?: StoredDraft[] }) {
    this.charts = [...(seed?.charts ?? [])];
    this.drafts = [...(seed?.drafts ?? [])];
  }
  private nextId() { return `mem-${++this.seq}`; }
  private now() { return new Date().toISOString(); }
  async listCharts() { return [...this.charts]; }
  private copyCollection(c: StoredCollection): StoredCollection {
    return { ...c, entries: c.entries.map((e) => ({ ...e })) };
  }
  private findCollection(id: string): StoredCollection {
    const c = this.collections.find((x) => x.id === id);
    if (!c) throw new Error('not found');
    return c;
  }
  async listCollections() { return this.collections.map((c) => this.copyCollection(c)); }
  async saveCollection(input: CollectionSaveInput) {
    const held = findCollectionBySha(this.collections, input.sha256);
    if (held) throw new DuplicateCollectionError(held.title);
    // No PDFs with many songs here: they were checked just above, to keep DuplicateCollectionError.
    const heldChart = findPdfBySha(this.charts, [], input.sha256);
    if (heldChart) throw new DuplicateBytesError(heldChart.title);
    const { entries, nextEntry } = newCollectionEntries(input, this.charts, this.collections);
    const collection: StoredCollection = {
      id: this.nextId(), title: input.title,
      ...(input.sha256 ? { sha256: input.sha256 } : {}),
      ...(input.pages !== undefined && Number.isInteger(input.pages) && input.pages > 0 ? { pages: input.pages } : {}),
      contentsId: this.nextId(), entries, nextEntry, createdAt: this.now(), updatedAt: this.now(),
    };
    this.collections.push(collection); this.blobs.set(collection.id, input.file);
    return this.copyCollection(collection);
  }
  async updateCollectionEntry(collectionId: string, entryId: string, details: PdfDetails & { title: string }) {
    const c = this.findCollection(collectionId);
    c.entries = withEntryDetails(c.entries, entryId, details);
    return this.copyCollection(c);
  }
  async replaceCollectionEntries(collectionId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions) {
    const c = this.findCollection(collectionId);
    const mint = chartIdMinter(opts, this.charts, this.collections);
    const { entries, nextEntry } = withEditedEntries(c, songs, mint, { writtenFor: c.entries[0]?.writtenFor });
    c.entries = entries; c.nextEntry = nextEntry;
    return this.copyCollection(c);
  }
  async splitPdfIntoCollection(chartId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions & { pages?: number }) {
    const chart = this.charts.find((x) => x.id === chartId);
    if (!chart) throw new Error('not found');
    if (chart.format !== 'pdf-upload') throw new Error('not a PDF');
    const mint = chartIdMinter(opts, this.charts, this.collections);
    const { entries, nextEntry } = withEditedEntries({ entries: [], nextEntry: 1 }, songs, mint, { writtenFor: chart.writtenFor });
    const pages = validPageCount(opts?.pages) ?? chart.pages;
    const collection: StoredCollection = {
      id: chart.id, title: chart.title,
      ...(chart.sha256 ? { sha256: chart.sha256 } : {}),
      ...(pages ? { pages } : {}),
      contentsId: this.nextId(), entries, nextEntry, createdAt: chart.createdAt, updatedAt: this.now(),
    };
    this.charts = this.charts.filter((x) => x.id !== chartId); // its blob stays where it is
    this.collections.push(collection);
    return this.copyCollection(collection);
  }
  async removeCollectionEntry(collectionId: string, entryId: string) {
    const c = this.findCollection(collectionId);
    const entries = withoutEntry(c.entries, entryId);
    if (entries.length === 0) { await this.deleteCollection(collectionId); return null; }
    c.entries = entries;
    return this.copyCollection(c);
  }
  async deleteCollection(collectionId: string) {
    this.findCollection(collectionId);
    this.collections = this.collections.filter((c) => c.id !== collectionId);
    this.blobs.delete(collectionId);
  }
  /** A new BarStock chart, under the duplicate-title rule every score save shares. */
  private createBarstock(listed: readonly StoredChart[], title: string, content: string, chartId?: string): StoredChart {
    if (findDuplicateTitle(listed, title, undefined, { scoresOnly: true })) throw new DuplicateTitleError(title);
    const chart: StoredChart = {
      id: this.nextId(), title, format: 'barstock', ...(chartId ? { chartId } : {}), content, createdAt: this.now(), updatedAt: this.now(),
    };
    this.charts.push(chart);
    return { ...chart };
  }
  async saveScoreWithSource(input: ScoreWithSourceInput, opts?: ImportWriteOptions) {
    const listed = opts?.listed ?? this.charts;
    const chartId = mintUploadChartId(input.title, input, listed, this.collections);
    const chart = this.createBarstock(listed, input.title, input.barstock, chartId);
    if (this.sourceSaveFails) {
      this.sourceSaveFails = false;
      return { chart, sourceKept: false };
    }
    const { fileName, sha256 } = input.source;
    this.sources.push({ id: this.nextId(), fileName, sourceOf: chart.id, sha256, createdAt: this.now() });
    return { chart, sourceKept: true };
  }
  /** For tests: the next saveScoreWithSource saves the score and not its source, as a failed Drive write would. */
  failNextSourceSave() { this.sourceSaveFails = true; }
  async listSources() {
    return liveSources(this.sources, this.charts).map((s) => ({ ...s }));
  }
  async saveBarstockChart(title: string, content: string, existingId?: string) {
    if (!existingId) return this.createBarstock(this.charts, title, content);
    if (findDuplicateTitle(this.charts, title, existingId, { scoresOnly: true })) throw new DuplicateTitleError(title);
    const existing = this.charts.find((c) => c.id === existingId);
    if (!existing) throw new Error('not found');
    Object.assign(existing, { title, content, updatedAt: this.now() });
    this.bytes.delete(existingId); // the edit supersedes the imported bytes
    delete existing.sha256;        // …and their hash; the canonical chartId stays
    return { ...existing };
  }
  async uploadPdf(title: string, file: Blob, input?: PdfUploadInput, opts?: ImportWriteOptions) {
    const charts = opts?.listed ?? this.charts;
    const heldBytes = findPdfBySha(charts, opts?.listed ? [] : this.collections, input?.sha256);
    if (heldBytes) throw new DuplicateBytesError(heldBytes.title);
    const clash = findPdfClash(charts, { title, key: input?.key, writtenFor: input?.writtenFor });
    if (clash) throw new DuplicateTitleError(title, clash.sameLabels);
    const chartId = mintUploadChartId(title, input, charts, this.collections);
    const composer = input?.composer?.trim();
    const chart: StoredChart = {
      id: this.nextId(), title, format: 'pdf-upload',
      ...(chartId ? { chartId } : {}),
      ...(input?.sha256 ? { sha256: input.sha256 } : {}),
      ...(input?.key ? { defaultKey: input.key } : {}),
      ...(composer ? { composer } : {}),
      ...(input?.writtenFor ? { writtenFor: input.writtenFor } : {}),
      ...(input?.pages !== undefined && Number.isInteger(input.pages) && input.pages > 0 ? { pages: input.pages } : {}),
      createdAt: this.now(), updatedAt: this.now(),
    };
    this.charts.push(chart); this.blobs.set(chart.id, file);
    return { ...chart };
  }
  async updatePdfDetails(id: string, details: PdfDetails & { title: string }) {
    const existing = this.charts.find((c) => c.id === id);
    if (!existing) throw new Error('not found');
    if (existing.format !== 'pdf-upload') throw new Error('not a PDF');
    const clash = findPdfClash(this.charts, details, id);
    if (clash) throw new DuplicateTitleError(details.title, clash.sameLabels);
    const composer = details.composer?.trim();
    existing.title = details.title;
    if (composer) existing.composer = composer; else delete existing.composer;
    if (details.key) existing.defaultKey = details.key; else delete existing.defaultKey;
    if (details.writtenFor) existing.writtenFor = details.writtenFor; else delete existing.writtenFor;
    existing.updatedAt = this.now();
    return { ...existing };
  }
  async saveImportedChart(input: { title: string; format: StoredFormat; bytes: Uint8Array; identity: ChartIdentity; id?: string }, opts?: ImportWriteOptions) {
    const { title, format, bytes, identity } = input;
    if (findDuplicateTitle(opts?.listed ?? this.charts, title)) throw new DuplicateTitleError(title);
    const defaultKey = importedDefaultKey(format, bytes);
    const chart: StoredChart = {
      id: input.id ?? this.nextId(), title, format,
      ...(identity.chartId ? { chartId: identity.chartId } : {}),
      ...(identity.sha256 ? { sha256: identity.sha256 } : {}),
      ...(defaultKey ? { defaultKey } : {}),
      ...(format === 'barstock' ? { content: new TextDecoder().decode(bytes) } : {}),
      createdAt: this.now(), updatedAt: this.now(),
    };
    this.charts.push(chart); this.bytes.set(chart.id, bytes.slice());
    return { ...chart };
  }
  async updateImportedChart(id: string, input: { bytes: Uint8Array; identity: ChartIdentity; title?: string }, opts?: ImportWriteOptions) {
    // The record to change is always this store's own; `listed` stands in for
    // the listing only (the existence and duplicate-title checks).
    const existing = this.charts.find((c) => c.id === id);
    if (!existing || (opts?.listed && !opts.listed.some((c) => c.id === id))) throw new Error('not found');
    const title = input.title ?? existing.title;
    // A title kept is not checked: uploaded PDFs may share it (they differ by key or written for).
    const retitled = chartTitleKey(title) !== chartTitleKey(existing.title);
    if (retitled && findDuplicateTitle(opts?.listed ?? this.charts, title, id)) throw new DuplicateTitleError(title);
    existing.title = title;
    existing.updatedAt = this.now();
    if (input.identity.chartId) existing.chartId = input.identity.chartId;
    if (input.identity.sha256) existing.sha256 = input.identity.sha256; else delete existing.sha256;
    const defaultKey = importedDefaultKey(existing.format, input.bytes);
    if (defaultKey) existing.defaultKey = defaultKey; else delete existing.defaultKey;
    if (existing.format === 'barstock') existing.content = new TextDecoder().decode(input.bytes);
    this.blobs.delete(id);
    this.bytes.set(id, input.bytes.slice());
    return { ...existing };
  }
  async readChartNow(id: string): Promise<ChartNow | null> {
    const c = this.charts.find((x) => x.id === id);
    return c ? { chart: { ...c }, trashed: this.trashedIds.has(id) } : null;
  }
  /**
   * For tests: the file changes in Drive after a listing was taken (an edit in
   * Drive itself, another device), or goes to the trash. The record is
   * replaced, never changed in place, so a listing handed out earlier stays as
   * it was.
   */
  changeBehindListing(id: string, change: Partial<StoredChart> | 'trashed') {
    if (!this.charts.some((c) => c.id === id)) throw new Error('not found');
    if (change === 'trashed') { this.trashedIds.add(id); return; }
    this.charts = this.charts.map((c) => (c.id === id ? { ...c, ...change } : c));
  }
  async reserveIds(count: number) {
    return Array.from({ length: Math.max(0, count) }, () => this.nextId());
  }
  async setChartIdentity(id: string, identity: ChartIdentity & { defaultKey?: string }) {
    const existing = this.charts.find((c) => c.id === id);
    if (!existing) throw new Error('not found');
    if (identity.chartId) existing.chartId = identity.chartId;
    if (identity.sha256) existing.sha256 = identity.sha256;
    if (identity.defaultKey) existing.defaultKey = identity.defaultKey;
  }
  // Nothing here can hang; like fetch, a read handed an aborted signal rejects.
  async getChartText(id: string, opts?: ChartReadOptions) {
    opts?.signal?.throwIfAborted();
    const b = this.bytes.get(id);
    if (b) return new TextDecoder().decode(b);
    const c = this.charts.find((x) => x.id === id);
    if (c?.content !== undefined) return c.content;
    throw new Error('not found');
  }
  async getPdfBlob(id: string, opts?: ChartReadOptions) {
    opts?.signal?.throwIfAborted();
    const b = this.blobs.get(id);
    if (b) return b;
    const raw = this.bytes.get(id);
    if (raw) return new Blob([raw.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
    throw new Error('not found');
  }
  async deleteChart(id: string) {
    if (!this.charts.some((c) => c.id === id)) throw new Error('not found');
    this.charts = this.charts.filter((c) => c.id !== id);
    this.trashedIds.delete(id);
    this.blobs.delete(id);
    this.bytes.delete(id);
    this.sources = this.sources.filter((s) => s.sourceOf !== id);
  }
  async listDrafts() { return [...this.drafts]; }
  async createDraft(content: string) {
    const { title } = parseHeaderFields(content);
    const d: StoredDraft = { id: this.nextId(), title: title || 'Untitled', content, catalogStatus: 'draft', createdAt: this.now(), updatedAt: this.now() };
    this.drafts.unshift(d);
    return { ...d };
  }
  async updateDraftContent(id: string, content: string) {
    const d = this.drafts.find((x) => x.id === id); if (!d) throw new Error('not found');
    d.content = content; d.title = parseHeaderFields(content).title || 'Untitled'; d.updatedAt = this.now();
  }
  async setDraftCatalogStatus(id: string, status: StoredCatalogStatus, savedChartFileId?: string) {
    const d = this.drafts.find((x) => x.id === id); if (!d) throw new Error('not found');
    d.catalogStatus = status;
    if (savedChartFileId) d.savedChartFileId = savedChartFileId;
  }
  async deleteDraft(id: string) {
    if (!this.drafts.some((d) => d.id === id)) throw new Error('not found');
    this.drafts = this.drafts.filter((d) => d.id !== id);
  }
}
