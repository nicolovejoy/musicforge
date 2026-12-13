import type { PageRange } from '../types/chartRef';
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

/** The songs of an outline: its leaves in page order, each running to the page before the next one starts. */
export function entriesFromOutline(
  nodes: readonly OutlineNode[],
  numPages: number,
): { entries: OutlineEntry[]; dropped: number } {
  const leaves: OutlineNode[] = [];
  collectLeaves(nodes, leaves);

  const kept: { title: string; first: number; pageKey: string }[] = [];
  let dropped = 0;
  for (const leaf of leaves) {
    const title = leaf.title.replace(/\s+/g, ' ').trim();
    if (leaf.page === null || !Number.isInteger(leaf.page) || leaf.page < 1 || leaf.page > numPages || !title) {
      dropped += 1;
      continue;
    }
    kept.push({ ...splitBookmarkKey(title), first: leaf.page });
  }
  // Array.prototype.sort is stable: a tie keeps outline order.
  kept.sort((a, b) => a.first - b.first);

  const ranges = rangesFromStarts(kept.map((k) => k.first), numPages);
  const entries = kept.map((k, i): OutlineEntry => ({
    title: k.title, first: ranges[i].first, last: ranges[i].last, pageKey: k.pageKey,
  }));
  return { entries, dropped };
}

/** Whether a PDF of `numPages` pages with this outline is offered as a collection: at least COLLECTION_MIN_ENTRIES songs. */
export function holdsManySongs(nodes: readonly OutlineNode[] | null | undefined, numPages: number | null): boolean {
  if (!nodes || numPages === null) return false;
  return entriesFromOutline(nodes, numPages).entries.length >= COLLECTION_MIN_ENTRIES;
}
