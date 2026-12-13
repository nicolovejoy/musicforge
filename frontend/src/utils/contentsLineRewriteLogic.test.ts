import { describe, it, expect } from 'vitest';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { CollectionEntry, StoredCollection } from '@/storage/driveTypes';
import { collectionEntryToSummary } from '@/storage/catalogMergeLogic';
import type { SongSummary } from '@/types/catalog';
import { resolveRow } from './chartHolding';
import {
  entryMoves,
  entryOfLine,
  heldRowsOfChart,
  linesNamingWholePdf,
  repointWholePdfLines,
  rewriteLinesForMoves,
  setlistsToRewrite,
  wholePdfLines,
  type EntryMove,
} from './contentsLineRewriteLogic';

const before: CollectionEntry[] = [
  { id: 'e1', title: 'All of Me', first: 2, last: 3 },
  { id: 'e2', title: 'Autumn Leaves', first: 4, last: 4 },
  { id: 'e3', title: 'Blue Bossa', first: 4, last: 6 },
  { id: 'e4', title: 'Wave', first: 7, last: 12 },
];
const moves: EntryMove[] = [{ entryId: 'e4', from: { first: 7, last: 12 }, to: { first: 8, last: 12 } }];

const wave: SetlistItem = {
  id: 'i1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', chartId: 'nico/wave',
  pdfSha256: 'h', pdfPages: '7-12', position: 0, notes: 'vamp',
};

describe('rewriteLinesForMoves', () => {
  it('rewrites the id and the pages of a line whose song moved, and nothing else', () => {
    const other: SetlistItem = { id: 'i2', songTitle: 'All of Me', songID: 'drv:abc#p2-3.e1', position: 1, notes: null };
    const next = rewriteLinesForMoves('abc', before, moves)([wave, other])!;
    expect(next[0]).toEqual({ ...wave, songID: 'drv:abc#p8-12.e4', pdfPages: '8-12' });
    expect(next[1]).toBe(other);
  });

  it('answers null when no line changes', () => {
    const rewrite = rewriteLinesForMoves('abc', before, moves);
    expect(rewrite([{ ...wave, songID: 'drv:xyz#p7-12.e4' }])).toBeNull();
    expect(rewrite([{ ...wave, songID: 'drv:abc#p7-12.e9' }])).toBeNull();
    expect(rewrite([{ ...wave, songID: 'drv:abc' }])).toBeNull();
    expect(rewrite([])).toBeNull();
  });

  it('leaves a line already on the new pages alone', () => {
    const done = { ...wave, songID: 'drv:abc#p8-12.e4', pdfPages: '8-12' };
    expect(rewriteLinesForMoves('abc', before, moves)([done])).toBeNull();
  });

  it('a plain id from before 2026-12-07 is matched by its pages, then its title, and is written back with the entry id', () => {
    const plain = { ...wave, songID: 'drv:abc#p7-12' };
    expect(rewriteLinesForMoves('abc', before, moves)([plain])![0].songID).toBe('drv:abc#p8-12.e4');
  });
});

describe('entryOfLine', () => {
  it('two songs on one page: a plain id names the one with the line\'s title, else the lowest entry id', () => {
    expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Autumn Leaves' }, 'abc', before)).toBe('e2');
    const sharing = [...before.slice(0, 2), { ...before[2], last: 4 }, before[3]];
    expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Blue Bossa' }, 'abc', sharing)).toBe('e3');
    expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Other' }, 'abc', sharing)).toBe('e2');
  });

  it('the lowest entry id is by number, not by text', () => {
    const many = [
      { id: 'e10', title: 'Ten', first: 1, last: 1 },
      { id: 'e9', title: 'Nine', first: 1, last: 1 },
    ];
    expect(entryOfLine({ songID: 'drv:abc#p1-1', songTitle: 'Other' }, 'abc', many)).toBe('e9');
  });

  it('names nothing for another file, a whole-PDF id, a missing entry or pages no entry has', () => {
    expect(entryOfLine({ songID: 'drv:xyz#p7-12.e4', songTitle: 'Wave' }, 'abc', before)).toBeNull();
    expect(entryOfLine({ songID: 'drv:abc', songTitle: 'Wave' }, 'abc', before)).toBeNull();
    expect(entryOfLine({ songID: 'drv:abc#Wave', songTitle: 'Wave' }, 'abc', before)).toBeNull();
    expect(entryOfLine({ songID: 'drv:abc#p7-12.e9', songTitle: 'Wave' }, 'abc', before)).toBeNull();
    expect(entryOfLine({ songID: 'drv:abc#p9-9', songTitle: 'Wave' }, 'abc', before)).toBeNull();
    expect(entryOfLine({ songID: null, songTitle: 'Wave' }, 'abc', before)).toBeNull();
  });
});

describe('entryMoves', () => {
  it('lists only entries in both lists whose pages differ', () => {
    const after: CollectionEntry[] = [
      { ...before[0] },
      { ...before[3], first: 8 },
      { id: 'e5', title: 'New', first: 4, last: 7 },
    ];
    expect(entryMoves(before, after)).toEqual(moves);
  });

  it('sees a change of the last page too', () => {
    const after = before.map((e) => (e.id === 'e1' ? { ...e, last: 4 } : e));
    expect(entryMoves(before, after)).toEqual([
      { entryId: 'e1', from: { first: 2, last: 3 }, to: { first: 2, last: 4 } },
    ]);
  });
});

/** A one-chart PDF on the person's shelf. */
const held = (fileId: string, title: string, chart_id: string | null = 'nico/gig-book'): SongSummary =>
  ({ title, format: 'pdf-upload', song_id: `drv:${fileId}`, pdf_file_id: fileId, ...(chart_id ? { chart_id } : {}) }) as SongSummary;
/** The PDF being split, and a second file a bundle import added under its chart id. */
const ABC = held('abc', 'Gig Book');
const SECOND = held('second', 'Gig Book, Sunday');
/** The match for the PDF `abc`: the shelf rows under its chart id, in shelf order. */
const gigBook = (rows: SongSummary[] = [ABC]) => ({ chartId: 'nico/gig-book', rows });

function setlist(id: string, ownerId: string, items: SetlistItem[], sourceBook?: string): Setlist {
  return {
    id, name: id, ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items,
    ...(sourceBook ? { sourceBook } : {}),
  };
}

describe('setlistsToRewrite', () => {
  it('only the owner\'s own setlists are named, and only those with a line to change', () => {
    const mine = setlist('s1', 'u', [wave]);
    const theirs = setlist('s2', 'v', [wave]);
    const idle = setlist('s3', 'u', []);
    const bound = setlist('s4', 'u', [wave], 'camp');
    expect(setlistsToRewrite([mine, theirs, idle, bound], 'u', 'abc', before, moves)).toEqual(['s1', 's4']);
  });
});

describe('linesNamingWholePdf', () => {
  it('counts lines that open the file as one chart', () => {
    const line = (id: string, songID: string): SetlistItem => ({ id, songTitle: 'T', songID, position: 0, notes: null });
    const lists = [
      setlist('s1', 'u', [line('a', 'drv:abc'), line('b', 'drv:abc#p2-3.e1'), line('c', 'drv:abc#Old Title')]),
      setlist('s2', 'v', [line('d', 'drv:abc')]),
      setlist('s3', 'u', [line('e', 'drv:xyz')]),
    ];
    expect(linesNamingWholePdf(lists, 'u', 'abc')).toBe(2);
  });
});

describe('wholePdfLines', () => {
  const line = (id: string, songID: string, songTitle = 'T'): SetlistItem => ({ id, songTitle, songID, position: 0, notes: null });
  const lists = [
    setlist('s1', 'u', [line('a', 'drv:abc', 'Gig Book'), line('b', 'drv:abc#p2-3.e1'), line('c', 'drv:abc#Old Title', 'Old Title')]),
    setlist('s2', 'v', [line('d', 'drv:abc')]),
    setlist('s3', 'u', [line('e', 'drv:xyz'), line('f', 'drv:abc', 'Gig Book')]),
  ];

  it('names each line that opens the file whole, with its setlist and title, in setlist then line order', () => {
    expect(wholePdfLines(lists, 'u', 'abc')).toEqual([
      { setlistId: 's1', setlistName: 's1', itemId: 'a', songTitle: 'Gig Book' },
      { setlistId: 's1', setlistName: 's1', itemId: 'c', songTitle: 'Old Title' },
      { setlistId: 's3', setlistName: 's3', itemId: 'f', songTitle: 'Gig Book' },
    ]);
  });

  it('names nothing for another owner, and agrees with linesNamingWholePdf', () => {
    expect(wholePdfLines(lists, 'w', 'abc')).toEqual([]);
    expect(linesNamingWholePdf(lists, 'u', 'abc')).toBe(wholePdfLines(lists, 'u', 'abc').length);
  });

  describe('lines that name the PDF by its chart id', () => {
    const byChart = (id: string, chartId: string, songID?: string): SetlistItem => ({
      id, songTitle: 'Gig Book', chartId, ...(songID ? { songID } : {}), position: 0, notes: null,
    });
    const chartLists = [
      setlist('s1', 'u', [
        line('a', 'drv:abc', 'Gig Book'),
        byChart('b', 'nico/gig-book'), // a bundle import's line: the chart id and no song id
        byChart('c', 'nico/gig-book', 'drv:their-file'), // copied from another person's setlist: their Drive id
        byChart('d', 'nico/other-book'),
        byChart('e', 'nico/gig-book', 'drv:their-file#p2-3.e1'), // one song of a file: never the whole PDF
        { id: 'f', songTitle: 'Gig Book', position: 0, notes: null }, // title only
      ]),
      setlist('s2', 'v', [byChart('g', 'nico/gig-book')]),
      setlist('s3', 'u', [byChart('h', 'nico/gig-book')]),
    ];

    it('counts and names them with the lines known by Drive id, in the owner\'s setlists only', () => {
      expect(wholePdfLines(chartLists, 'u', 'abc', gigBook()).map((l) => `${l.setlistId}:${l.itemId}`))
        .toEqual(['s1:a', 's1:b', 's1:c', 's3:h']);
      expect(linesNamingWholePdf(chartLists, 'u', 'abc', gigBook())).toBe(4);
    });

    it('finds only the lines known by Drive id when the PDF has no chart id', () => {
      expect(wholePdfLines(chartLists, 'u', 'abc').map((l) => l.itemId)).toEqual(['a']);
      expect(wholePdfLines(chartLists, 'u', 'abc', { chartId: '', rows: [] }).map((l) => l.itemId)).toEqual(['a']);
    });

    it('a title-only line and a line of another chart id are never found through the shelf rows', () => {
      // `f` has the row's title and no chart id; `d` names another chart.
      expect(wholePdfLines(chartLists, 'u', 'abc', gigBook([ABC, SECOND])).map((l) => l.itemId)).not.toContain('f');
      expect(wholePdfLines(chartLists, 'u', 'abc', gigBook([ABC, SECOND])).map((l) => l.itemId)).not.toContain('d');
    });

    it('leaves out a line whose Drive id names another file the person holds under the same chart id: it opens that file', () => {
      // A bundle import can add a second file under one chart id; the line's own Drive id then picks between the two.
      const twoHeld = [setlist('s1', 'u', [
        line('a', 'drv:abc', 'Gig Book'),
        byChart('b', 'nico/gig-book'),
        byChart('c', 'nico/gig-book', 'drv:second'), // opens the second file
        byChart('d', 'nico/gig-book', 'drv:second#Old Title'), // the second file, by a title
        byChart('e', 'nico/gig-book', 'drv:their-file'), // not held: resolves by the chart id
        byChart('f', 'nico/gig-book', 'drv:abc'), // this file
      ])];
      // This file's row is titled otherwise than the lines, so no line is sent to it by its title.
      const rows = [held('abc', 'Gig Book, Friday'), SECOND];
      expect(wholePdfLines(twoHeld, 'u', 'abc', gigBook(rows)).map((l) => l.itemId)).toEqual(['a', 'b', 'e', 'f']);
      expect(linesNamingWholePdf(twoHeld, 'u', 'abc', gigBook(rows))).toBe(4);
    });

    describe('two files held under the chart id, and a line with the chart id and no Drive id of either', () => {
      const bare = (id: string, songTitle: string, songID?: string): SetlistItem => ({ ...byChart(id, 'nico/gig-book', songID), songTitle });
      const bareLists = [setlist('s1', 'u', [
        bare('a', 'Gig Book'), // this file's title
        bare('b', 'Gig Book, Sunday'), // the other file's title: it opens that file
        bare('c', 'Neither'), // no row of that title: the first row under the chart id, in shelf order
        bare('d', 'Gig Book, Sunday', 'drv:their-file'), // a Drive id not held, the other file's title
        bare('e', 'Gig Book', 'drv:their-file#Gig Book, Sunday'), // a Drive id not held, by a title
        bare('f', 'Gig Book, Sunday', 'drv:abc'), // this file by its Drive id, whatever the title
        // The other file by a title id (`drv:<file>#<title>`, saved when one chart was two rows): findShelfEntry
        // looks for the row of the line's title on the chart first, so with this file's title it opens this file.
        bare('g', 'Gig Book', 'drv:second#Old Title'),
        bare('h', 'Old Title', 'drv:second#Old Title'), // no row of that title: the file it names
        // And the other way: this file by a title id, on a line with the other file's title, opens the other file.
        bare('i', 'Gig Book, Sunday', 'drv:abc#Old Title'),
        line('k', 'drv:abc', 'Gig Book, Sunday'), // this file by its Drive id and no chart id
      ])];
      const found = (rows: SongSummary[]) => wholePdfLines(bareLists, 'u', 'abc', gigBook(rows)).map((l) => l.itemId);

      it('the line whose title is the other file\'s is left alone; the one whose title is this file\'s is counted', () => {
        expect(found([ABC, SECOND])).toEqual(['a', 'c', 'e', 'f', 'g', 'k']);
      });

      it('a title that is neither file\'s goes to the first of the two on the shelf', () => {
        expect(found([SECOND, ABC])).toEqual(['a', 'e', 'f', 'g', 'k']);
      });

      it('this file by a title id is left alone on a line with the other file\'s title, and counted by its plain Drive id', () => {
        expect(found([ABC, SECOND])).not.toContain('i');
        expect(found([ABC, SECOND])).toContain('f'); // `drv:abc` with the chart id: the file's own row
        expect(found([ABC, SECOND])).toContain('k'); // `drv:abc` with no chart id
        expect(repointWholePdfLines('abc', { id: 'e2', title: 'Wave', first: 7, last: 12 }, gigBook([ABC, SECOND]))([
          bare('i', 'Gig Book, Sunday', 'drv:abc#Old Title'),
        ])).toBeNull();
      });

      describe('against the app\'s own lookup over a whole shelf', () => {
        // Rows that are not under the PDF's chart id: another chart, a PDF with this PDF's title under another chart
        // id, a hosted chart with the other file's title.
        const otherChart = held('other', 'Other Book', 'nico/other-book');
        const sameTitle = held('twin', 'Gig Book', 'eric/gig-book');
        const hostedElsewhere = { title: 'Gig Book, Sunday', song_id: 'gig-book-sunday', chart_id: 'eric/sunday' } as SongSummary;
        // A hosted row under the PDF's own chart id, with the PDF's title.
        const hostedSame = { title: 'Gig Book', song_id: 'gig-book-hosted', chart_id: 'nico/gig-book' } as SongSummary;
        const around = (...middle: SongSummary[]) => [sameTitle, otherChart, ...middle, hostedElsewhere];
        const shelves: [string, SongSummary[]][] = [
          ['this file first', around(ABC, SECOND)],
          ['the other file first', around(SECOND, ABC)],
          ['this file alone under the chart id', around(ABC)],
          ['a hosted row of the chart before both', around(hostedSame, ABC, SECOND)],
          ['a hosted row of the chart after both', around(ABC, SECOND, hostedSame)],
        ];
        /** The lines the app opens on this PDF: `resolveRow`, what a setlist row is opened through. */
        const opened = (shelf: SongSummary[]) => bareLists[0].items
          .filter((item) => {
            const resolved = resolveRow(item, shelf);
            return resolved.held && resolved.holding.fileId === 'abc';
          })
          .map((item) => item.id);

        it.each(shelves)('%s: the lines found are the lines the app opens on this PDF', (_name, shelf) => {
          expect(found(heldRowsOfChart(shelf, ABC))).toEqual(opened(shelf));
        });

        it('the shelves differ in what they open, so the comparison is not empty', () => {
          const results = shelves.map(([, shelf]) => opened(shelf).join(''));
          expect(new Set(results).size).toBeGreaterThan(2);
          for (const [, shelf] of shelves) expect(opened(shelf)).toContain('k');
          expect(opened(shelves[0][1])).not.toContain('i');
          expect(opened(shelves[2][1])).toContain('i');
        });
      });

      it('with this file alone under the chart id, every one of them is counted', () => {
        expect(found([ABC])).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'k']);
      });
    });
  });

  describe('heldRowsOfChart', () => {
    const other = held('other', 'Other Book', 'nico/other-book');
    const hosted = { title: 'Gig Book', song_id: 'gig-book-hosted', chart_id: 'nico/gig-book' } as SongSummary;
    const none = held('none', 'No Chart Id', null);
    const shelf = [SECOND, other, ABC, hosted, none];

    it('is the shelf rows under the PDF\'s chart id, in shelf order', () => {
      expect(heldRowsOfChart(shelf, ABC)).toEqual([SECOND, ABC, hosted]);
      expect(heldRowsOfChart(shelf, other)).toEqual([other]);
    });

    it('is empty for a PDF with no chart id', () => {
      expect(heldRowsOfChart(shelf, none)).toEqual([]);
    });

    it('ends with the PDF\'s own row when the shelf does not hold it', () => {
      expect(heldRowsOfChart([SECOND, other], ABC)).toEqual([SECOND, ABC]);
      expect(heldRowsOfChart([], ABC)).toEqual([ABC]);
    });
  });
});

describe('repointWholePdfLines', () => {
  const whole: SetlistItem = {
    id: 'i1', songTitle: 'Gig Book', songID: 'drv:abc', chartId: 'nico/gig-book', pdfSha256: 'h', position: 0, notes: 'vamp',
    rendition: { title: 'Gig Book', concertKey: 'c', octaveOffset: 0 },
  };
  const ranged: SetlistItem = { id: 'i2', songTitle: 'Wave', songID: 'drv:abc#p2-3.e1', pdfPages: '2-3', position: 1, notes: null };
  const other: SetlistItem = { id: 'i3', songTitle: 'Other', songID: 'drv:xyz', position: 2, notes: null };
  const wave: CollectionEntry = { id: 'e2', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave' };

  it('points the whole-PDF line at the entry and touches nothing else on it', () => {
    const next = repointWholePdfLines('abc', wave)([whole, ranged, other])!;
    expect(next[0]).toEqual({ ...whole, songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', chartId: 'nico/wave' });
    expect(next[1]).toBe(ranged);
    expect(next[2]).toBe(other);
  });

  it('drops the line\'s chart id when the entry has none', () => {
    const next = repointWholePdfLines('abc', { id: 'e2', title: 'Wave', first: 7, last: 12 })([whole])!;
    expect('chartId' in next[0]).toBe(false);
    expect(next[0]).toMatchObject({ songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', notes: 'vamp', pdfSha256: 'h' });
  });

  it('repoints a line that names the file by a title, too', () => {
    const titled = { ...whole, songID: 'drv:abc#Old Title' };
    expect(repointWholePdfLines('abc', wave)([titled])![0].songID).toBe('drv:abc#p7-12.e2');
  });

  it('answers null when no line opens the file whole', () => {
    expect(repointWholePdfLines('abc', wave)([ranged, other])).toBeNull();
    expect(repointWholePdfLines('abc', wave)([])).toBeNull();
  });

  describe('a line that names the PDF by its chart id', () => {
    const byChart: SetlistItem = {
      id: 'i4', songTitle: 'Gig Book', chartId: 'nico/gig-book', position: 3, notes: 'from a bundle',
      rendition: { title: 'Gig Book', concertKey: 'c', octaveOffset: 0 },
    };

    it('is left alone when its Drive id names another file the person holds under the same chart id', () => {
      const second = { ...byChart, songID: 'drv:second' };
      expect(repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([second])).toBeNull();
      const next = repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([second, byChart])!;
      expect(next[0]).toBe(second);
      expect(next[1].songID).toBe('drv:abc#p7-12.e2');
    });

    it('with no Drive id of either held file, is left alone when its title is the other file\'s and repointed when it is this file\'s', () => {
      const sunday = { ...byChart, id: 'i5', songTitle: 'Gig Book, Sunday' };
      expect(repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([sunday])).toBeNull();
      const next = repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([sunday, byChart])!;
      expect(next[0]).toBe(sunday);
      expect(next[1]).toEqual({ ...byChart, songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', chartId: 'nico/wave' });
      // The other file first on the shelf: a title that is neither file's opens that one.
      const neither = { ...byChart, id: 'i6', songTitle: 'Neither' };
      expect(repointWholePdfLines('abc', wave, gigBook([SECOND, ABC]))([neither])).toBeNull();
      expect(repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([neither])![0].songID).toBe('drv:abc#p7-12.e2');
    });

    it('is pointed at the entry as a line known by Drive id is, and keeps everything else', () => {
      const next = repointWholePdfLines('abc', wave, gigBook())([byChart, whole, other])!;
      expect(next[0]).toEqual({ ...byChart, songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', chartId: 'nico/wave' });
      expect(next[1].songID).toBe('drv:abc#p7-12.e2');
      expect(next[2]).toBe(other);
    });

    it('is pointed at the entry when it carries another person\'s Drive id', () => {
      const copied = { ...byChart, songID: 'drv:their-file' };
      expect(repointWholePdfLines('abc', wave, gigBook([ABC, SECOND]))([copied])![0]).toMatchObject({
        songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', chartId: 'nico/wave', notes: 'from a bundle',
      });
    });

    it('is left alone when no chart id is given, or the line names another chart', () => {
      expect(repointWholePdfLines('abc', wave)([byChart])).toBeNull();
      expect(repointWholePdfLines('abc', wave, { chartId: 'nico/other-book', rows: [ABC] })([byChart])).toBeNull();
    });

    it('is left alone the second time: a repointed line no longer names the whole PDF', () => {
      const once = repointWholePdfLines('abc', wave, gigBook())([byChart, whole])!;
      expect(repointWholePdfLines('abc', wave, gigBook())(once)).toBeNull();
    });
  });
});

describe('the premise of ruling 3', () => {
  it('after the move, a line with a chart id resolves and an unrewritten line without one does not', () => {
    const collection: StoredCollection = {
      id: 'abc', title: 'Gig PDF', sha256: 'h', pages: 12, contentsId: 'c1', entries: [], nextEntry: 5,
      updatedAt: '2026-12-11T00:00:00Z', createdAt: '2026-12-01T00:00:00Z',
    };
    const shelf = [collectionEntryToSummary(
      collection, { id: 'e4', title: 'Wave', first: 8, last: 12, chartId: 'nico/wave' }, 'u',
    )];
    expect(resolveRow(wave, shelf).held).toBe(true);
    const bare: SetlistItem = {
      id: 'i1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', pdfSha256: 'h', pdfPages: '7-12', position: 0, notes: 'vamp',
    };
    expect(resolveRow(bare, shelf).held).toBe(false);
    expect(resolveRow({ ...bare, songID: 'drv:abc#p8-12.e4' }, shelf).held).toBe(true);
  });
});
