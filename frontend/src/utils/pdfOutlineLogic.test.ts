import { describe, expect, it } from 'vitest';
import {
  COLLECTION_MIN_ENTRIES,
  entriesFromOutline,
  holdsManySongs,
  isContentsBookmark,
  rangesFromStarts,
  splitBookmarkKey,
  type OutlineNode,
} from './pdfOutlineLogic';

const leaf = (title: string, page: number | null): OutlineNode => ({ title, page, children: [] });

describe('entriesFromOutline', () => {
  it('takes the leaves in page order; each runs to the page before the next one starts', () => {
    const nodes = [
      { title: 'A', page: 1, children: [leaf('All of Me', 2), leaf('Autumn Leaves', 4)] },
      leaf('Blue Bossa', 4),
      leaf('Wave', 7),
    ];
    expect(entriesFromOutline(nodes, 12)).toEqual({ dropped: 0, entries: [
      { title: 'All of Me', first: 2, last: 3, pageKey: '' },
      { title: 'Autumn Leaves', first: 4, last: 4, pageKey: '' }, // the next starts on the same page
      { title: 'Blue Bossa', first: 4, last: 6, pageKey: '' },
      { title: 'Wave', first: 7, last: 12, pageKey: '' }, // the last runs to the end
    ] });
  });
  it('drops unresolved, out-of-range and blank leaves and counts them', () => {
    expect(entriesFromOutline([leaf('X', null), leaf('Y', 13), leaf('  ', 2), leaf('Z', 3)], 12))
      .toEqual({ dropped: 3, entries: [{ title: 'Z', first: 3, last: 12, pageKey: '' }] });
  });
  it('sorts by start page, keeping outline order on a tie', () => {
    expect(entriesFromOutline([leaf('Late', 9), leaf('Early', 2), leaf('Early 2', 2)], 10).entries.map((e) => e.title))
      .toEqual(['Early', 'Early 2', 'Late']);
  });
  it('collapses whitespace in titles', () => {
    expect(entriesFromOutline([leaf('  Body  and\tSoul ', 1)], 1).entries[0].title).toBe('Body and Soul');
  });
  it('entries carry the bookmark key', () => {
    expect(entriesFromOutline([leaf('Wave - D', 1)], 3).entries[0]).toEqual({ title: 'Wave', first: 1, last: 3, pageKey: 'd' });
  });
  it('handles 400 leaves', () => {
    const nodes = Array.from({ length: 400 }, (_, i) => leaf(`Song ${i + 1}`, i + 1));
    const { entries } = entriesFromOutline(nodes, 400);
    expect(entries).toHaveLength(400);
    expect(entries[399]).toEqual({ title: 'Song 400', first: 400, last: 400, pageKey: '' });
  });
  it('gives no entries for an empty outline', () => {
    expect(entriesFromOutline([], 5)).toEqual({ entries: [], dropped: 0 });
  });
});

describe('contents bookmarks', () => {
  it('isContentsBookmark matches the whole title, any case', () => {
    expect(isContentsBookmark('Table of Contents')).toBe(true);
    expect(isContentsBookmark('contents')).toBe(true);
    expect(isContentsBookmark('INDEX')).toBe(true);
    expect(isContentsBookmark('Index of Love')).toBe(false);
    expect(isContentsBookmark('Contents Under Pressure')).toBe(false);
    expect(isContentsBookmark('')).toBe(false);
  });
  it('makes no entry but still ends the song before it', () => {
    expect(entriesFromOutline([leaf('A', 1), leaf('Index', 5)], 6))
      .toEqual({ dropped: 0, entries: [{ title: 'A', first: 1, last: 4, pageKey: '' }] });
  });
  it('matches after whitespace collapse and trim', () => {
    expect(entriesFromOutline([leaf('A', 1), leaf('  table   of\tcontents ', 3)], 6).entries)
      .toEqual([{ title: 'A', first: 1, last: 2, pageKey: '' }]);
  });
  it('leaves out one with no page, and does not count it as dropped', () => {
    expect(entriesFromOutline([leaf('Contents', null), leaf('A', 1), leaf('Contents', 99)], 6))
      .toEqual({ dropped: 0, entries: [{ title: 'A', first: 1, last: 6, pageKey: '' }] });
  });
  it('a title that merely contains the word is a song', () => {
    expect(entriesFromOutline([leaf('Index of Love', 1), leaf('Contents Under Pressure', 2)], 3).entries.map((e) => e.title))
      .toEqual(['Index of Love', 'Contents Under Pressure']);
  });
  it('a contents bookmark and one song is not a collection', () => {
    expect(holdsManySongs([leaf('Table of Contents', 1), leaf('One', 2)], 4)).toBe(false);
  });
});

describe('bookmarks that shorten to one title', () => {
  it('a pair in two keys keeps the key in each title and in its pageKey', () => {
    expect(entriesFromOutline([leaf('Devil in Disguise - E', 3), leaf('Devil in Disguise - G', 5)], 8).entries).toEqual([
      { title: 'Devil in Disguise - E', first: 3, last: 4, pageKey: 'e' },
      { title: 'Devil in Disguise - G', first: 5, last: 8, pageKey: 'g' },
    ]);
  });
  it('a triple keeps all three', () => {
    expect(entriesFromOutline([leaf('Wave - C', 1), leaf('Wave - D', 2), leaf('Wave - F', 3)], 4).entries.map((e) => [e.title, e.pageKey]))
      .toEqual([['Wave - C', 'c'], ['Wave - D', 'd'], ['Wave - F', 'f']]);
  });
  it('compares loosely: case, punctuation and a leading article', () => {
    expect(entriesFromOutline([leaf("The Girl's Song - E", 1), leaf('girls song - G', 2)], 3).entries.map((e) => e.title))
      .toEqual(["The Girl's Song - E", 'girls song - G']);
  });
  it('a member with no key keeps its title and the other gets its full title back', () => {
    expect(entriesFromOutline([leaf('Devil in Disguise', 1), leaf('Devil in Disguise - G', 2)], 4).entries).toEqual([
      { title: 'Devil in Disguise', first: 1, last: 1, pageKey: '' },
      { title: 'Devil in Disguise - G', first: 2, last: 4, pageKey: 'g' },
    ]);
  });
  it('a single keyed bookmark is shortened as before', () => {
    expect(entriesFromOutline([leaf('Autumn Leaves - Gm', 1), leaf('Blue Bossa - Cm', 2)], 3).entries).toEqual([
      { title: 'Autumn Leaves', first: 1, last: 1, pageKey: 'gm' },
      { title: 'Blue Bossa', first: 2, last: 3, pageKey: 'cm' },
    ]);
  });
  it('only the clashing group keeps its keys; ranges and order are unchanged', () => {
    expect(entriesFromOutline([leaf('Zed - A', 1), leaf('Wave - D', 2), leaf('Wave - F', 4)], 6).entries).toEqual([
      { title: 'Zed', first: 1, last: 1, pageKey: 'a' },
      { title: 'Wave - D', first: 2, last: 3, pageKey: 'd' },
      { title: 'Wave - F', first: 4, last: 6, pageKey: 'f' },
    ]);
  });
  it('a contents bookmark takes no part in the grouping', () => {
    expect(entriesFromOutline([leaf('Index - A', 1), leaf('Index', 2), leaf('Zed', 3)], 4).entries.map((e) => e.title))
      .toEqual(['Index', 'Zed']);
  });
});

describe('rangesFromStarts', () => {
  it('gives each start the pages up to the next start', () => {
    expect(rangesFromStarts([2, 4, 4, 7], 12)).toEqual([
      { first: 2, last: 3 }, { first: 4, last: 4 }, { first: 4, last: 6 }, { first: 7, last: 12 },
    ]);
    expect(rangesFromStarts([], 12)).toEqual([]);
    expect(rangesFromStarts([1], 1)).toEqual([{ first: 1, last: 1 }]);
  });
});

describe('splitBookmarkKey', () => {
  it('reads a key written at the end of a bookmark, as Eric writes them', () => {
    expect(splitBookmarkKey('All of Me - C')).toEqual({ title: 'All of Me', pageKey: 'c' });
    expect(splitBookmarkKey('Autumn Leaves - Gm')).toEqual({ title: 'Autumn Leaves', pageKey: 'gm' });
    expect(splitBookmarkKey('Blue Bossa - Cm')).toEqual({ title: 'Blue Bossa', pageKey: 'cm' });
    expect(splitBookmarkKey('Stella - Bb')).toEqual({ title: 'Stella', pageKey: 'bf' });
    expect(splitBookmarkKey('Song - Fs')).toEqual({ title: 'Song', pageKey: 'gf' });
    expect(splitBookmarkKey('Take Five - Ebm')).toEqual({ title: 'Take Five', pageKey: 'efm' });
    expect(splitBookmarkKey('Rhythm-a-Ning')).toEqual({ title: 'Rhythm-a-Ning', pageKey: '' });
    expect(splitBookmarkKey('Opus - One')).toEqual({ title: 'Opus - One', pageKey: '' });
  });
  it('leaves a key that is not a page-key choice in the title', () => {
    expect(splitBookmarkKey('Song - Cb')).toEqual({ title: 'Song - Cb', pageKey: '' });
  });
});

describe('COLLECTION_MIN_ENTRIES', () => {
  it('is two', () => {
    expect(COLLECTION_MIN_ENTRIES).toBe(2);
  });
});

describe('holdsManySongs', () => {
  it('is true when the outline gives at least two songs on a file of known length', () => {
    expect(holdsManySongs([leaf('One', 1), leaf('Two', 3)], 4)).toBe(true);
  });
  it('is false for one song, no outline, or an unknown page count', () => {
    expect(holdsManySongs([leaf('One', 1), leaf('Gone', null)], 4)).toBe(false);
    expect(holdsManySongs(null, 4)).toBe(false);
    expect(holdsManySongs(undefined, 4)).toBe(false);
    expect(holdsManySongs([leaf('One', 1), leaf('Two', 3)], null)).toBe(false);
  });
});
