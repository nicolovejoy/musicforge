import type { StoredChart } from './driveTypes';

/** Most PDFs the mirror keeps; the least recently used go first. */
export const MIRROR_PDF_MAX_ENTRIES = 40;

export interface MirroredScore {
  // drv:<fileId> for a Drive file (two copies of one chart id are two scores),
  // rel:<chartId> for a release score fetched from the public bucket.
  key: string;
  chartId?: string;
  fileId: string;
  form: 'lilypond' | 'barstock';
  version: string; // sha256 or ''
  updatedAt: string;
  text: string;
  baseOctave?: number;
  release?: number;
  includeVersion?: string;
  /**
   * ISO time a bundle import wrote this score ahead of its Drive file (an id
   * issued in advance, the create still in flight). The sync keeps such a head
   * out of the listing for PENDING_TTL_MS; the import's final write, or the
   * sync's fill of the listed file, clears it.
   */
  pendingSince?: string;
}

export interface MirrorHead { key: string; fileId: string; version: string; updatedAt: string; pendingSince?: string; includeVersion?: string }

/** The key prefix of a release score, a score fetched from the public bucket rather than Drive. */
export const RELEASE_KEY_PREFIX = 'rel:';

/** The mirror key of a release score: rel:<chartId>. */
export function releaseKeyOf(chartId: string): string {
  return `${RELEASE_KEY_PREFIX}${chartId}`;
}

export function isReleaseKey(key: string): boolean {
  return key.startsWith(RELEASE_KEY_PREFIX);
}

/** How long a pending head (pendingSince) survives a listing that lacks its file: a tab closed mid-import leaves no permanent ghost. */
export const PENDING_TTL_MS = 60 * 60 * 1000;

export interface MirroredInclude { includeVersion: string; release?: number; files: Readonly<Record<string, string>> }

export interface MirroredPdf {
  fileId: string;
  version?: string;
  blob: Blob;
  lastUsedAt: number;
  /** Epoch ms Save offline marked this copy; a marked copy is never evicted. */
  pinnedAt?: number;
  /** The chart's title when it was saved offline. */
  title?: string;
  /** The file's size when known; absent on a record written before, where the blob's size stands. */
  bytes?: number;
}

/** A kept PDF without its blob: what a caller needs to list what the device holds. */
export interface PdfHead { fileId: string; version?: string; bytes: number; lastUsedAt: number; pinnedAt?: number; title?: string }

export function pdfHeadOf(pdf: MirroredPdf): PdfHead {
  return {
    fileId: pdf.fileId,
    ...(pdf.version !== undefined ? { version: pdf.version } : {}),
    bytes: pdf.bytes ?? pdf.blob.size,
    lastUsedAt: pdf.lastUsedAt,
    ...(pdf.pinnedAt !== undefined ? { pinnedAt: pdf.pinnedAt } : {}),
    ...(pdf.title !== undefined ? { title: pdf.title } : {}),
  };
}

/**
 * A score fetched from Drive as the fill writes it over the mirror's copy:
 * the bundle-written fields (baseOctave, release, includeVersion) of a prior
 * copy with the same non-empty version survive a re-list of the same bytes.
 */
export function filledScore(fetched: MirroredScore, prior: MirroredScore | undefined): MirroredScore {
  const keep = fetched.version && prior && prior.version === fetched.version ? prior : undefined;
  return {
    ...fetched,
    ...(keep?.baseOctave !== undefined ? { baseOctave: keep.baseOctave } : {}),
    ...(keep?.release !== undefined ? { release: keep.release } : {}),
    ...(keep?.includeVersion !== undefined ? { includeVersion: keep.includeVersion } : {}),
  };
}

export function mirrorKeyOf(chart: Pick<StoredChart, 'id'>): string {
  return `drv:${chart.id}`;
}

/**
 * Order for ScoreMirror.findByChartId: pristine copies (a non-empty version)
 * first, then by key so the pick is deterministic.
 */
export function orderByPristineThenKey<T extends Pick<MirroredScore, 'key' | 'version'>>(scores: readonly T[]): T[] {
  return [...scores].sort((a, b) =>
    (a.version ? 0 : 1) - (b.version ? 0 : 1) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * What a Drive list call asks of the mirror. Every listed text chart is its
 * own key (drv:<fileId>). It is fetched when it has no head, its updatedAt
 * differs, or its updatedAt is '' (an empty modifiedTime is never a hit). A
 * head whose file is no longer listed is dropped, and so is a head whose file
 * is listed under a different key (a head written under an older key scheme).
 * A pending head (a bundle import's score whose Drive create is still in
 * flight) is kept while it is younger than PENDING_TTL_MS, listed or not.
 * pdf-upload is mirrored on first open, never planned here. A release head
 * (rel:<chartId>) has no Drive file to list, so it is never dropped here.
 */
export function planMirrorSync(
  listed: readonly StoredChart[],
  heads: readonly MirrorHead[],
  now: number = Date.now(),
): { fetch: StoredChart[]; drop: string[] } {
  const headByKey = new Map(heads.map(h => [h.key, h]));
  const keyByFileId = new Map<string, string>();
  const fetch: StoredChart[] = [];
  for (const c of listed) {
    const key = mirrorKeyOf(c);
    keyByFileId.set(c.id, key);
    if (c.format !== 'lilypond' && c.format !== 'barstock') continue;
    const head = headByKey.get(key);
    if (!head || c.updatedAt === '' || head.updatedAt !== c.updatedAt) fetch.push(c);
  }
  const drop = heads
    .filter(h => !isReleaseKey(h.key) && keyByFileId.get(h.fileId) !== h.key && !isFreshPending(h, now))
    .map(h => h.key);
  return { fetch, drop };
}

function isFreshPending(head: MirrorHead, now: number): boolean {
  if (!head.pendingSince) return false;
  const since = Date.parse(head.pendingSince);
  return Number.isFinite(since) && now - since < PENDING_TTL_MS;
}

/**
 * The entries to evict so at most `max` unsaved remain, oldest lastUsedAt
 * first. A record with a `pinnedAt` is neither counted nor returned.
 */
export function pdfsToEvict(pdfs: readonly Pick<MirroredPdf, 'fileId' | 'lastUsedAt' | 'pinnedAt'>[], max: number): string[] {
  const unsaved = pdfs.filter(p => p.pinnedAt === undefined);
  if (unsaved.length <= max) return [];
  return [...unsaved].sort((a, b) => a.lastUsedAt - b.lastUsedAt).slice(0, unsaved.length - max).map(p => p.fileId);
}

/** 'quota' when the error, or an error it carries as `cause` (up to three deep), is the browser's QuotaExceededError; else 'failed'. */
export function saveFailureOf(err: unknown): 'quota' | 'failed' {
  let e: unknown = err;
  for (let depth = 0; depth < 3 && e !== null && e !== undefined; depth++) {
    const { name, cause } = e as { name?: unknown; cause?: unknown };
    if (name === 'QuotaExceededError') return 'quota';
    e = cause;
  }
  return 'failed';
}

/** The record Save offline leaves: marked at `now` unless already marked, titled; bytes and the rest as held. */
export function pinnedPdf(held: MirroredPdf, title: string, now: number): MirroredPdf {
  return { ...held, pinnedAt: held.pinnedAt ?? now, title };
}

/**
 * The record a putPdf writes over `held`: an incoming record with no `pinnedAt` takes the held
 * one's mark and, unless it brings its own, its title. A record that sets `pinnedAt` (savePdf)
 * is written as given. So no putPdf can unpin a copy saved offline.
 */
export function carriedPdf(incoming: MirroredPdf, held: MirroredPdf | undefined): MirroredPdf {
  if (incoming.pinnedAt !== undefined || !held) return incoming;
  return {
    ...incoming,
    ...(held.pinnedAt !== undefined ? { pinnedAt: held.pinnedAt } : {}),
    ...(incoming.title === undefined && held.title !== undefined ? { title: held.title } : {}),
  };
}
