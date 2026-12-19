import type { PageLine } from './pageTextGuessLogic';
import { THREE_LETTERS_RE } from './pageTextGuessLogic';
import type { PageTitleSummary, SongStartGuess } from './songStartGuessLogic';
import { normTitle } from './songStartGuessLogic';

export interface TocEntry {
  name: string;
  printedPage: number;
}

/** 1-based pages of the table itself. */
export interface PrintedToc {
  entries: TocEntry[];
  firstPage: number;
  lastPage: number;
}

/** The table starts on one of these pages. */
export const TOC_SEARCH_PAGES = 12;
/** Pages whose full lines the reader keeps; the table ends within them. */
export const TOC_KEEP_PAGES = 24;
/** Parsed rows for a page to count as a table page. */
export const TOC_MIN_ROWS = 5;
/** Of a page's rows holding three letters, the share that must parse. */
export const TOC_ROW_SHARE = 0.5;

/** The printed numbers may sit this many pages either side of the PDF's own. */
export const TOC_MAX_OFFSET = 30;
/** Entries a page must name, at the best offset, for the table to be trusted. */
export const TOC_MIN_CONFIRMED = 5;
/** Of the entries whose page was read at that offset, the share that must name their page. */
export const TOC_CONFIRMED_SHARE = 0.6;

/** A row longer than this is no entry; the row pattern is quadratic on a very long run of leader marks. */
export const TOC_MAX_ROW_CHARS = 300;

const MIN_NAME_CHARS = 3;
const SAME_BASELINE = 0.3;
const MIN_LEADER_MARKS = 3;
/** An ellipsis character is the whole leader of "Name … 45", so it counts as three marks. */
const ELLIPSIS_MARKS = 3;
const ROW_RE = /^(?:\d+\.\s+)?(.+?)\s*((?:[.·…]\s*)+)(\d{1,4})$/u;
/** A leader run inside a name: an ellipsis, or three marks with optional spaces between. */
const LEADER_IN_NAME_RE = /…|[.·]\s*[.·]\s*[.·]/u;
const OWN_NAMES = new Set(['table of contents', 'contents', 'index']);

/** Lines on one baseline (|top difference| <= 0.3 x the larger size) joined left to right with one space; rows top down. */
export function tocRows(lines: readonly PageLine[]): string[] {
  const sorted = [...lines].sort((a, b) => a.top - b.top || a.x - b.x);
  const groups: PageLine[][] = [];
  let refTop = 0;
  let groupSize = 0;
  for (const l of sorted) {
    const current = groups[groups.length - 1];
    if (current && Math.abs(l.top - refTop) <= SAME_BASELINE * Math.max(l.size, groupSize)) {
      current.push(l);
      groupSize = Math.max(groupSize, l.size);
    } else {
      groups.push([l]);
      refTop = l.top;
      groupSize = l.size;
    }
  }
  return groups.map((g) => [...g].sort((a, b) => a.x - b.x).map((l) => l.text).join(' '));
}

/** "12. Name . . . . 45", "Name......45", "Name … 45": optional item number, name, three or more leader marks
 *  (. · …, spaces between allowed), a page number of 1 to 4 digits ending the row. Null for anything else,
 *  including a name that itself holds a leader run (a two-column row "Alpha . . . 5 Bravo . . . 7") and a row
 *  longer than TOC_MAX_ROW_CHARS (trimmed). */
export function parseTocRow(row: string): TocEntry | null {
  const trimmed = row.trim();
  if (trimmed.length > TOC_MAX_ROW_CHARS) return null;
  const m = ROW_RE.exec(trimmed);
  if (!m) return null;
  const name = m[1].replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(name) || LEADER_IN_NAME_RE.test(name)) return null;
  const marks = [...m[2]].reduce((n, c) => n + (c === '…' ? ELLIPSIS_MARKS : /[.·]/u.test(c) ? 1 : 0), 0);
  if (marks < MIN_LEADER_MARKS) return null;
  return { name, printedPage: Number(m[3]) };
}

/** The entries of one page, and whether it is a table page (`minRows`, TOC_MIN_ROWS unless given, and TOC_ROW_SHARE). */
export function tocPage(lines: readonly PageLine[], minRows = TOC_MIN_ROWS): { entries: TocEntry[]; isToc: boolean } {
  const rows = tocRows(lines);
  const entries = rows.map(parseTocRow).filter((e): e is TocEntry => e !== null);
  const wordRows = rows.filter((r) => THREE_LETTERS_RE.test(r)).length;
  return { entries, isToc: entries.length >= minRows && entries.length >= TOC_ROW_SHARE * wordRows };
}

/** `pages[i]` is page i + 1. The table is the first run of consecutive table pages that starts within
 *  TOC_SEARCH_PAGES (TOC_MIN_ROWS on its first page; a following page continues it with one parsed row and
 *  TOC_ROW_SHARE, a table's last page being short); its entries in order. Null when there is none. An entry
 *  naming the table itself ("Table of Contents", "Contents", "Index", compared lower-cased and trimmed) is dropped. */
export function readPrintedToc(pages: readonly (readonly PageLine[])[]): PrintedToc | null {
  const kept = pages.slice(0, TOC_KEEP_PAGES);
  const first = kept.slice(0, TOC_SEARCH_PAGES).findIndex((lines) => tocPage(lines).isToc);
  if (first < 0) return null;
  const run = [tocPage(kept[first])];
  for (let i = first + 1; i < kept.length; i++) {
    const next = tocPage(kept[i], 1);
    if (!next.isToc) break;
    run.push(next);
  }
  const entries = run.flatMap((p) => p.entries).filter((e) => !OWN_NAMES.has(e.name.toLowerCase().trim()));
  return { entries, firstPage: first + 1, lastPage: first + run.length };
}

/** Whether one of the page's top lines is the entry's name or its first words: with both through normTitle, the
 *  line (3 characters or more) equals the name, or the name starts with the line plus a space, or the line starts
 *  with the name plus a space. */
export function pageNamesEntry(page: PageTitleSummary, name: string): boolean {
  const norm = normTitle(name);
  if (norm === '') return false;
  return page.topLines.some((l) => {
    const top = normTitle(l.text);
    return top.length >= MIN_NAME_CHARS && (top === norm || norm.startsWith(`${top} `) || top.startsWith(`${norm} `));
  });
}

/** Offsets by distance from zero, the positive one first: 0, 1, -1, 2, -2 ... */
const OFFSETS: readonly number[] = [0, ...Array.from({ length: TOC_MAX_OFFSET }, (_, i) => [i + 1, -(i + 1)]).flat()];

/** The song starts a printed table gives, or null when the table cannot be trusted. `pages[i]` is page i + 1 (the
 *  pages read; the PDF may have more). For each offset from -TOC_MAX_OFFSET to +TOC_MAX_OFFSET, count the entries
 *  whose page (printedPage + offset) was read, is not one of the table's own pages (a table row cannot confirm itself,
 *  nor count as read) and names the entry (pageNamesEntry). The best count wins, a tie going
 *  to the offset nearest zero, then the positive one. Within a run of adjacent offsets tied at the best count, the
 *  lowest wins, so a song whose second page repeats its title starts on its first. Accepted when the best count is at
 *  least TOC_MIN_CONFIRMED and at least TOC_CONFIRMED_SHARE of the entries whose page at the offset finally chosen was
 *  read. Accepted, every entry (confirmed or not) is returned as { page: printedPage + offset, title: name }, ascending
 *  by page, leaving out a page outside 1..numPages, a page inside the table's own pages, and a second entry on a page
 *  another entry already has (the one the page names stays; when both or neither are named, the first in table
 *  order). Fewer than two starts left is null. */
export function startsFromPrintedToc(
  toc: PrintedToc,
  pages: readonly PageTitleSummary[],
  numPages: number,
): SongStartGuess[] | null {
  const countAt = (offset: number) => {
    let confirmed = 0;
    let readable = 0;
    for (const e of toc.entries) {
      const at = e.printedPage + offset;
      if (at < 1 || at > pages.length || (at >= toc.firstPage && at <= toc.lastPage)) continue;
      readable++;
      if (pageNamesEntry(pages[at - 1], e.name)) confirmed++;
    }
    return { offset, confirmed, readable };
  };

  let best = { offset: 0, confirmed: -1, readable: 0 };
  for (const offset of OFFSETS) {
    const counted = countAt(offset);
    if (counted.confirmed > best.confirmed) best = counted;
  }
  // A second page headed "Name (continued)" confirms too: of adjacent offsets tied at the best count, the lowest.
  while (best.offset - 1 >= -TOC_MAX_OFFSET) {
    const lower = countAt(best.offset - 1);
    if (lower.confirmed !== best.confirmed) break;
    best = lower;
  }
  if (best.confirmed < TOC_MIN_CONFIRMED || best.confirmed / best.readable < TOC_CONFIRMED_SHARE) return null;

  const kept = new Map<number, { title: string; named: boolean }>();
  for (const e of toc.entries) {
    const page = e.printedPage + best.offset;
    if (page < 1 || page > numPages || (page >= toc.firstPage && page <= toc.lastPage)) continue;
    const named = page <= pages.length && pageNamesEntry(pages[page - 1], e.name);
    const held = kept.get(page);
    if (!held || (named && !held.named)) kept.set(page, { title: e.name, named });
  }
  const starts: SongStartGuess[] = [...kept].map(([page, { title }]) => ({ page, title }));
  starts.sort((a, b) => a.page - b.page);
  return starts.length < 2 ? null : starts;
}
