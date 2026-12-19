// Where the songs of a PDF start, guessed from each page's top-quarter text. Pure: the reader
// (services/pdfSongStartsReading.ts) reduces every page to a small summary, and the guess is made over the summaries.
import {
  guessTitle,
  isJunkText,
  isJunkTitle,
  pageLines,
  MUSIC_FONT_RE,
  THREE_LETTERS_RE,
  type FirstPageText,
  type PageLine,
} from './pageTextGuessLogic';

/** What one page keeps for the guesser: small whatever the page holds. Index i of a list is page i + 1. */
export interface PageTitleSummary {
  /** A run with a letter. */
  hasText: boolean;
  /** Points. */
  width: number;
  /** Lines whose baseline is in the top quarter: the MAX_TOP_LINES largest, and any marker line ("(continued)", "Page 2"). */
  topLines: readonly PageLine[];
  /** Word runs: size rounded to 0.5, characters. */
  wordSizes: readonly (readonly [size: number, chars: number])[];
}

export interface SongStartGuess {
  page: number;
  title: string;
}

export const MAX_TOP_LINES = 24;
export const MAX_LINE_CHARS = 120;
/** Of the document's usual title size: a smaller "title" is a sub-heading. */
const TITLE_SIZE_FLOOR = 0.75;
const MAX_TITLE_CHARS = 80;
const MAX_TITLE_WORDS = 12;
/** Of the body size, as guessTitle takes a title to be. */
const TITLE_SIZED = 1.15;
const BARE_BY_RE = /^by\s+\S/i;
const RUNNING_HEADER_MIN_PAGES = 3;
/** Under this many other titles on its pages, a line repeated on one run of pages is that song's own title. */
const RUN_HEADER_MIN_OTHER_TITLES = 2;
const BOOK_NUMBERING_MIN_PAGES = 3;
const BOOK_NUMBERING_SHARE = 0.6;

/** A whole line that only says the song goes on: "(continued)", "cont.", "cont'd". */
const WORD_MARKER_RE = /^\(?\s*cont(?:inued|'d|\.)?\s*\)?$/i;
/** A whole line that words a page number: "Page 2", "p. 2", "Page 2 of 3", "2 of 3". Never a bare number: on a
 *  chart a lone "2" or "3" is as likely a time signature's digit, a tuplet, a bar number or a volta. */
const NUMERIC_MARKER_RE =
  /^[-–—(]?\s*(?:(?:page|pg\.?|p\.?)\s*(\d{1,3})(?:\s*(?:of|\/)\s*\d{1,3})?|(\d{1,3})\s*of\s*\d{1,3})\s*[-–—).]?$/i;
/** What a repeated title may carry at its end on a later page: "Wave 2", "Wave (page 2)", "Wave, cont.". */
const TRAILING_MARKER_RE = /[\s,:;–—-]*\(?\s*(?:(?:page|pg\.?|p\.?)\s*\d{1,2}|\d{1,2}|cont(?:inued|'d|\.)?)\s*\)?\s*$/i;

function roundHalf(size: number): number {
  return Math.round(size * 2) / 2;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Lower case, every run of characters that are not letters or digits turned into one space, trimmed. */
export function normTitle(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function summarizePage(text: FirstPageText | null): PageTitleSummary {
  if (!text) return { hasText: false, width: 0, topLines: [], wordSizes: [] };
  const quarter = text.height / 4;
  let topLines = pageLines(text.items).filter((l) => l.top < quarter);
  if (topLines.length > MAX_TOP_LINES) {
    // The largest lines, and every marker line however small: a "(continued)" must not be lost on a dense page.
    const markers = topLines.filter((l) => isStandaloneMarker(l.text));
    const keep = new Set(
      topLines
        .filter((l) => !markers.includes(l))
        .map((line, index) => ({ line, index }))
        .sort((a, b) => b.line.size - a.line.size || a.index - b.index)
        .slice(0, MAX_TOP_LINES)
        .map((entry) => entry.line),
    );
    topLines = topLines.filter((l) => keep.has(l) || markers.includes(l));
  }
  const sizes = new Map<number, number>();
  for (const item of text.items) {
    if (MUSIC_FONT_RE.test(item.str) || !THREE_LETTERS_RE.test(item.str)) continue;
    const size = roundHalf(item.size);
    sizes.set(size, (sizes.get(size) ?? 0) + item.str.length);
  }
  return {
    hasText: text.items.some((i) => /\p{L}/u.test(i.str)),
    width: text.width,
    topLines: topLines.map((l) => (l.text.length > MAX_LINE_CHARS ? { ...l, text: l.text.slice(0, MAX_LINE_CHARS) } : l)),
    wordSizes: [...sizes].sort((a, b) => a[0] - b[0]),
  };
}

/** The size most of the document's words are set in: the character-weighted median over every page's word runs. */
export function bodyTextSize(pages: readonly PageTitleSummary[]): number | null {
  const sizes = new Map<number, number>();
  let total = 0;
  for (const page of pages) {
    for (const [size, chars] of page.wordSizes) {
      sizes.set(size, (sizes.get(size) ?? 0) + chars);
      total += chars;
    }
  }
  if (total === 0) return null;
  let seen = 0;
  for (const [size, chars] of [...sizes].sort((a, b) => a[0] - b[0])) {
    seen += chars;
    if (seen * 2 >= total) return size;
  }
  return null;
}

/** The most common value; a tie takes the larger. */
function mostCommon(values: readonly number[]): { value: number; count: number } | null {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: number; count: number } | null = null;
  for (const [value, count] of counts) {
    if (!best || count > best.count || (count === best.count && value > best.value)) best = { value, count };
  }
  return best;
}

/** The number of the page's first line that words a page number, or null. */
function numericMarker(page: PageTitleSummary): number | null {
  for (const line of page.topLines) {
    const m = NUMERIC_MARKER_RE.exec(line.text.trim());
    if (m) return Number(m[1] ?? m[2]);
  }
  return null;
}

function hasWordMarker(page: PageTitleSummary): boolean {
  return page.topLines.some((l) => WORD_MARKER_RE.test(l.text.trim()));
}

function isStandaloneMarker(text: string): boolean {
  const t = text.trim();
  return WORD_MARKER_RE.test(t) || NUMERIC_MARKER_RE.test(t);
}

/** A line no title can be. A title-sized line that starts "By " is a title ("By Myself"), not a credit; a small
 *  "by Cole Porter" and any worded credit ("Music by …") stay junk. */
function isJunkLine(line: PageLine, text: string, body: number): boolean {
  if (!isJunkTitle(text)) return false;
  return !(line.size >= TITLE_SIZED * body && BARE_BY_RE.test(text) && !isJunkText(text));
}

function canBeTitle(line: PageLine, body: number): boolean {
  const text = collapse(line.text);
  return (
    !isJunkLine(line, text, body) &&
    !isStandaloneMarker(text) &&
    text.length <= MAX_TITLE_CHARS &&
    text.split(' ').length <= MAX_TITLE_WORDS
  );
}

/**
 * Lines printed at the top of most pages (a book's name, a band's name), normalised: on at least
 * RUNNING_HEADER_MIN_PAGES pages and on more than half of the pages that have text. Such a line is no song's title.
 * A line on one unbroken run of pages that is not every text page may be a long song's title repeated on its own
 * pages, or a header that the cover or the last pages lack. What tells them apart is the other title-sized lines on
 * those pages: a header's pages carry the songs' titles, a song's pages carry at most one (a book's name over it).
 * The limit that leaves: a header over pages with no title-sized line of their own is read as a title.
 */
function runningHeaders(pages: readonly PageTitleSummary[], body: number): ReadonlySet<string> {
  // Per line: the text pages that carry it, each as its place among the text pages, and as its index in `pages`.
  const seen = new Map<string, { places: number[]; indexes: number[] }>();
  let textPages = 0;
  pages.forEach((page, index) => {
    if (!page.hasText) return;
    textPages += 1;
    for (const norm of new Set(page.topLines.map((l) => normTitle(l.text)))) {
      if (norm === '') continue;
      const entry = seen.get(norm) ?? { places: [], indexes: [] };
      entry.places.push(textPages);
      entry.indexes.push(index);
      seen.set(norm, entry);
    }
  });
  const headers = new Set<string>();
  for (const [norm, { places, indexes }] of seen) {
    const count = places.length;
    if (count < RUNNING_HEADER_MIN_PAGES || count * 2 <= textPages) continue;
    const unbroken = places[count - 1] - places[0] + 1 === count;
    if (unbroken && count < textPages) {
      const others = new Set<string>();
      for (const index of indexes) {
        for (const line of pages[index].topLines) {
          const other = normTitle(line.text);
          if (other !== '' && other !== norm && line.size >= TITLE_SIZED * body && canBeTitle(line, body)) others.add(other);
        }
      }
      // A song's own title repeated on its pages.
      if (others.size < RUN_HEADER_MIN_OTHER_TITLES) continue;
    }
    headers.add(norm);
  }
  return headers;
}

/**
 * The pages where a song starts, with the title printed there. A page starts a song when its top quarter has a
 * title-sized line, unless that title is the current song's (as printed, or with a "2", "page 2" or "cont." after it),
 * the page says "continued", or a "Page 2" on it is the page's place in the current song. A book that prints
 * "Page N" on its pages is not saying so, and a bare number never is. Fewer than two starts gives none: a PDF with
 * one title is one chart.
 */
export function guessSongStarts(pages: readonly PageTitleSummary[]): SongStartGuess[] {
  const body = bodyTextSize(pages);
  if (body === null) return [];

  const headers = runningHeaders(pages, body);
  const found = pages.map((page) => {
    const candidates = page.topLines.filter((l) => canBeTitle(l, body) && !headers.has(normTitle(l.text)));
    // Already filtered: guessTitle's own junk test would take "By Myself" for a credit.
    return guessTitle(candidates, body, page.width, () => false)?.line;
  });
  const usual = mostCommon(found.flatMap((line) => (line ? [roundHalf(line.size)] : [])));
  if (!usual) return [];
  const titles = found.map((line) => (line && line.size >= TITLE_SIZE_FLOOR * usual.value ? collapse(line.text) : null));

  // A book's own "Page N" lines run with the pages (most at one offset from the page's place in the file).
  const numbers = pages.map(numericMarker);
  const offsets = numbers.flatMap((n, i) => (n === null ? [] : [n - (i + 1)]));
  const commonOffset = mostCommon(offsets);
  const bookNumbering =
    offsets.length >= BOOK_NUMBERING_MIN_PAGES &&
    commonOffset !== null &&
    commonOffset.count >= BOOK_NUMBERING_SHARE * offsets.length;

  const starts: SongStartGuess[] = [];
  let current: { page: number; norm: string } | null = null;
  pages.forEach((page, i) => {
    const title = titles[i];
    if (!title) return;
    const pageNumber = i + 1;
    const norm = normTitle(title);
    if (current) {
      if (norm === current.norm) return;
      if (normTitle(title.replace(TRAILING_MARKER_RE, '')) === current.norm) return;
    }
    if (hasWordMarker(page)) return;
    const n = numbers[i];
    if (!bookNumbering && current && n !== null && n >= 2 && n === pageNumber - current.page + 1) return;
    starts.push({ page: pageNumber, title });
    current = { page: pageNumber, norm };
  });
  return starts.length < 2 ? [] : starts;
}
