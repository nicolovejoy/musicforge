import { describe, expect, it } from 'vitest';
import type { PageLine } from './pageTextGuessLogic';
import type { PageTitleSummary } from './songStartGuessLogic';
import {
  TOC_CONFIRMED_SHARE,
  TOC_KEEP_PAGES,
  TOC_MAX_OFFSET,
  TOC_MAX_ROW_CHARS,
  TOC_MIN_CONFIRMED,
  TOC_MIN_ROWS,
  TOC_SEARCH_PAGES,
  pageNamesEntry,
  parseTocRow,
  readPrintedToc,
  startsFromPrintedToc,
  tocPage,
  tocRows,
} from './printedTocLogic';
import type { PrintedToc, TocEntry } from './printedTocLogic';

const SIZE = 11;

function line(text: string, x: number, top: number, size = SIZE): PageLine {
  return { text, x, right: x + text.length * size * 0.5, top, size };
}

/** One table row as the three lines `pageLines` makes of it: name, leaders, number. */
function splitRow(name: string, page: number, top: number): PageLine[] {
  return [line(name, 50, top), line('. . . . . . . . . .', 300, top), line(String(page), 520, top)];
}

/** A table page of `count` rows, one line each, "Name . . . . n". */
function tablePage(titles: readonly string[], firstNumber = 1): PageLine[] {
  return titles.flatMap((title, i) => splitRow(title, firstNumber + i, 100 + i * 20));
}

const LYRICS: readonly string[] = [
  'The morning light comes over the hill',
  'And all the little birds begin to sing',
  'I walk along the river by myself',
  'Thinking of the days that used to be',
  'Nobody knows the way that I have come',
  'But everyone is waiting at the gate',
];

function lyricsPage(): PageLine[] {
  return LYRICS.map((text, i) => line(text, 60, 100 + i * 18));
}

/** Five invented titles, enough for TOC_MIN_ROWS. */
function titles(prefix: string, count = TOC_MIN_ROWS): string[] {
  const words = ['Amber', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath', 'Isle', 'Jade'];
  return Array.from({ length: count }, (_, i) => `${prefix} ${words[i % words.length]} Song`);
}

describe('constants', () => {
  it('has the limits of the brief', () => {
    expect(TOC_SEARCH_PAGES).toBe(12);
    expect(TOC_KEEP_PAGES).toBe(24);
    expect(TOC_MIN_ROWS).toBe(5);
    expect(TOC_MAX_OFFSET).toBe(30);
    expect(TOC_MIN_CONFIRMED).toBe(5);
    expect(TOC_CONFIRMED_SHARE).toBe(0.6);
  });
});

describe('tocRows', () => {
  it('joins the lines of one baseline left to right with one space', () => {
    const rows = tocRows([line('45', 520, 100), line('Blue Garden', 50, 100), line('. . . .', 300, 100)]);
    expect(rows).toEqual(['Blue Garden . . . . 45']);
  });

  it('keeps lines whose tops differ by at most 0.3 x the larger size on one row', () => {
    expect(tocRows([line('Blue Garden', 50, 100), line('45', 520, 103.3)])).toEqual(['Blue Garden 45']);
    expect(tocRows([line('Blue Garden', 50, 100), line('45', 520, 103.4)])).toEqual(['Blue Garden', '45']);
  });

  it('gives the rows top down', () => {
    const rows = tocRows([line('Second . . . 2', 50, 130), line('First . . . 1', 50, 100), line('Third . . . 3', 50, 160)]);
    expect(rows).toEqual(['First . . . 1', 'Second . . . 2', 'Third . . . 3']);
  });

  it('rebuilds a row split across three lines on one baseline', () => {
    expect(tocRows(splitRow('Amber Song', 12, 100))).toEqual(['Amber Song . . . . . . . . . . 12']);
  });

  it('gives nothing for no lines', () => {
    expect(tocRows([])).toEqual([]);
  });
});

describe('parseTocRow', () => {
  it('reads "Name . . . . 45"', () => {
    expect(parseTocRow('Amber Song . . . . 45')).toEqual({ name: 'Amber Song', printedPage: 45 });
  });

  it('reads "Name......45"', () => {
    expect(parseTocRow('Amber Song......45')).toEqual({ name: 'Amber Song', printedPage: 45 });
  });

  it('reads middle dots', () => {
    expect(parseTocRow('Amber Song · · · · 7')).toEqual({ name: 'Amber Song', printedPage: 7 });
    expect(parseTocRow('Amber Song·····7')).toEqual({ name: 'Amber Song', printedPage: 7 });
  });

  it('reads "Name … 45" and "Name…45"', () => {
    expect(parseTocRow('Amber Song … 45')).toEqual({ name: 'Amber Song', printedPage: 45 });
    expect(parseTocRow('Amber Song…45')).toEqual({ name: 'Amber Song', printedPage: 45 });
  });

  it('reads "12. Name . . . . 45" and drops the item number', () => {
    expect(parseTocRow('12. Amber Song . . . . 45')).toEqual({ name: 'Amber Song', printedPage: 45 });
  });

  it('takes a page number of one to four digits', () => {
    expect(parseTocRow('Amber Song . . . 1')?.printedPage).toBe(1);
    expect(parseTocRow('Amber Song . . . 1234')?.printedPage).toBe(1234);
    expect(parseTocRow('Amber Song . . . 12345')).toBeNull();
  });

  it('collapses whitespace in the name', () => {
    expect(parseTocRow('  Amber    Song   . . . .   45 ')).toEqual({ name: 'Amber Song', printedPage: 45 });
  });

  it('keeps dots, digits, dashes and parentheses inside a name', () => {
    expect(parseTocRow('A-11 - D Chords . . . . 9')).toEqual({ name: 'A-11 - D Chords', printedPage: 9 });
    expect(parseTocRow('Song - G to A (Capo 2) . . . . 31')).toEqual({ name: 'Song - G to A (Capo 2)', printedPage: 31 });
    expect(parseTocRow('Mt. Alder Rag . . . . 31')).toEqual({ name: 'Mt. Alder Rag', printedPage: 31 });
    expect(parseTocRow('Vol. 2 Medley......88')).toEqual({ name: 'Vol. 2 Medley', printedPage: 88 });
  });

  it('is not an entry with fewer than three leader marks', () => {
    expect(parseTocRow('Amber Song . . 45')).toBeNull();
    expect(parseTocRow('Amber Song .. 45')).toBeNull();
    expect(parseTocRow('Amber Song 45')).toBeNull();
    expect(parseTocRow('Amber Song - 45')).toBeNull();
  });

  it('is not an entry without a closing page number', () => {
    expect(parseTocRow('Amber Song . . . . ')).toBeNull();
    expect(parseTocRow('Amber Song . . . . 45 extra')).toBeNull();
  });

  it('is not an entry when the name has no letter', () => {
    expect(parseTocRow('. . . . 45')).toBeNull();
    expect(parseTocRow('12. . . . . 45')).toBeNull();
    expect(parseTocRow('1999 . . . . 45')).toBeNull();
  });

  it('is not an entry for a line of lyrics', () => {
    expect(parseTocRow('The morning light comes over the hill')).toBeNull();
  });

  it('is not an entry when the name would hold a leader run (a two-column row)', () => {
    expect(parseTocRow('Alpha . . . 5 Bravo . . . 7')).toBeNull();
    expect(parseTocRow('Alpha......5 Bravo......7')).toBeNull();
    expect(parseTocRow('Alpha · · · 5 Bravo · · · 7')).toBeNull();
    expect(parseTocRow('Alpha … 5 Bravo … 7')).toBeNull();
    expect(parseTocRow('Alpha… Bravo . . . 7')).toBeNull();
  });

  it('keeps one or two dots inside a name', () => {
    expect(parseTocRow('Dr. Q.T Blues . . . . 12')).toEqual({ name: 'Dr. Q.T Blues', printedPage: 12 });
    expect(parseTocRow('Vol. 2 .. Medley . . . . 9')).toEqual({ name: 'Vol. 2 .. Medley', printedPage: 9 });
  });

  it('is no entry for a row longer than TOC_MAX_ROW_CHARS', () => {
    const row = (chars: number) => `Amber Song ${'.'.repeat(chars - 'Amber Song '.length - ' 45'.length)} 45`;
    expect(row(TOC_MAX_ROW_CHARS)).toHaveLength(TOC_MAX_ROW_CHARS);
    expect(parseTocRow(row(TOC_MAX_ROW_CHARS))).toEqual({ name: 'Amber Song', printedPage: 45 });
    expect(row(TOC_MAX_ROW_CHARS + 1)).toHaveLength(TOC_MAX_ROW_CHARS + 1);
    expect(parseTocRow(row(TOC_MAX_ROW_CHARS + 1))).toBeNull();
  });

  it('gives up promptly on a very long run of leader marks', () => {
    const started = performance.now();
    expect(parseTocRow(`Amber Song ${'.'.repeat(20000)}`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('tocPage', () => {
  it('is a table page for five parsed rows', () => {
    const page = tocPage(tablePage(titles('A')));
    expect(page.isToc).toBe(true);
    expect(page.entries).toHaveLength(5);
    expect(page.entries[0]).toEqual({ name: 'A Amber Song', printedPage: 1 });
    expect(page.entries[4]).toEqual({ name: 'A Ember Song', printedPage: 5 });
  });

  it('is not a table page below TOC_MIN_ROWS rows', () => {
    const page = tocPage(tablePage(titles('A', TOC_MIN_ROWS - 1)));
    expect(page.isToc).toBe(false);
    expect(page.entries).toHaveLength(TOC_MIN_ROWS - 1);
  });

  it('is not a table page for a page of lyrics', () => {
    expect(tocPage(lyricsPage())).toEqual({ entries: [], isToc: false });
  });

  it('is not a table page when under half of the rows holding three letters parse', () => {
    // Lyrics well below the table (rows end at 180), so no lyric row merges into a table row.
    const page = tocPage([
      ...tablePage(titles('A')),
      ...lyricsPage().map((l) => ({ ...l, top: l.top + 300 })),
      ...lyricsPage().map((l) => ({ ...l, top: l.top + 600 })),
    ]);
    expect(page.entries.map((e) => e.name)).toEqual(titles('A'));
    expect(page.isToc).toBe(false);
  });

  it('is a table page when half of the rows parse, the heading and a footer among the rest', () => {
    const rows = [line('Contents', 250, 60, 16), ...tablePage(titles('A')), line('Printed by nobody in particular', 50, 700)];
    expect(tocPage(rows).isToc).toBe(true);
  });

  it('is not a table page for an empty page', () => {
    expect(tocPage([])).toEqual({ entries: [], isToc: false });
  });
});

describe('readPrintedToc', () => {
  it('reads a table over three pages followed by a song page', () => {
    const pages = [
      tablePage(titles('A'), 3),
      tablePage(titles('B'), 8),
      tablePage(titles('C'), 13),
      lyricsPage(),
      lyricsPage(),
    ];
    const toc = readPrintedToc(pages);
    expect(toc).not.toBeNull();
    expect(toc?.firstPage).toBe(1);
    expect(toc?.lastPage).toBe(3);
    expect(toc?.entries).toHaveLength(15);
    expect(toc?.entries[0]).toEqual({ name: 'A Amber Song', printedPage: 3 });
    expect(toc?.entries[14]).toEqual({ name: 'C Ember Song', printedPage: 17 });
  });

  it('finds a table that starts on page 3', () => {
    const toc = readPrintedToc([lyricsPage(), lyricsPage(), tablePage(titles('A')), tablePage(titles('B'), 6), lyricsPage()]);
    expect(toc?.firstPage).toBe(3);
    expect(toc?.lastPage).toBe(4);
    expect(toc?.entries).toHaveLength(10);
  });

  it('gives null when there is no table', () => {
    expect(readPrintedToc([lyricsPage(), lyricsPage(), lyricsPage()])).toBeNull();
    expect(readPrintedToc([])).toBeNull();
  });

  it('gives null for a table that starts after TOC_SEARCH_PAGES', () => {
    const pages = [...Array.from({ length: TOC_SEARCH_PAGES }, lyricsPage), tablePage(titles('A'))];
    expect(readPrintedToc(pages)).toBeNull();
  });

  it('finds a table that starts on the last search page, and follows it past TOC_SEARCH_PAGES', () => {
    const pages = [...Array.from({ length: TOC_SEARCH_PAGES - 1 }, lyricsPage), tablePage(titles('A')), tablePage(titles('B'), 6)];
    const toc = readPrintedToc(pages);
    expect(toc?.firstPage).toBe(TOC_SEARCH_PAGES);
    expect(toc?.lastPage).toBe(TOC_SEARCH_PAGES + 1);
  });

  it('ends the run at a non-table page and ignores a later table', () => {
    const toc = readPrintedToc([tablePage(titles('A')), lyricsPage(), tablePage(titles('B'), 6)]);
    expect(toc?.lastPage).toBe(1);
    expect(toc?.entries).toHaveLength(5);
  });

  it('drops an entry naming the table itself', () => {
    const rows = [
      ...splitRow('Table of Contents', 1, 60),
      ...splitRow(' CONTENTS ', 2, 80),
      ...splitRow('Index', 3, 100),
      ...tablePage(titles('A'), 4).map((l) => ({ ...l, top: l.top + 100 })),
    ];
    const toc = readPrintedToc([rows]);
    expect(toc?.entries.map((e) => e.name)).toEqual(titles('A'));
  });

  it('keeps an entry that only contains such a word', () => {
    const rows = [...splitRow('Index of Fear', 1, 60), ...tablePage(titles('A'), 2).map((l) => ({ ...l, top: l.top + 100 }))];
    expect(readPrintedToc([rows])?.entries[0].name).toBe('Index of Fear');
  });

  it('mixes entries with and without item numbers', () => {
    const rows = [
      ...splitRow('1. Amber Song', 3, 100),
      ...splitRow('Birch Song', 4, 120),
      ...splitRow('3. Cedar Song', 5, 140),
      ...splitRow('Dune Song', 6, 160),
      ...splitRow('5. Ember Song', 7, 180),
    ];
    expect(readPrintedToc([rows])?.entries).toEqual([
      { name: 'Amber Song', printedPage: 3 },
      { name: 'Birch Song', printedPage: 4 },
      { name: 'Cedar Song', printedPage: 5 },
      { name: 'Dune Song', printedPage: 6 },
      { name: 'Ember Song', printedPage: 7 },
    ]);
  });

  it('reads rows that arrive as single lines as well as split ones', () => {
    const rows = titles('A').map((t, i) => line(`${t} . . . . ${i + 2}`, 50, 100 + i * 20));
    expect(readPrintedToc([rows])?.entries).toHaveLength(5);
  });

  it('keeps a last table page of two entries, then a lyrics page ends the run', () => {
    const toc = readPrintedToc([tablePage(titles('A')), tablePage(titles('B', 2), 6), lyricsPage(), tablePage(titles('C', 2), 8)]);
    expect(toc?.firstPage).toBe(1);
    expect(toc?.lastPage).toBe(2);
    expect(toc?.entries).toHaveLength(7);
    expect(toc?.entries[6]).toEqual({ name: 'B Birch Song', printedPage: 7 });
  });

  it('does not continue the table with a page of one row among much lyrics', () => {
    const mixed = [...tablePage(titles('B', 1), 6), ...lyricsPage().map((l) => ({ ...l, top: l.top + 300 }))];
    const toc = readPrintedToc([tablePage(titles('A')), mixed]);
    expect(toc?.lastPage).toBe(1);
    expect(toc?.entries).toHaveLength(5);
  });

  it('does not start the table on a page of two rows', () => {
    expect(readPrintedToc([tablePage(titles('A', 2)), lyricsPage()])).toBeNull();
  });

  it('stops at TOC_KEEP_PAGES', () => {
    const pages = Array.from({ length: TOC_KEEP_PAGES + 3 }, () => tablePage(titles('A')));
    expect(readPrintedToc(pages)?.lastPage).toBe(TOC_KEEP_PAGES);
  });
});

/** A page whose top lines are `titles` (a page with none is blank). */
function summary(...titles: string[]): PageTitleSummary {
  return { hasText: titles.length > 0, width: 600, topLines: titles.map((t, i) => line(t, 50, 40 + i * 20, 20)), wordSizes: [] };
}

const NAMES = ['Amber', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath', 'Isle', 'Jade', 'Kelp', 'Lake'];

function songName(i: number): string {
  return `${NAMES[i % NAMES.length]} Garden`;
}

function entry(i: number, printedPage: number): TocEntry {
  return { name: songName(i), printedPage };
}

/** `count` pages of filler, then each (page, title) placed over them. Filler titles never match a song name. */
function bookPages(count: number, placed: ReadonlyArray<readonly [page: number, ...titles: string[]]>): PageTitleSummary[] {
  const pages = Array.from({ length: count }, (_, i) => summary(`Filler number ${i + 1}`));
  for (const [page, ...titles] of placed) pages[page - 1] = summary(...titles);
  return pages;
}

function tocOf(entries: TocEntry[], firstPage = 1, lastPage = firstPage): PrintedToc {
  return { entries, firstPage, lastPage };
}

/** `count` entries named songName(0..), printed page `first + i * step`. */
function run(count: number, first: number, step = 1): TocEntry[] {
  return Array.from({ length: count }, (_, i) => entry(i, first + i * step));
}

describe('pageNamesEntry', () => {
  it('is true when a top line equals the name, case, spacing and marks aside', () => {
    expect(pageNamesEntry(summary('AMBER  garden'), 'Amber Garden')).toBe(true);
    expect(pageNamesEntry(summary('Amber Garden!'), 'Amber Garden')).toBe(true);
  });

  it('is true for any one of the top lines', () => {
    expect(pageNamesEntry(summary('By Nobody', 'Amber Garden', 'Page 4'), 'Amber Garden')).toBe(true);
  });

  it('is true when the name starts with the line plus a space ("A-11" for "A-11 - D Chords")', () => {
    expect(pageNamesEntry(summary('A-11'), 'A-11 - D Chords')).toBe(true);
  });

  it('is true when the line starts with the name plus a space', () => {
    expect(pageNamesEntry(summary('Amber Garden (continued)'), 'Amber Garden')).toBe(true);
  });

  it('is not true for a line that only shares letters with the name', () => {
    expect(pageNamesEntry(summary('Amber Gardens'), 'Amber Garden')).toBe(false);
    expect(pageNamesEntry(summary('Amber Gard'), 'Amber Garden')).toBe(false);
    expect(pageNamesEntry(summary('The Amber Garden'), 'Amber Garden')).toBe(false);
  });

  it('needs a line of 3 characters or more', () => {
    expect(pageNamesEntry(summary('Go'), 'Go')).toBe(false);
    expect(pageNamesEntry(summary('Go'), 'Go Home')).toBe(false);
    expect(pageNamesEntry(summary('Joy'), 'Joy')).toBe(true);
    expect(pageNamesEntry(summary('A-1'), 'A-1 - Chords')).toBe(true);
  });

  it('treats curly and straight apostrophes alike', () => {
    expect(pageNamesEntry(summary('Don\u2019t Stop'), "Don't Stop")).toBe(true);
    expect(pageNamesEntry(summary("Don't Stop"), 'Don\u2019t Stop')).toBe(true);
  });

  it('is false for a page with no top lines or a name with no letter or digit', () => {
    expect(pageNamesEntry(summary(), 'Amber Garden')).toBe(false);
    expect(pageNamesEntry(summary('Amber Garden'), '...')).toBe(false);
  });
});

describe('startsFromPrintedToc', () => {
  it('reads a book whose printed numbers are the page numbers (offset 0)', () => {
    const toc = tocOf(run(8, 3, 2));
    const pages = bookPages(
      20,
      toc.entries.map((e) => [e.printedPage, e.name] as const),
    );
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts).toEqual(toc.entries.map((e) => ({ page: e.printedPage, title: e.name })));
  });

  it('finds the offset of a book with four unnumbered front pages', () => {
    const toc = tocOf(run(8, 1), 3, 3);
    const pages = bookPages(
      20,
      toc.entries.map((e) => [e.printedPage + 4, e.name] as const),
    );
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.map((s) => s.page)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(starts?.[0]).toEqual({ page: 5, title: 'Amber Garden' });
  });

  it('finds a negative offset', () => {
    const toc = tocOf(run(6, 10, 3));
    const pages = bookPages(
      30,
      toc.entries.map((e) => [e.printedPage - 2, e.name] as const),
    );
    expect(startsFromPrintedToc(toc, pages, 30)?.map((s) => s.page)).toEqual([8, 11, 14, 17, 20, 23]);
  });

  it('is null when the names match no page', () => {
    const toc = tocOf(run(8, 3));
    expect(startsFromPrintedToc(toc, bookPages(20, []), 20)).toBeNull();
  });

  it('is null for a table with no entries', () => {
    expect(startsFromPrintedToc(tocOf([]), bookPages(20, []), 20)).toBeNull();
  });

  it('does not look beyond TOC_MAX_OFFSET', () => {
    const toc = tocOf(run(6, 1, 1), 1, 1);
    const at = (offset: number) =>
      startsFromPrintedToc(
        toc,
        bookPages(
          60,
          toc.entries.map((e) => [e.printedPage + offset, e.name] as const),
        ),
        60,
      );
    expect(at(TOC_MAX_OFFSET)?.map((s) => s.page)).toEqual([31, 32, 33, 34, 35, 36]);
    expect(at(TOC_MAX_OFFSET + 1)).toBeNull();
  });

  describe('thresholds', () => {
    it('accepts exactly TOC_MIN_CONFIRMED confirmed entries and refuses one fewer', () => {
      const five = tocOf(run(5, 3));
      expect(
        startsFromPrintedToc(five, bookPages(20, five.entries.map((e) => [e.printedPage, e.name] as const)), 20),
      ).toHaveLength(5);
      const four = tocOf(run(4, 3));
      expect(startsFromPrintedToc(four, bookPages(20, four.entries.map((e) => [e.printedPage, e.name] as const)), 20)).toBeNull();
    });

    it('accepts exactly TOC_CONFIRMED_SHARE of the readable entries and refuses just under', () => {
      const toc = tocOf(run(10, 3));
      const matching = (n: number) => toc.entries.slice(0, n).map((e) => [e.printedPage, e.name] as const);
      const six = startsFromPrintedToc(toc, bookPages(20, matching(6)), 20);
      expect(six).toHaveLength(10); // unconfirmed entries are returned too
      expect(startsFromPrintedToc(toc, bookPages(20, matching(5)), 20)).toBeNull();
    });

    it('accepts a share just over', () => {
      const toc = tocOf(run(8, 3));
      const pages = bookPages(20, toc.entries.slice(0, 5).map((e) => [e.printedPage, e.name] as const)); // 5 of 8
      expect(startsFromPrintedToc(toc, pages, 20)).toHaveLength(8);
      const nine = tocOf(run(9, 3)); // 5 of 9 = 0.555
      expect(startsFromPrintedToc(nine, bookPages(20, nine.entries.slice(0, 5).map((e) => [e.printedPage, e.name] as const)), 20)).toBeNull();
    });
  });

  describe('offset ties', () => {
    it('goes to the positive offset when +1 and -1 tie', () => {
      const toc = tocOf(run(5, 10, 3), 1, 1);
      // page p - 1 and page p + 1 both carry the name; offsets are checked for both
      const pages = bookPages(40, toc.entries.flatMap((e) => [[e.printedPage - 1, e.name], [e.printedPage + 1, e.name]] as const));
      expect(startsFromPrintedToc(toc, pages, 40)?.map((s) => s.page)).toEqual([11, 14, 17, 20, 23]);
    });

    it('goes to the offset nearest zero when 0 and +1 tie', () => {
      const toc = tocOf(run(5, 10, 3), 1, 1);
      const pages = bookPages(40, toc.entries.flatMap((e) => [[e.printedPage, e.name], [e.printedPage + 1, e.name]] as const));
      expect(startsFromPrintedToc(toc, pages, 40)?.map((s) => s.page)).toEqual([10, 13, 16, 19, 22]);
    });

    it('prefers the offset confirming more entries over the one nearer zero', () => {
      const toc = tocOf(run(6, 10, 3), 1, 1);
      const pages = bookPages(
        40,
        toc.entries.flatMap((e, i) => (i < 5 ? [[e.printedPage + 1, e.name]] : [[e.printedPage, e.name]]) as ReadonlyArray<readonly [number, string]>),
      );
      // +1 confirms 5, 0 confirms only the last one
      expect(startsFromPrintedToc(toc, pages, 40)?.[0].page).toBe(11);
    });

    /** Two-page songs whose second page repeats the title; the table's numbers sit `offset` pages from the PDF's. */
    const twoPageSongs = (offset: number) => {
      const toc = tocOf(run(6, 10, 3), 1, 1);
      const pages = bookPages(
        40,
        toc.entries.flatMap((e) => [
          [e.printedPage + offset, e.name],
          [e.printedPage + offset + 1, `${e.name} (continued)`],
        ] as const),
      );
      return { toc, pages, firsts: toc.entries.map((e) => e.printedPage + offset) };
    };

    it('starts a song whose second page repeats its title on its first page, at offset -2', () => {
      const { toc, pages, firsts } = twoPageSongs(-2);
      expect(firsts).toEqual([8, 11, 14, 17, 20, 23]);
      expect(startsFromPrintedToc(toc, pages, 40)?.map((s) => s.page)).toEqual(firsts);
    });

    it('starts a song whose second page repeats its title on its first page, at offset +3', () => {
      const { toc, pages, firsts } = twoPageSongs(3);
      expect(startsFromPrintedToc(toc, pages, 40)?.map((s) => s.page)).toEqual(firsts);
    });

    it('starts a song whose second page repeats its title on its first page, at offset 0', () => {
      const { toc, pages, firsts } = twoPageSongs(0);
      expect(startsFromPrintedToc(toc, pages, 40)?.map((s) => s.page)).toEqual(firsts);
    });
  });

  it('matches a page title that is the first words of the name', () => {
    const toc = tocOf(Array.from({ length: 6 }, (_, i) => ({ name: `A-${11 + i} - D Chords`, printedPage: 3 + i })));
    const pages = bookPages(20, toc.entries.map((_, i) => [3 + i, `A-${11 + i}`] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts).toHaveLength(6);
    expect(starts?.[0]).toEqual({ page: 3, title: 'A-11 - D Chords' });
  });

  it('matches curly against straight apostrophes and returns the name as printed', () => {
    const toc = tocOf(Array.from({ length: 6 }, (_, i) => ({ name: `Don't Stop ${NAMES[i]}`, printedPage: 3 + i })));
    const pages = bookPages(20, toc.entries.map((_, i) => [3 + i, `Don\u2019t Stop ${NAMES[i]}`] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.[0]).toEqual({ page: 3, title: "Don't Stop Amber" });
  });

  it('keeps the first of two entries on one page', () => {
    const entries = [...run(6, 3), { name: 'Zeta Garden', printedPage: 5 }];
    const toc = tocOf(entries);
    const pages = bookPages(20, run(6, 3).map((e) => [e.printedPage, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts).toHaveLength(6);
    expect(starts?.find((s) => s.page === 5)?.title).toBe('Cedar Garden');
    expect(starts?.some((s) => s.title === 'Zeta Garden')).toBe(false);
  });

  it('keeps, of two entries on one page, the one the page names, over an earlier heading', () => {
    const entries = [{ name: 'Ballads', printedPage: 10 }, { name: 'Amber Garden', printedPage: 10 }, ...run(6, 3).slice(1)];
    const toc = tocOf(entries);
    const pages = bookPages(20, [[10, 'Amber Garden'], ...run(6, 3).slice(1).map((e) => [e.printedPage, e.name] as const)]);
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.find((s) => s.page === 10)?.title).toBe('Amber Garden');
    expect(starts?.some((s) => s.title === 'Ballads')).toBe(false);
  });

  it('gives the starts ascending by page whatever the table order', () => {
    const toc = tocOf([...run(8, 3)].reverse());
    const pages = bookPages(20, run(8, 3).map((e) => [e.printedPage, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.map((s) => s.page)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('leaves out an entry whose page is past the last page', () => {
    const entries = [...run(6, 3), { name: 'Zeta Garden', printedPage: 21 }, { name: 'Eta Garden', printedPage: 400 }];
    const toc = tocOf(entries);
    const pages = bookPages(20, run(6, 3).map((e) => [e.printedPage, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts).toHaveLength(6);
    expect(starts?.at(-1)?.page).toBe(8);
  });

  it('leaves out an entry on a page of the table itself', () => {
    const entries = [{ name: 'Zeta Garden', printedPage: 2 }, ...run(6, 3)];
    const toc = tocOf(entries, 1, 2);
    const pages = bookPages(20, run(6, 3).map((e) => [e.printedPage, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.map((s) => s.page)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('does not let a table page confirm its own rows at the offset under test', () => {
    // The table fills pages 1 to 6 and each of its pages lists every name; the songs are on pages 11 to 16.
    const toc = tocOf(run(6, 1), 1, 6);
    const names = toc.entries.map((e) => e.name);
    const pages = bookPages(20, [
      ...[1, 2, 3, 4, 5, 6].map((p) => [p, ...names] as const),
      ...toc.entries.map((e) => [e.printedPage + 10, e.name] as const),
    ]);
    const starts = startsFromPrintedToc(toc, pages, 20);
    expect(starts?.map((s) => s.page)).toEqual([11, 12, 13, 14, 15, 16]);
  });

  it('leaves out an entry whose page falls before page 1 at the winning offset', () => {
    const entries = [{ name: 'Zeta Garden', printedPage: 1 }, ...run(6, 5)];
    const toc = tocOf(entries, 1, 1);
    const pages = bookPages(30, run(6, 5).map((e) => [e.printedPage - 3, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 30);
    expect(starts?.map((s) => s.page)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('is null when fewer than two starts are left', () => {
    const toc = tocOf(run(6, 3));
    const pages = bookPages(20, toc.entries.map((e) => [e.printedPage, e.name] as const));
    expect(startsFromPrintedToc(toc, pages, 3)).toBeNull(); // only page 3 is inside the PDF
    expect(startsFromPrintedToc(toc, pages, 4)).toHaveLength(2);
  });

  it('returns entries beyond the pages read unconfirmed, and does not count them in the share', () => {
    // Ten entries on pages 3..12, but only 8 pages read; 6 of the 6 readable entries are confirmed.
    const toc = tocOf(run(10, 3));
    const pages = bookPages(8, toc.entries.slice(0, 6).map((e) => [e.printedPage, e.name] as const));
    const starts = startsFromPrintedToc(toc, pages, 40);
    expect(starts).toHaveLength(10);
    expect(starts?.at(-1)).toEqual({ page: 12, title: songName(9) });
  });

  it('counts only readable entries in the share', () => {
    // 5 confirmed of 8 readable (0.625) accepted even though 10 more entries lie past the pages read.
    const toc = tocOf(run(18, 3));
    const pages = bookPages(10, toc.entries.slice(0, 5).map((e) => [e.printedPage, e.name] as const));
    expect(startsFromPrintedToc(toc, pages, 60)).toHaveLength(18);
  });
});
