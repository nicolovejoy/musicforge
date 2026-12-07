import { describe, it, expect } from 'vitest';
import {
  chartPublisher, collectionEntrySongId, driveFileIdOf, driveSongId, entryIdOfSongId, formatPageRange, isDriveSongId,
  pageRangeOfSongId, parsePageRange, plainEntrySongId, refFromRow, songIdNames,
} from './chartRef';

describe('drv: song ids', () => {
  it('recognises, builds and parses a Drive song id', () => {
    expect(isDriveSongId('drv:abc')).toBe(true);
    expect(isDriveSongId('2024-01-01T00:00:00.000000Z')).toBe(false);
    expect(isDriveSongId(null)).toBe(false);
    expect(isDriveSongId(undefined)).toBe(false);
    expect(driveSongId('abc')).toBe('drv:abc');
    expect(driveFileIdOf('drv:abc')).toBe('abc');
    expect(driveFileIdOf('catalog-id')).toBeNull();
    expect(driveFileIdOf(null)).toBeNull();
  });
  it('a saved Drive rendition id (`drv:<file>#<title>`, written before one row per Core) still names its Drive file', () => {
    const id = 'drv:abc#Spring Is Here (Bill Evans)';
    expect(isDriveSongId(id)).toBe(true);
    expect(driveFileIdOf(id)).toBe('abc');
    // A title with a '#' still parses to the file id: the first '#' ends it.
    expect(driveFileIdOf('drv:abc#No. #2')).toBe('abc');
    // A row written from it is a Drive ref on the file, its title the tiebreak.
    expect(refFromRow({ songTitle: 'Spring Is Here (Bill Evans)', songID: id }))
      .toEqual({ kind: 'drive', fileId: 'abc', title: 'Spring Is Here (Bill Evans)' });
  });
  it('the false branch keeps the string type (the predicate is not unsound)', () => {
    // Would not compile if `!isDriveSongId(s)` narrowed `s` to null.
    const upperIfNotDrive = (s: string | null): string => {
      if (!isDriveSongId(s) && s !== null) return s.toUpperCase();
      return 'drive';
    };
    expect(upperIfNotDrive('abc')).toBe('ABC');
    expect(upperIfNotDrive('drv:x')).toBe('drive');
  });
  it('chartPublisher takes the part before the slash', () => {
    expect(chartPublisher('eric/ghost')).toBe('eric');
    expect(chartPublisher('noslash')).toBe('noslash');
  });
});

describe('refFromRow: the first shape that matches', () => {
  it('1. chartId present is canonical, and keeps the row songID as a hint', () => {
    expect(refFromRow({ songTitle: 'Blue', chartId: 'nico/blue', songID: 'drv:f1' }))
      .toEqual({ kind: 'chart', chartId: 'nico/blue', title: 'Blue', songID: 'drv:f1' });
    expect(refFromRow({ songTitle: 'Blue', chartId: 'nico/blue' }))
      .toEqual({ kind: 'chart', chartId: 'nico/blue', title: 'Blue' });
  });
  it('2. a catalog songID is a hosted chart', () => {
    expect(refFromRow({ songTitle: 'All of Me', songID: 'id-allofme' }))
      .toEqual({ kind: 'catalog', songID: 'id-allofme', title: 'All of Me' });
  });
  it('3. a drv: songID is a Drive file', () => {
    expect(refFromRow({ songTitle: 'Blue', songID: 'drv:f1' }))
      .toEqual({ kind: 'drive', fileId: 'f1', title: 'Blue' });
  });
  it('4. null, empty or absent songID is a title-only row', () => {
    expect(refFromRow({ songTitle: 'Blue' })).toEqual({ kind: 'title', title: 'Blue' });
    expect(refFromRow({ songTitle: 'Blue', songID: null })).toEqual({ kind: 'title', title: 'Blue' });
    expect(refFromRow({ songTitle: 'Blue', songID: '' })).toEqual({ kind: 'title', title: 'Blue' });
  });
  it('a bare "drv:" is a Drive ref with an empty file id (it can never match a file)', () => {
    expect(refFromRow({ songTitle: 'Blue', songID: 'drv:' })).toEqual({ kind: 'drive', fileId: '', title: 'Blue' });
  });
});

describe('page ranges', () => {
  it('formats and parses', () => {
    expect(formatPageRange({ first: 12, last: 13 })).toBe('12-13');
    expect(parsePageRange('12-13')).toEqual({ first: 12, last: 13 });
    expect(parsePageRange('7-7')).toEqual({ first: 7, last: 7 });
    for (const bad of ['13-12', '0-3', 'p1-2', '1-', '', null, undefined, '1.5-2']) expect(parsePageRange(bad)).toBeNull();
  });
  it('builds and reads an entry song id', () => {
    expect(collectionEntrySongId('abc', { first: 3, last: 5 })).toBe('drv:abc#p3-5');
    expect(pageRangeOfSongId('drv:abc#p3-5')).toEqual({ first: 3, last: 5 });
    expect(driveFileIdOf('drv:abc#p3-5')).toBe('abc');
    for (const id of ['drv:abc#Wave', 'drv:abc', 'id-1', 'drv:abc#p3-5x', 'drv:abc#p5-3', null]) expect(pageRangeOfSongId(id)).toBeNull();
  });
  it('a row naming an entry gives a drive ref with its pages; a legacy rendition id does not', () => {
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:abc#p3-5' })).toEqual({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 3, last: 5 } });
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:abc#Wave' })).toEqual({ kind: 'drive', fileId: 'abc', title: 'Wave' });
  });
});

describe('an entry song id with its entry id (ruled 2026-12-07)', () => {
  it('builds the entry-id form when handed an entry id, the plain form without', () => {
    expect(collectionEntrySongId('abc', { first: 5, last: 5 }, 'e7')).toBe('drv:abc#p5-5.e7');
    expect(collectionEntrySongId('abc', { first: 5, last: 5 })).toBe('drv:abc#p5-5');
  });
  it('reads the range and the file of both forms', () => {
    expect(pageRangeOfSongId('drv:abc#p3-5.e12')).toEqual({ first: 3, last: 5 });
    expect(pageRangeOfSongId('drv:abc#p3-5')).toEqual({ first: 3, last: 5 });
    expect(driveFileIdOf('drv:abc#p3-5.e12')).toBe('abc');
    for (const id of ['drv:abc#p3-5.', 'drv:abc#p5-3.e1', 'drv:abc#p3-5x.e1', 'drv:abc#Wave.e1']) expect(pageRangeOfSongId(id)).toBeNull();
  });
  it('reads the entry id: null for the plain form and for anything that is not an entry song id', () => {
    expect(entryIdOfSongId('drv:abc#p3-5.e12')).toBe('e12');
    expect(entryIdOfSongId('drv:abc#p3-5.my.id')).toBe('my.id');
    for (const id of ['drv:abc#p3-5', 'drv:abc#p3-5.', 'drv:abc#Wave.e1', 'drv:abc', 'id-1', null, undefined]) expect(entryIdOfSongId(id)).toBeNull();
  });
  it('the plain form of an entry song id; null for any other id', () => {
    expect(plainEntrySongId('drv:abc#p3-5.e12')).toBe('drv:abc#p3-5');
    expect(plainEntrySongId('drv:abc#p3-5')).toBe('drv:abc#p3-5');
    for (const id of ['drv:abc', 'drv:abc#Wave', 'id-1', null]) expect(plainEntrySongId(id)).toBeNull();
  });
  it('a stored id names a row by the same id, and a stored plain form names the entries on its pages', () => {
    expect(songIdNames('drv:abc#p5-5.e7', 'drv:abc#p5-5.e7')).toBe(true);
    expect(songIdNames('drv:abc#p5-5', 'drv:abc#p5-5.e7')).toBe(true);
    expect(songIdNames('drv:abc#p5-5', 'drv:abc#p5-5')).toBe(true);
    expect(songIdNames('id-1', 'id-1')).toBe(true);
    // An entry-id form names its own entry only: never another entry on the pages, never the plain form.
    expect(songIdNames('drv:abc#p5-5.e7', 'drv:abc#p5-5.e8')).toBe(false);
    expect(songIdNames('drv:abc#p5-5.e7', 'drv:abc#p5-5')).toBe(false);
    expect(songIdNames('drv:abc#p5-5', 'drv:abc#p5-6.e7')).toBe(false);
    expect(songIdNames('drv:abc#p5-5', 'drv:xyz#p5-5.e7')).toBe(false);
    expect(songIdNames('drv:abc', 'drv:abc#p5-5.e7')).toBe(false);
    expect(songIdNames(null, null)).toBe(false);
    expect(songIdNames('', '')).toBe(false);
  });
  it('a row naming an entry by the entry-id form gives a drive ref with its pages and its entry id', () => {
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:abc#p3-5.e2' }))
      .toEqual({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 3, last: 5 }, entryId: 'e2' });
  });
});
