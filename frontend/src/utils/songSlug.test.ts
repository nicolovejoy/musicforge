import { describe, it, expect } from 'vitest';
import { toSongSlug, findSongBySlug, songSlugOfPath } from './songSlug';
import type { SongSummary } from '@/types/catalog';

describe('toSongSlug', () => {
  it('converts basic title to slug', () => {
    expect(toSongSlug('All The Things You Are')).toBe('all-the-things-you-are');
  });

  it('handles apostrophes (curly)', () => {
    expect(toSongSlug("I've Got Rhythm")).toBe('ive-got-rhythm');
  });

  it('handles apostrophes (straight)', () => {
    expect(toSongSlug("I've Got Rhythm")).toBe('ive-got-rhythm');
  });

  it('handles "and" in titles', () => {
    expect(toSongSlug('Body and Soul')).toBe('body-and-soul');
  });

  it('handles special characters', () => {
    expect(toSongSlug('Take the "A" Train')).toBe('take-the-a-train');
  });

  it('handles multiple spaces', () => {
    expect(toSongSlug('Blue   Bossa')).toBe('blue-bossa');
  });

  it('handles leading/trailing spaces', () => {
    expect(toSongSlug('  Autumn Leaves  ')).toBe('autumn-leaves');
  });

  it('handles numbers', () => {
    expect(toSongSlug('Take 5')).toBe('take-5');
  });

  it('handles empty string', () => {
    expect(toSongSlug('')).toBe('');
  });

  it('handles single word', () => {
    expect(toSongSlug('Misty')).toBe('misty');
  });
});

describe('findSongBySlug', () => {
  const catalog: SongSummary[] = [
    { title: 'All The Things You Are', default_key: 'af' },
    { title: "I've Got Rhythm", default_key: 'bf' },
    { title: 'Body and Soul', default_key: 'df' },
    { title: 'Misty', default_key: 'ef' },
  ];

  it('finds song by exact slug', () => {
    const song = findSongBySlug(catalog, 'all-the-things-you-are');
    expect(song?.title).toBe('All The Things You Are');
  });

  it('finds song with apostrophe', () => {
    const song = findSongBySlug(catalog, 'ive-got-rhythm');
    expect(song?.title).toBe("I've Got Rhythm");
  });

  it('handles case insensitivity in slug lookup', () => {
    const song = findSongBySlug(catalog, 'ALL-THE-THINGS-YOU-ARE');
    expect(song?.title).toBe('All The Things You Are');
  });

  it('returns undefined for non-existent song', () => {
    const song = findSongBySlug(catalog, 'non-existent-song');
    expect(song).toBeUndefined();
  });

  it('returns undefined for empty catalog', () => {
    const song = findSongBySlug([], 'misty');
    expect(song).toBeUndefined();
  });

  it('finds single-word titles', () => {
    const song = findSongBySlug(catalog, 'misty');
    expect(song?.title).toBe('Misty');
  });
});

describe('songSlugOfPath', () => {
  it('reads the slug of a /song/:slug path', () => {
    expect(songSlugOfPath('/song/mock-wave')).toBe('mock-wave');
  });

  it('lower-cases, as the catalog lookup does', () => {
    expect(songSlugOfPath('/song/Mock-Wave')).toBe('mock-wave');
  });

  it('drops one trailing slash', () => {
    expect(songSlugOfPath('/song/mock-wave/')).toBe('mock-wave');
    expect(songSlugOfPath('/song/mock-wave//')).toBeNull();
  });

  it('decodes percent-escapes', () => {
    expect(songSlugOfPath('/song/mock%2Dwave')).toBe('mock-wave');
    expect(songSlugOfPath('/song/Fran%C3%A7ais')).toBe('français');
  });

  it('is null for a malformed escape, and does not throw', () => {
    expect(songSlugOfPath('/song/%E0%A4%A')).toBeNull();
  });

  it('is null for any other path', () => {
    for (const pathname of ['', '/', '/song', '/song/', '/songs/wave', '/song/wave/print', '/setlist/abc', '/browse', 'song/wave']) {
      expect(songSlugOfPath(pathname)).toBeNull();
    }
  });
});
