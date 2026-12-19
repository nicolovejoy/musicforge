import { describe, expect, it } from 'vitest';
import type { PageLine } from './pageTextGuessLogic';
import {
  TOC_KEEP_PAGES,
  TOC_MIN_ROWS,
  TOC_SEARCH_PAGES,
  parseTocRow,
  readPrintedToc,
  tocPage,
  tocRows,
} from './printedTocLogic';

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
    expect(parseTocRow('St. Louis Rag . . . . 31')).toEqual({ name: 'St. Louis Rag', printedPage: 31 });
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
    expect(parseTocRow('Mr. P.C Blues . . . . 12')).toEqual({ name: 'Mr. P.C Blues', printedPage: 12 });
    expect(parseTocRow('Vol. 2 .. Medley . . . . 9')).toEqual({ name: 'Vol. 2 .. Medley', printedPage: 9 });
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
