import type { WrittenFor } from '@/types/catalog';

export type StoredFormat = 'barstock' | 'pdf-upload' | 'lilypond';
export type StoredKind = 'chart' | 'draft' | 'collection' | 'collectionContents';
export type StoredCatalogStatus = 'draft' | 'saved';

/**
 * Canonical identity a chart carries once it has travelled in a bundle (spec
 * 2026-10-03, docs/superpowers/specs/2026-10-03-bundle-redesign.md):
 * `chartId` is `publisher/song-id`, `sha256` the hash of the bytes as imported.
 */
export interface ChartIdentity {
  chartId?: string;
  sha256?: string;
}

/** What an uploaded PDF's owner says about it. `key` is concert, API form; it is stored as `mfDefaultKey`. */
export interface PdfDetails { composer?: string; key?: string; writtenFor?: WrittenFor }

/** A chart the user owns in their storage. `content` is present for barstock. */
export interface StoredChart extends ChartIdentity {
  id: string;            // provider file id
  title: string;
  format: StoredFormat;
  content?: string;      // barstock source, loaded eagerly for charts
  defaultKey?: string;   // the chart's own key, API form ('ef'); LilyPond charts, and an uploaded PDF's concert key (mfDefaultKey)
  composer?: string;        // mfComposer
  writtenFor?: WrittenFor;  // mfWrittenFor, only a WrittenFor value
  pages?: number;           // mfPages, only a positive integer
  updatedAt: string;     // ISO 8601
  createdAt: string;     // ISO 8601
}

/**
 * One song of a PDF with many songs: a page range of that PDF. `id` is `e1`,
 * `e2`, ... unique in its PDF and never reused. `key` is concert, API form, as
 * `StoredChart.defaultKey`.
 */
export interface CollectionEntry {
  id: string;
  title: string;
  first: number;            // first page, 1-based
  last: number;             // last page, inclusive
  chartId?: string;
  composer?: string;
  key?: string;
  writtenFor?: WrittenFor;
}

/**
 * A PDF with many songs as listed: the PDF's own Drive file (`id`, tagged
 * `mfKind: 'collection'`) and the contents file beside it (`contentsId`) that
 * holds `entries`. Never a chart: no chart listing or count includes it.
 */
export interface StoredCollection {
  id: string;
  title: string;
  sha256?: string;
  pages?: number;
  contentsId: string;
  entries: CollectionEntry[];
  nextEntry: number;        // the next `eN` to hand out
  updatedAt: string;
  createdAt: string;
}

/**
 * A score's source as listed: the file a score was imported from (a
 * `.musicxml`, `.xml` or `.mxl`), kept beside it under its picked name.
 * Metadata only, never its bytes. Not a chart: no chart listing, count or
 * bundle includes it.
 */
export interface StoredSource {
  id: string;            // provider file id
  fileName: string;      // as picked
  sourceOf: string;      // the score's provider file id (mfSourceOf)
  sha256: string;        // hex, of the bytes as picked (mfSha256)
  createdAt: string;     // ISO 8601
}

export interface StoredDraft {
  id: string;
  title: string;
  content: string;
  catalogStatus: StoredCatalogStatus;
  savedChartFileId?: string; // Drive file id of the chart this draft was saved to, if any (persisted on the draft file as the appProperty mfChartId)
  updatedAt: string;
  createdAt: string;
}

/** The subset of a Drive `files` resource we read. */
export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType?: string;
  appProperties?: Record<string, string>;
  modifiedTime?: string;
  createdTime?: string;
  size?: string;
  /** In Drive's trash. Only a read that asks for it carries it (`getMeta`); a listing does not. */
  trashed?: boolean;
}

/** One chart as its file is now, read by id and not from a listing. */
export interface ChartNow {
  chart: StoredChart;
  /** In Drive's trash, or the read did not say it is not. */
  trashed: boolean;
}

export type DriveErrorKind = 'unauthorized' | 'not_found' | 'quota' | 'network' | 'invalid' | 'unknown';

export class DriveError extends Error {
  readonly kind: DriveErrorKind;
  readonly status?: number;
  /**
   * The raw machine-readable error code from the underlying provider (e.g.
   * GIS's `error` field, distinct from `error_description`). #484 review:
   * classification (such as `isRevokedGrant`) should prefer this over
   * substring-matching the human-readable `message`, which does not always
   * contain the code's own text. A Drive 403 carries its `reason` here only
   * when that reason is a rate limit (`DRIVE_RATE_LIMIT_REASONS`).
   */
  readonly code?: string;
  /** `cause`: what the browser threw, kept as the object so a TypeError and a DOMException stay distinguishable (#1035). */
  constructor(kind: DriveErrorKind, message: string, status?: number, code?: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'DriveError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

/** The `reason` of a Drive 403 that is a rate limit and not a refusal: it passes with time. */
export const DRIVE_RATE_LIMIT_REASONS: ReadonlySet<string> = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

/**
 * Drive is throttling the account: a 429, or a 403 whose reason is a rate
 * limit. The client has already retried with backoff before it throws one, so
 * a caller with more requests queued should stop and not wait that out again
 * per request. Any other 403 (no grant, storage full) is not this.
 */
export function isDriveRateLimit(err: unknown): boolean {
  if (!(err instanceof DriveError)) return false;
  return err.status === 429 || (err.status === 403 && DRIVE_RATE_LIMIT_REASONS.has(err.code ?? ''));
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const MF_FOLDER_NAME = 'MusicForge';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const PDF_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
