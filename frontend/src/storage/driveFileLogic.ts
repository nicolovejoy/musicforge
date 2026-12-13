import { isWrittenFor } from '@/types/catalog';
import {
  FOLDER_MIME, MF_FOLDER_NAME,
  type ChartIdentity, type DriveFileMeta, type PdfDetails, type StoredChart, type StoredCollection, type StoredDraft, type StoredFormat, type StoredKind, type StoredCatalogStatus,
  type StoredSource,
} from './driveTypes';

function q(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function rootFolderQuery(): string {
  return `name = '${q(MF_FOLDER_NAME)}' and mimeType = '${FOLDER_MIME}' and appProperties has { key='mfRoot' and value='1' } and trashed = false`;
}

/**
 * Charts or drafts in one root — or, since #556, across every root the account
 * turned out to have, so a stray second MusicForge folder can never hide a
 * chart. A single id keeps the original one-clause spelling.
 */
export function kindQuery(folderIds: string | readonly string[], kind: StoredKind): string {
  return `${parentsClause(folderIds)} and appProperties has { key='mfKind' and value='${kind}' } and trashed = false`;
}

function parentsClause(folderIds: string | readonly string[]): string {
  const ids = typeof folderIds === 'string' ? [folderIds] : folderIds;
  const clauses = ids.map((id) => `'${q(id)}' in parents`);
  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' or ')})`;
}

/**
 * A score's source: the MusicXML file a score was imported from, kept beside
 * it (MusicXML import, 2026-12-04). Tagged `mfKind: 'source'`, so neither
 * `kindQuery(…, 'chart')` nor `metaToChart` ever takes it for a chart.
 * `mfSourceOf` is the score's Drive file id, `mfSha256` the hash of the
 * source's bytes as picked.
 */
export function sourceAppProperties(sourceOf: string, sha256: string): Record<string, string> {
  return { mfKind: 'source', mfSourceOf: sourceOf, mfSha256: sha256 };
}

/** Every source across the roots, or with `sourceOf` the sources of one score. */
export function sourceQuery(folderIds: readonly string[], sourceOf?: string): string {
  const of = sourceOf === undefined ? '' : ` and appProperties has { key='mfSourceOf' and value='${q(sourceOf)}' }`;
  return `${parentsClause(folderIds)} and appProperties has { key='mfKind' and value='source' }${of} and trashed = false`;
}

export function metaToSource(meta: DriveFileMeta): StoredSource | null {
  const p = meta.appProperties ?? {};
  if (p.mfKind !== 'source' || !p.mfSourceOf || !p.mfSha256) return null;
  return { id: meta.id, fileName: meta.name, sourceOf: p.mfSourceOf, sha256: p.mfSha256, createdAt: meta.createdTime ?? '' };
}

/** The MIME type a source is uploaded as, by the picked file's extension. */
export function sourceMimeType(fileName: string): string {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1].toLowerCase();
  if (ext === 'mxl') return 'application/vnd.recordare.musicxml';
  if (ext === 'musicxml') return 'application/vnd.recordare.musicxml+xml';
  if (ext === 'xml') return 'application/xml';
  return 'application/octet-stream';
}

const FORMATS: ReadonlySet<string> = new Set(['barstock', 'pdf-upload', 'lilypond']);

function stripExt(name: string): string {
  return name.replace(/\.draft\.chart$|\.chart$|\.pdf$|\.ly$/i, '');
}

export function metaToChart(meta: DriveFileMeta): StoredChart | null {
  const p = meta.appProperties ?? {};
  if (p.mfKind !== 'chart' || !FORMATS.has(p.mfFormat ?? '')) return null;
  return {
    id: meta.id,
    title: p.mfTitle || stripExt(meta.name),
    format: p.mfFormat as StoredFormat,
    ...(p.mfChartId ? { chartId: p.mfChartId } : {}),
    ...(p.mfSha256 ? { sha256: p.mfSha256 } : {}),
    ...(p.mfDefaultKey ? { defaultKey: p.mfDefaultKey } : {}),
    ...(p.mfComposer ? { composer: p.mfComposer } : {}),
    ...(isWrittenFor(p.mfWrittenFor) ? { writtenFor: p.mfWrittenFor } : {}),
    ...(p.mfPages && /^[1-9]\d*$/.test(p.mfPages) ? { pages: Number(p.mfPages) } : {}),
    updatedAt: meta.modifiedTime ?? '',
    createdAt: meta.createdTime ?? '',
  };
}

export function metaToDraft(meta: DriveFileMeta): StoredDraft | null {
  const p = meta.appProperties ?? {};
  if (p.mfKind !== 'draft') return null;
  return {
    id: meta.id,
    title: p.mfTitle || stripExt(meta.name),
    content: '',
    catalogStatus: p.mfCatalogStatus === 'saved' ? 'saved' : 'draft',
    ...(p.mfChartId ? { savedChartFileId: p.mfChartId } : {}),
    updatedAt: meta.modifiedTime ?? '',
    createdAt: meta.createdTime ?? '',
  };
}

function safeName(title: string): string {
  return title.replace(/[\\/]/g, '-').trim() || 'Untitled';
}

const EXT: Record<StoredFormat, string> = { barstock: 'chart', 'pdf-upload': 'pdf', lilypond: 'ly' };

export function chartFileName(title: string, format: StoredFormat): string {
  return `${safeName(title)}.${EXT[format]}`;
}

export function draftFileName(title: string): string {
  return `${safeName(title)}.draft.chart`;
}

/**
 * A chart's Drive appProperties. `identity` (bundle redesign) adds the
 * canonical `publisher/song-id` and content hash as `mfChartId`/`mfSha256`;
 * on a draft `mfChartId` means something else (`savedChartFileId`, the Drive
 * id of the chart it was saved to), but the two kinds never share a file.
 * `defaultKey` (#682) is a LilyPond chart's own key as `mfDefaultKey`, so a
 * listing knows it without downloading the Core.
 */
/** Drive caps each appProperty at 124 bytes, key + value together. */
const APP_PROPERTY_MAX_BYTES = 124;

/**
 * `value` cut to fit the 124-byte cap with `key`, on a code-point boundary, so
 * no write of that appProperty can be refused by Drive. The file name keeps
 * the full title; only the appProperty is shortened.
 */
export function fitAppPropertyValue(key: string, value: string): string {
  const enc = new TextEncoder();
  const max = APP_PROPERTY_MAX_BYTES - enc.encode(key).length;
  if (enc.encode(value).length <= max) return value;
  let out = '';
  let bytes = 0;
  for (const cp of value) { // iterates code points, never half a surrogate pair
    const n = enc.encode(cp).length;
    if (bytes + n > max) break;
    out += cp;
    bytes += n;
  }
  return out;
}

export function chartAppProperties(
  title: string, format: StoredFormat, identity?: ChartIdentity & { defaultKey?: string },
): Record<string, string> {
  return {
    mfKind: 'chart', mfFormat: format, mfTitle: fitAppPropertyValue('mfTitle', title),
    ...(identity?.chartId ? { mfChartId: identity.chartId } : {}),
    ...(identity?.sha256 ? { mfSha256: identity.sha256 } : {}),
    ...(identity?.defaultKey ? { mfDefaultKey: identity.defaultKey } : {}),
  };
}

/**
 * The three detail tags of an uploaded PDF for an update: a value, or null to
 * delete the tag (Drive merges appProperties, so an absent detail must be
 * named). The composer is trimmed and fitted; empty is null. The key is
 * `mfDefaultKey`, the tag a chart's own key already lives in.
 */
export function pdfDetailsProperties(d: PdfDetails): { mfComposer: string | null; mfDefaultKey: string | null; mfWrittenFor: string | null } {
  const composer = d.composer?.trim();
  return {
    mfComposer: composer ? fitAppPropertyValue('mfComposer', composer) : null,
    mfDefaultKey: d.key || null,
    mfWrittenFor: d.writtenFor || null,
  };
}

/**
 * A new PDF upload's tags: the base chart tags with the chart id, hash and key,
 * plus the non-null detail tags and `mfPages` when `pages` is a positive integer.
 */
export function pdfUploadAppProperties(
  title: string, input: PdfDetails & { sha256?: string; pages?: number }, chartId?: string,
): Record<string, string> {
  const details = pdfDetailsProperties(input);
  return {
    ...chartAppProperties(title, 'pdf-upload', { chartId, sha256: input.sha256, defaultKey: input.key }),
    ...(details.mfComposer ? { mfComposer: details.mfComposer } : {}),
    ...(details.mfWrittenFor ? { mfWrittenFor: details.mfWrittenFor } : {}),
    ...(Number.isInteger(input.pages) && input.pages! > 0 ? { mfPages: String(input.pages) } : {}),
  };
}

/**
 * The tags of a PDF with many songs: `mfKind: 'collection'`, so `metaToChart`
 * and `kindQuery(…, 'chart')` never list it as a chart. `mfFormat` is
 * `pdf-upload`, the format of its bytes.
 */
export function collectionAppProperties(title: string, input: { sha256?: string; pages?: number }): Record<string, string> {
  return {
    mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle: fitAppPropertyValue('mfTitle', title),
    ...(input.sha256 ? { mfSha256: input.sha256 } : {}),
    ...(Number.isInteger(input.pages) && input.pages! > 0 ? { mfPages: String(input.pages) } : {}),
  };
}

/**
 * The patch that turns an uploaded one-chart PDF into a PDF with many songs, in
 * place: `mfKind: 'collection'`, the chart-only tags deleted (null; Drive merges
 * appProperties), and `mfPages` when `pages` is a positive integer. `mfTitle`,
 * `mfFormat` and `mfSha256` are not named, so Drive keeps them.
 */
export function splitAppProperties(pages?: number): Record<string, string | null> {
  return {
    mfKind: 'collection', mfChartId: null, mfDefaultKey: null, mfComposer: null, mfWrittenFor: null,
    ...(Number.isInteger(pages) && pages! > 0 ? { mfPages: String(pages) } : {}),
  };
}

/** The tags of the contents file beside a PDF with many songs; `mfCollectionOf` is that PDF's Drive file id. */
export function contentsAppProperties(collectionId: string): Record<string, string> {
  return { mfKind: 'collectionContents', mfCollectionOf: collectionId };
}

export function contentsFileName(title: string): string {
  return `${safeName(title)}.contents.json`;
}

/** A PDF with many songs, minus what lives in its contents file; null for any other file. */
export function metaToCollectionHead(meta: DriveFileMeta): Omit<StoredCollection, 'contentsId' | 'entries' | 'nextEntry'> | null {
  const p = meta.appProperties ?? {};
  if (p.mfKind !== 'collection') return null;
  return {
    id: meta.id,
    title: p.mfTitle || stripExt(meta.name),
    ...(p.mfSha256 ? { sha256: p.mfSha256 } : {}),
    ...(p.mfPages && /^[1-9]\d*$/.test(p.mfPages) ? { pages: Number(p.mfPages) } : {}),
    updatedAt: meta.modifiedTime ?? '',
    createdAt: meta.createdTime ?? '',
  };
}

/** A contents file and the PDF it belongs to; null for any other file. */
export function contentsOf(meta: DriveFileMeta): { id: string; collectionId: string; updatedAt: string } | null {
  const p = meta.appProperties ?? {};
  if (p.mfKind !== 'collectionContents' || !p.mfCollectionOf) return null;
  return { id: meta.id, collectionId: p.mfCollectionOf, updatedAt: meta.modifiedTime ?? '' };
}

export function draftAppProperties(title: string, status: StoredCatalogStatus): Record<string, string> {
  return { mfKind: 'draft', mfFormat: 'barstock', mfTitle: fitAppPropertyValue('mfTitle', title), mfCatalogStatus: status };
}

/** Drive "multipart/related" upload body. `boundary` is injectable for tests. */
export function buildMultipart(
  metadata: Record<string, unknown>,
  content: string | Blob,
  contentType: string,
  boundary: string = `mf-${Math.random().toString(36).slice(2)}`,
): { body: Blob | string; contentType: string } {
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const body = typeof content === 'string' ? head + content + tail : new Blob([head, content, tail]);
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}
