// Bundle manifest v2 and v3 (bundle redesign, docs/superpowers/specs/2026-10-03-bundle-redesign.md).
//
// A bundle is a zip of `manifest.json`, `setlists/<slug>.json` and
// `charts/<publisher>/<song-id>.<ly|barstock|pdf>`. A chart's identity is its
// canonical id `publisher/song-id`; its version is the sha256 of its bytes; its
// zip path is derived from the two and never chosen freely. Everything here is
// pure and treats the manifest as untrusted input.

import type { StoredFormat } from '@/storage/driveTypes';
import { BundleFormatError } from './bundle';
import { stripDiacritics } from './textNormalize';

/** What we write. */
export const BUNDLE_FORMAT = 'musicforge-bundle/3' as const;
/** What we read: 3 adds `release`, per-chart `baseOctave` and the LilyPond Include tree. */
export const BUNDLE_FORMATS = ['musicforge-bundle/2', 'musicforge-bundle/3'] as const;
export type BundleFormat = (typeof BUNDLE_FORMATS)[number];
export const MANIFEST_PATH = 'manifest.json';

export interface ManifestChart {
  /** Canonical `publisher/song-id`. */
  id: string;
  title: string;
  format: StoredFormat;
  /** Always `chartZipPath(id, format)`. */
  path: string;
  /** Lowercase hex sha256 of the bytes at `path`. */
  sha256: string;
  /**
   * Octave marks of the wrapper the catalog engraves this Core with, an integer
   * in -2..2 (format 3, bundles built from a checkout with `Wrappers/`).
   */
  baseOctave?: number;
}

export interface ManifestInclude {
  /** Always `includes/Include/<name>`, subfolders allowed. */
  path: string;
  /** Lowercase hex sha256 of the bytes at `path`. */
  sha256: string;
}

/** Orders bundles from one publisher: the higher ordinal is the later release. */
export interface BundleRelease {
  ordinal: number;
  tag: string;
  publishedAt: string;
}

export interface ManifestSetlist {
  path: string;
  title: string;
}

export interface BundleManifest {
  format: BundleFormat;
  exportedAt: string;
  exportedBy?: { publisher?: string; displayName?: string };
  /** Only a release build (the publisher's workflow) carries one; a user export does not. */
  release?: BundleRelease;
  lilypond?: { includesCommit?: string; includeVersion?: string; includes?: ManifestInclude[] };
  charts: ManifestChart[];
  setlists: ManifestSetlist[];
}

// Publisher ≤ 32 and song-id ≤ 64 characters: the id is stored in a Drive
// appProperty (`mfChartId`), and Drive caps key + value at 124 bytes. 32 + 1 +
// 64 = 97 characters, 106 bytes with the key.
const PUBLISHER = '[a-z0-9][a-z0-9-]{0,31}';
const SONG = '[a-z0-9][a-z0-9._-]{0,63}';
const ID_RE = new RegExp(`^${PUBLISHER}/${SONG}$`);
/** Setlist slugs are only ever zip paths, so they keep the longer cap. */
const SLUG = '[a-z0-9][a-z0-9-]{0,63}';
/**
 * A chart title's cap in UTF-8 bytes. The title lands in Drive's `mfTitle`
 * appProperty, whose key + value must fit 124 bytes (117 for the value), and
 * import may add a " (n)" suffix; 100 leaves that room. Longer titles are
 * refused here rather than failing halfway through an import.
 */
const MAX_TITLE_BYTES = 100;
const EXT: Record<StoredFormat, string> = { barstock: 'barstock', 'pdf-upload': 'pdf', lilypond: 'ly' };
const CHART_PATH_RE = new RegExp(`^charts/(${PUBLISHER})/(${SONG})\\.(ly|barstock|pdf)$`);
/** `includes/Include/<name>`, each segment a plain file name; no `..`, no empty segment. */
const INCLUDE_PATH_RE = /^includes\/Include\/[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const SETLIST_PATH_RE = new RegExp(`^setlists/${SLUG}\\.json$`);

const NOT_A_BUNDLE = 'That file is not a MusicForge bundle.';

export function isCanonicalChartId(id: string): boolean {
  return ID_RE.test(id) && !id.includes('..');
}

export function chartZipPath(id: string, format: StoredFormat): string {
  if (!isCanonicalChartId(id)) throw new BundleFormatError(`Not a chart id: ${id}`);
  return `charts/${id}.${EXT[format]}`;
}

/** Letters NFD does not decompose, spelled out (after lowercasing). */
const SPELLED: Record<string, string> = { 'ø': 'o', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ł': 'l', 'đ': 'd', 'þ': 'th' };
const SPELLED_RE = /[øßæœłđþ]/g;

/**
 * `Friday Night!` → `friday-night`, `Águas de Março` → `aguas-de-marco`,
 * `Smørrebrød` → `smorrebrod`: letters fold to ASCII first, so an accented
 * letter is kept, not dropped. Never empty (`fallback` when nothing
 * survives), at most 64 characters.
 */
export function slugify(s: string, fallback = 'setlist'): string {
  return stripDiacritics(s.toLowerCase().replace(SPELLED_RE, (c) => SPELLED[c])).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '') || fallback;
}

/** The song-id part's cap: `SONG` allows 64 characters. */
const MAX_SONG = 64;

/** `nico/blue` → `nico/blue-2` → `nico/blue-3`, skipping every id already in `taken`. */
export function unusedChartId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id;
  const slash = id.indexOf('/');
  const publisher = id.slice(0, slash);
  const song = id.slice(slash + 1);
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${publisher}/${song.slice(0, MAX_SONG - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A chart id for a new chart: `<publisher>/<slug of the title>`, numbered past `taken`. */
export function mintChartId(publisherSlug: string, title: string, taken: ReadonlySet<string>): string {
  return unusedChartId(`${publisherSlug}/${slugify(title, 'chart')}`, taken);
}

/** `setlists/<slug>.json`, de-duplicated against `taken` with -2, -3 …; records the slug it returns. */
export function setlistZipPath(title: string, taken: Set<string>): string {
  const base = slugify(title);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 64 - String(n).length - 1)}-${n}`;
  taken.add(slug);
  return `setlists/${slug}.json`;
}

/** Exactly `charts/<publisher>/<song-id>.<ly|barstock|pdf>`. */
export function isSafeManifestChartPath(p: string): boolean {
  return CHART_PATH_RE.test(p) && !p.includes('..');
}

/** Exactly `includes/Include/<name>`. */
export function isSafeIncludePath(p: string): boolean {
  return INCLUDE_PATH_RE.test(p) && !p.includes('..');
}

/** Exactly `setlists/<slug>.json`. */
export function isSafeSetlistPath(p: string): boolean {
  return SETLIST_PATH_RE.test(p);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStoredFormat(v: unknown): v is StoredFormat {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(EXT, v);
}

/** Copy only the named string fields of an optional block; absent when none survive. */
function stringFields<K extends string>(v: unknown, keys: readonly K[]): Partial<Record<K, string>> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) if (typeof v[k] === 'string') out[k] = v[k] as string;
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseChart(raw: unknown, index: number): ManifestChart {
  if (!isRecord(raw)) throw new BundleFormatError(`Chart ${index + 1} in the bundle is not described properly.`);
  const { id, title, format, path, sha256 } = raw;
  if (typeof id !== 'string' || !isCanonicalChartId(id)) {
    throw new BundleFormatError(`Chart ${index + 1} in the bundle has no valid id.`);
  }
  if (typeof title !== 'string' || title.trim() === '') throw new BundleFormatError(`The chart ${id} has no title.`);
  if (new TextEncoder().encode(title).length > MAX_TITLE_BYTES) {
    throw new BundleFormatError(`The chart ${id} has a title longer than ${MAX_TITLE_BYTES} bytes.`);
  }
  if (!isStoredFormat(format)) throw new BundleFormatError(`The chart ${id} has an unknown format.`);
  if (typeof path !== 'string' || path !== chartZipPath(id, format)) {
    throw new BundleFormatError(`The chart ${id} is filed under the wrong path.`);
  }
  if (typeof sha256 !== 'string' || sha256.trim() === '') {
    throw new BundleFormatError(`The chart ${id} has no content hash.`);
  }
  const out: ManifestChart = { id, title, format, path, sha256: sha256.trim().toLowerCase() };
  if (raw.baseOctave !== undefined) {
    const o = raw.baseOctave;
    if (typeof o !== 'number' || !Number.isInteger(o) || o < -2 || o > 2) {
      throw new BundleFormatError(`The chart ${id} has a base octave outside -2 to 2.`);
    }
    out.baseOctave = o;
  }
  return out;
}

function parseRelease(raw: unknown): BundleRelease | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || typeof raw.ordinal !== 'number' || !Number.isInteger(raw.ordinal) || raw.ordinal < 0
    || typeof raw.tag !== 'string' || typeof raw.publishedAt !== 'string') {
    throw new BundleFormatError('The bundle has a release that is not described properly.');
  }
  return { ordinal: raw.ordinal, tag: raw.tag, publishedAt: raw.publishedAt };
}

function parseLilypond(raw: unknown): BundleManifest['lilypond'] {
  const base = stringFields(raw, ['includesCommit', 'includeVersion'] as const);
  const list = isRecord(raw) ? raw.includes : undefined;
  if (list === undefined) return base;
  if (!Array.isArray(list)) throw new BundleFormatError('The bundle lists its includes improperly.');
  const seen = new Set<string>();
  const includes = list.map((e, i): ManifestInclude => {
    if (!isRecord(e) || typeof e.path !== 'string' || typeof e.sha256 !== 'string' || e.sha256.trim() === '') {
      throw new BundleFormatError(`Include ${i + 1} in the bundle is not described properly.`);
    }
    if (!isSafeIncludePath(e.path)) throw new BundleFormatError(`A bundle include cannot live at ${e.path}.`);
    if (seen.has(e.path)) throw new BundleFormatError(`Two includes share the path ${e.path}`);
    seen.add(e.path);
    return { path: e.path, sha256: e.sha256.trim().toLowerCase() };
  });
  return { ...base, includes };
}

function parseSetlist(raw: unknown, index: number): ManifestSetlist {
  if (!isRecord(raw) || typeof raw.path !== 'string' || typeof raw.title !== 'string') {
    throw new BundleFormatError(`Setlist ${index + 1} in the bundle is not described properly.`);
  }
  if (!isSafeSetlistPath(raw.path)) throw new BundleFormatError(`A bundle setlist cannot live at ${raw.path}.`);
  return { path: raw.path, title: raw.title };
}

/** Parse an untrusted `manifest.json`. Returns a fresh object; throws `BundleFormatError`. */
export function parseBundleManifest(json: string): BundleManifest {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new BundleFormatError(NOT_A_BUNDLE);
  }
  if (!isRecord(data) || !BUNDLE_FORMATS.includes(data.format as BundleFormat)) throw new BundleFormatError(NOT_A_BUNDLE);
  if (!Array.isArray(data.charts)) throw new BundleFormatError(NOT_A_BUNDLE);

  const charts = data.charts.map(parseChart);
  const ids = new Set<string>();
  for (const c of charts) {
    if (ids.has(c.id)) throw new BundleFormatError(`Two charts share the id ${c.id}`);
    ids.add(c.id);
  }

  if (data.setlists !== undefined && !Array.isArray(data.setlists)) throw new BundleFormatError(NOT_A_BUNDLE);
  const setlists = (data.setlists ?? []).map(parseSetlist);
  const paths = new Set<string>();
  for (const s of setlists) {
    if (paths.has(s.path)) throw new BundleFormatError(`Two setlists share the path ${s.path}`);
    paths.add(s.path);
  }

  const exportedBy = stringFields(data.exportedBy, ['publisher', 'displayName'] as const);
  const lilypond = parseLilypond(data.lilypond);
  const release = parseRelease(data.release);
  return {
    format: data.format as BundleFormat,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    ...(exportedBy ? { exportedBy } : {}),
    ...(release ? { release } : {}),
    ...(lilypond ? { lilypond } : {}),
    charts,
    setlists,
  };
}
