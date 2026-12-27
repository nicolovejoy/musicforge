import type { PageRange } from '../types/chartRef';
import { looseTitleKey } from './importGuessLogic';
import { PAGE_KEY_CHOICES, pageKeyChoice } from './pdfDetailsLogic';

/** One bookmark of a PDF's outline. `page` is 1-based; null when its destination could not be resolved. */
export interface OutlineNode {
  title: string;
  page: number | null;
  children: OutlineNode[];
}

/** One song of a collection: pages `first` to `last` (1-based, inclusive). `pageKey` is a PAGE_KEY_CHOICES entry or ''. */
export interface OutlineEntry {
  title: string;
  first: number;
  last: number;
  pageKey: string;
}

/** A PDF with fewer entries than this is not offered as a collection. */
export const COLLECTION_MIN_ENTRIES = 2;

const KEY_AT_END = /^(.*\S)\s+-\s+([A-G])(b|s|#)?(m)?$/;

/** A key written at the end of a bookmark ("Autumn Leaves - Gm") split off the title. Anything else is returned unchanged. */
export function splitBookmarkKey(title: string): { title: string; pageKey: string } {
  const m = KEY_AT_END.exec(title);
  if (!m) return { title, pageKey: '' };
  const accidental = m[3] === 'b' ? 'f' : m[3] ? 's' : '';
  const pageKey = pageKeyChoice(`${m[2].toLowerCase()}${accidental}${m[4] ?? ''}`);
  if (!PAGE_KEY_CHOICES.includes(pageKey)) return { title, pageKey: '' };
  return { title: m[1], pageKey };
}

function collectLeaves(nodes: readonly OutlineNode[], out: OutlineNode[]): void {
  for (const node of nodes) {
    if (node.children.length > 0) collectLeaves(node.children, out);
    else out.push(node);
  }
}

/**
 * The pages each start owns: up to the page before the next start, the last one to the end of the PDF.
 * `starts` ascend; two starts on one page give the first that page alone and the second the run on.
 */
export function rangesFromStarts(starts: readonly number[], numPages: number): PageRange[] {
  return starts.map((first, i): PageRange => {
    const next = starts[i + 1];
    const last = next === undefined ? numPages : next > first ? next - 1 : first;
    return { first, last };
  });
}

const CONTENTS_TITLES = new Set(['table of contents', 'contents', 'index']);

/** A bookmark that names the book's own contents, not a song. The whole title, any case, after whitespace is collapsed. */
export function isContentsBookmark(title: string): boolean {
  return CONTENTS_TITLES.has(title.replace(/\s+/g, ' ').trim().toLowerCase());
}

/** The songs of an outline: its leaves in page order, each running to the page before the next one starts. */
export function entriesFromOutline(
  nodes: readonly OutlineNode[],
  numPages: number,
): { entries: OutlineEntry[]; dropped: number } {
  const leaves: OutlineNode[] = [];
  collectLeaves(nodes, leaves);

  const kept: { title: string; full: string; first: number; pageKey: string; contents: boolean }[] = [];
  let dropped = 0;
  for (const leaf of leaves) {
    const title = leaf.title.replace(/\s+/g, ' ').trim();
    const contents = isContentsBookmark(title);
    if (leaf.page === null || !Number.isInteger(leaf.page) || leaf.page < 1 || leaf.page > numPages || !title) {
      if (!contents) dropped += 1;
      continue;
    }
    kept.push({ ...splitBookmarkKey(title), full: title, first: leaf.page, contents });
  }
  // Array.prototype.sort is stable: a tie keeps outline order.
  kept.sort((a, b) => a.first - b.first);

  // Two songs that would shorten to one title keep their keys in their titles ("Devil in Disguise - E", "... - G").
  const shortened = new Map<string, number>();
  for (const k of kept) {
    if (k.contents) continue;
    const id = looseTitleKey(k.title);
    shortened.set(id, (shortened.get(id) ?? 0) + 1);
  }
  for (const k of kept) {
    if (!k.contents && k.pageKey && (shortened.get(looseTitleKey(k.title)) ?? 0) > 1) k.title = k.full;
  }

  const ranges = rangesFromStarts(kept.map((k) => k.first), numPages);
  // A contents bookmark ends the song before it, then makes no entry of its own.
  const entries: OutlineEntry[] = [];
  kept.forEach((k, i) => {
    if (k.contents) return;
    entries.push({ title: k.title, first: ranges[i].first, last: ranges[i].last, pageKey: k.pageKey });
  });
  return { entries, dropped };
}

/** Whether a PDF of `numPages` pages with this outline is offered as a collection: at least COLLECTION_MIN_ENTRIES songs. */
export function holdsManySongs(nodes: readonly OutlineNode[] | null | undefined, numPages: number | null): boolean {
  if (!nodes || numPages === null) return false;
  return entriesFromOutline(nodes, numPages).entries.length >= COLLECTION_MIN_ENTRIES;
}
