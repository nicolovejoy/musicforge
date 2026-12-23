import { describe, it, expect } from 'vitest';
import {
  findLookalikeBook,
  looksLikeLine,
  MIN_SONGS_FOR_OVERLAP,
  nearTitleKey,
  sameBytesLine,
  SONG_OVERLAP_BAR,
  songOverlap,
  titleHeldLine,
  uploadHold,
} from './duplicateBookLogic';
import type { HeldBook } from './removeBookLogic';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const titles = (n: number, prefix = 'Song ') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const keys = (list: string[]) => list.map((t) => t.trim().toLowerCase());
const bookOf = (over: Partial<HeldBook> & { songs?: string[] } = {}): HeldBook => {
  const { songs, ...rest } = over;
  const list = songs ?? titles(10);
  return { id: 'abc', title: 'Country Book', sha256: SHA_A, songCount: list.length, lineCount: 0, songTitleKeys: keys(list), ...rest };
};

describe('nearTitleKey', () => {
  it.each(['Country Book (1)', 'Country Book copy', 'Copy of Country Book', 'country book v2', 'Country Book - Copy (2)'])(
    '%s is the key of Country Book',
    (title) => {
      expect(nearTitleKey(title)).toBe(nearTitleKey('Country Book'));
      expect(nearTitleKey(title)).toBe('country book');
    },
  );

  it('drops suffixes repeatedly from the end', () => {
    expect(nearTitleKey('Country Book v2.1 copy 3 (2)')).toBe('country book');
    expect(nearTitleKey('Copy of Country Book (1)')).toBe('country book');
  });

  it('drops a leading "Copy of " repeatedly, as Drive does for a copy of a copy', () => {
    expect(nearTitleKey('Copy of Copy of Country Book')).toBe('country book');
    expect(nearTitleKey('Copy of Copy of Country Book (1)')).toBe('country book');
    expect(nearTitleKey('Copy of Copy of Country Book')).toBe(nearTitleKey('Country Book'));
  });

  it('leaves a title that is only "Copy of" as it is', () => {
    expect(nearTitleKey('Copy of')).toBe('copy of');
    expect(nearTitleKey('Copy of Copy of')).toBe('copy of');
  });

  it.each(['Country Book Vol 2', 'Country Book 2', 'Country Book 2024', 'Country Books'])('%s is kept apart from Country Book', (title) => {
    expect(nearTitleKey(title)).not.toBe(nearTitleKey('Country Book'));
  });

  it('is empty for an empty title, and never strips a title to nothing', () => {
    expect(nearTitleKey('')).toBe('');
    expect(nearTitleKey('   ')).toBe('');
    expect(nearTitleKey('Copy')).toBe('copy');
    expect(nearTitleKey('(1)')).toBe('(1)');
  });
});

describe('songOverlap', () => {
  it('is the share of held keys present among the new titles, case ignored', () => {
    expect(songOverlap(keys(titles(10)), titles(8, 'SONG '))).toBe(0.8);
    expect(songOverlap(keys(titles(10)), ['SONG 1', ' song 2 ', 'Song 3', 'Other'])).toBeCloseTo(0.3);
  });

  it('is 0 when either side is empty', () => {
    expect(songOverlap([], ['a'])).toBe(0);
    expect(songOverlap(['a'], [])).toBe(0);
  });

  it('counts distinct keys on both sides', () => {
    expect(songOverlap(['a', 'a', 'b'], ['A', 'a'])).toBe(0.5);
  });
});

describe('findLookalikeBook', () => {
  it('has the ruled numbers', () => {
    expect(MIN_SONGS_FOR_OVERLAP).toBe(5);
    expect(SONG_OVERLAP_BAR).toBe(0.8);
  });

  it('matches a near title', () => {
    const b = bookOf();
    expect(findLookalikeBook([b], { title: 'Country Book (1)', sha256: SHA_B })).toBe(b);
    expect(findLookalikeBook([b], { title: 'Copy of Country Book', sha256: SHA_B })).toBe(b);
  });

  it('does not match a different title, a bare number, or an empty title', () => {
    const b = bookOf();
    expect(findLookalikeBook([b], { title: 'Country Book 2', sha256: SHA_B })).toBeUndefined();
    expect(findLookalikeBook([b], { title: 'Country Book Vol 2', sha256: SHA_B })).toBeUndefined();
    expect(findLookalikeBook([bookOf({ title: '' })], { title: '', sha256: SHA_B })).toBeUndefined();
    expect(findLookalikeBook([bookOf({ title: '' })], { title: '(1)', sha256: SHA_B })).toBeUndefined();
  });

  it('skips an exact title, and the same bytes', () => {
    const b = bookOf();
    expect(findLookalikeBook([b], { title: ' country BOOK ', sha256: SHA_B })).toBeUndefined();
    expect(findLookalikeBook([b], { title: 'Country Book (1)', sha256: SHA_A })).toBeUndefined();
  });

  it('matches by songs: 8 of 10 asks, 7 of 10 does not, case differences count', () => {
    const b = bookOf({ title: 'Gig Book' });
    expect(findLookalikeBook([b], { title: 'Other', sha256: SHA_B, songTitles: titles(8, 'SONG ') })).toBe(b);
    expect(findLookalikeBook([b], { title: 'Other', sha256: SHA_B, songTitles: titles(7) })).toBeUndefined();
    expect(findLookalikeBook([b], { title: 'Other', sha256: SHA_B, songTitles: titles(8) })).toBe(b);
  });

  it('does not ask for a different PDF that shares 3 of 40 songs', () => {
    const b = bookOf({ title: 'Gig Book', songs: titles(40) });
    expect(findLookalikeBook([b], { title: 'Other', sha256: SHA_B, songTitles: [...titles(3), ...titles(37, 'New ')] })).toBeUndefined();
  });

  it('does not ask for a held PDF of 2 songs fully contained (the floor)', () => {
    const b = bookOf({ title: 'Tiny', songs: titles(2) });
    expect(findLookalikeBook([b], { title: 'Other', sha256: SHA_B, songTitles: titles(30) })).toBeUndefined();
    const four = bookOf({ title: 'Four', songs: titles(4) });
    expect(findLookalikeBook([four], { title: 'Other', sha256: SHA_B, songTitles: titles(30) })).toBeUndefined();
    const five = bookOf({ title: 'Five', songs: titles(5) });
    expect(findLookalikeBook([five], { title: 'Other', sha256: SHA_B, songTitles: titles(30) })).toBe(five);
  });

  it('a held PDF with no songTitleKeys never matches by songs', () => {
    const { songTitleKeys: _unused, ...bare } = bookOf({ title: 'Gig Book' });
    void _unused;
    expect(findLookalikeBook([bare], { title: 'Other', sha256: SHA_B, songTitles: titles(10) })).toBeUndefined();
  });

  it('a file with no song titles never matches by songs', () => {
    expect(findLookalikeBook([bookOf({ title: 'Gig Book' })], { title: 'Other', sha256: SHA_B })).toBeUndefined();
  });
});

describe('uploadHold', () => {
  const b = bookOf();

  it('same bytes win over the title', () => {
    expect(uploadHold({ title: 'Country Book', sha256: SHA_A }, [], [b])).toEqual({ kind: 'sameBytes', title: 'Country Book' });
    expect(uploadHold({ title: 'Country Book (1)', sha256: SHA_A }, [], [b])).toEqual({ kind: 'sameBytes', title: 'Country Book' });
  });

  it('same bytes as a held single chart', () => {
    expect(uploadHold({ title: 'Anything', sha256: SHA_A }, [{ title: 'Solo', sha256: SHA_A }], [])).toEqual({ kind: 'sameBytes', title: 'Solo' });
  });

  it('names a held PDF, not one of its songs, for the same bytes', () => {
    const held = [{ title: 'Song 1', sha256: SHA_A, inCollection: true }];
    expect(uploadHold({ title: 'Anything', sha256: SHA_A }, held, [b])).toEqual({ kind: 'sameBytes', title: 'Country Book' });
  });

  it('an exact title returns olderBook, never looksLike', () => {
    expect(uploadHold({ title: ' country book ', sha256: SHA_B }, [], [b])).toEqual({ kind: 'olderBook', book: b });
    expect(uploadHold({ title: 'Country Book', sha256: SHA_B, songTitles: titles(10) }, [], [b])).toEqual({ kind: 'olderBook', book: b });
  });

  it('a near title returns looksLike', () => {
    expect(uploadHold({ title: 'Country Book (1)', sha256: SHA_B }, [], [b])).toEqual({ kind: 'looksLike', book: b });
  });

  it('a file with no hash cannot be the same bytes; the title decides', () => {
    expect(uploadHold({ title: 'Country Book', sha256: null }, [], [b])).toEqual({ kind: 'olderBook', book: b });
  });

  it('is null when nothing is held against it', () => {
    expect(uploadHold({ title: 'New Book', sha256: SHA_B }, [{ title: 'Solo', sha256: SHA_A }], [b])).toBeNull();
    expect(uploadHold({ title: 'New Book', sha256: SHA_B }, [], [])).toBeNull();
  });
});

describe('the lines', () => {
  it('looksLikeLine, with the song count', () => {
    expect(looksLikeLine({ title: 'Country Book', songCount: 246 })).toBe(
      'This looks like Country Book, which you already have with 246 songs. Remove the older one to import this one.',
    );
    expect(looksLikeLine({ title: 'Country Book', songCount: 1 })).toBe(
      'This looks like Country Book, which you already have with 1 song. Remove the older one to import this one.',
    );
  });

  it('sameBytesLine', () => {
    expect(sameBytesLine('Country Book')).toBe('You already have this exact file, as Country Book.');
    expect(sameBytesLine(' ')).toBe('You already have this exact file, as this PDF.');
  });

  it('titleHeldLine, with the song count', () => {
    expect(titleHeldLine({ title: 'Country Book', songCount: 246 })).toBe(
      'You have a PDF called Country Book with 246 songs. Give this one another title, or remove that PDF first.',
    );
    expect(titleHeldLine({ title: 'Country Book', songCount: 1 })).toBe(
      'You have a PDF called Country Book with 1 song. Give this one another title, or remove that PDF first.',
    );
  });

  it('never reads a title as a pattern', () => {
    expect(sameBytesLine('$& {count}')).toBe('You already have this exact file, as $& {count}.');
    expect(looksLikeLine({ title: '{count}', songCount: 2 })).toBe(
      'This looks like {count}, which you already have with 2 songs. Remove the older one to import this one.',
    );
  });
});
