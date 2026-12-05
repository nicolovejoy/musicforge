import type { ChartIdentity, PdfDetails, StoredChart, StoredDraft, StoredCatalogStatus, StoredFormat, StoredSource } from './driveTypes';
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

/** The chart id a new upload gets: minted when the slug is valid, else none. */
export function mintUploadChartId(title: string, input: PdfUploadInput | undefined, listed: readonly StoredChart[]): string | undefined {
  const slug = input?.publisherSlug;
  if (!slug || !isCanonicalChartId(`${slug}/x`)) return undefined;
  const taken = new Set<string>(input.takenChartIds);
  for (const c of listed) if (c.chartId) taken.add(c.chartId);
  return mintChartId(slug, title, taken);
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

export interface ChartStore {
  listCharts(): Promise<StoredChart[]>;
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
    if (c.id === exceptId || c.format !== 'pdf-upload' || chartTitleKey(c.title) !== t) continue;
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
  private sourceSaveFails = false;
  private seq = 0;
  constructor(seed?: { charts?: StoredChart[]; drafts?: StoredDraft[] }) {
    this.charts = [...(seed?.charts ?? [])];
    this.drafts = [...(seed?.drafts ?? [])];
  }
  private nextId() { return `mem-${++this.seq}`; }
  private now() { return new Date().toISOString(); }
  async listCharts() { return [...this.charts]; }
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
    const chartId = mintUploadChartId(input.title, input, listed);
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
    const clash = findPdfClash(charts, { title, key: input?.key, writtenFor: input?.writtenFor });
    if (clash) throw new DuplicateTitleError(title, clash.sameLabels);
    const chartId = mintUploadChartId(title, input, charts);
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
