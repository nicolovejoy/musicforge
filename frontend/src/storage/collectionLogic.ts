import { isWrittenFor } from '@/types/catalog';
import { titleGroupKey } from '@/utils/importGuessLogic';
import type { CollectionEntry, StoredCollection } from './driveTypes';

/** The contents file of a PDF with many songs: the JSON that lists its songs as page ranges. */
export const CONTENTS_FORMAT = 'musicforge.pdfContents';
export const CONTENTS_VERSION = 1;

type Contents = Pick<StoredCollection, 'sha256' | 'pages' | 'entries' | 'nextEntry'>;

export function serializeContents(c: Contents): string {
  return JSON.stringify({
    format: CONTENTS_FORMAT,
    version: CONTENTS_VERSION,
    ...(c.sha256 ? { pdfSha256: c.sha256 } : {}),
    ...(c.pages ? { pages: c.pages } : {}),
    nextEntry: c.nextEntry,
    entries: c.entries,
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

/** The number in an `eN` id, else 0. */
function idNumber(id: unknown): number {
  const m = typeof id === 'string' ? /^e(\d+)$/.exec(id) : null;
  return m ? Number(m[1]) : 0;
}

function readEntry(raw: unknown, seen: ReadonlySet<string>): CollectionEntry | null {
  if (!isRecord(raw)) return null;
  const id = nonEmpty(raw.id);
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!id || seen.has(id) || !title) return null;
  if (!isPositiveInt(raw.first) || !isPositiveInt(raw.last) || raw.first > raw.last) return null;
  const chartId = nonEmpty(raw.chartId);
  const composer = nonEmpty(raw.composer);
  const key = nonEmpty(raw.key);
  return {
    id, title, first: raw.first, last: raw.last,
    ...(chartId ? { chartId } : {}),
    ...(composer ? { composer } : {}),
    ...(key ? { key } : {}),
    ...(isWrittenFor(raw.writtenFor) ? { writtenFor: raw.writtenFor } : {}),
  };
}

/**
 * A contents file read back. Null for text that is not this format at this
 * version. An entry that cannot be a song is dropped (the rest are kept); a
 * `writtenFor` outside the known four is dropped from its entry alone.
 * `nextEntry` never sits at or below any `eN` id in the file, a dropped
 * entry's included, so an id is not handed out twice.
 */
export function parseContents(text: string): Contents | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isRecord(raw) || raw.format !== CONTENTS_FORMAT || raw.version !== CONTENTS_VERSION) return null;

  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const entries: CollectionEntry[] = [];
  const seen = new Set<string>();
  let highest = 0;
  for (const item of rawEntries) {
    if (isRecord(item)) highest = Math.max(highest, idNumber(item.id));
    const entry = readEntry(item, seen);
    if (!entry) continue;
    seen.add(entry.id);
    entries.push(entry);
  }

  const stated = isPositiveInt(raw.nextEntry) ? raw.nextEntry : 0;
  const sha256 = nonEmpty(raw.pdfSha256);
  return {
    ...(sha256 ? { sha256 } : {}),
    ...(isPositiveInt(raw.pages) ? { pages: raw.pages } : {}),
    entries,
    nextEntry: Math.max(stated, highest + 1),
  };
}

/** `count` new entry ids from `nextEntry` on, and the `nextEntry` after them. */
export function entryIds(nextEntry: number, count: number): { ids: string[]; nextEntry: number } {
  return {
    ids: Array.from({ length: count }, (_, i) => `e${nextEntry + i}`),
    nextEntry: nextEntry + count,
  };
}

/**
 * The entry that would be the same song as `song`: another entry (not `song.id`)
 * on the same pages whose title Browse groups with `song`'s (titleGroupKey).
 * The import list and Edit details refuse it. Since 2026-12-07 the two would
 * have their own song ids (the entry id is in the id), but everything that
 * finds a song without that id still could not tell them apart: they are one
 * Browse row whose two versions read the same line, a plain song id written
 * before then (a setlist line, a pin, an address) names both, and another
 * reader's copy of the PDF is matched by bytes, pages and title.
 */
export function sameSongOnPages<E extends { id?: string; title: string; first: number; last: number }>(
  entries: readonly E[], song: { id?: string; title: string; first: number; last: number },
): E | undefined {
  const key = titleGroupKey(song.title);
  return entries.find((e) => (song.id === undefined || e.id !== song.id)
    && e.first === song.first && e.last === song.last && titleGroupKey(e.title) === key);
}
