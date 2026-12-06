import { describe, it, expect } from 'vitest';
import { CONTENTS_FORMAT, CONTENTS_VERSION, entryIds, parseContents, serializeContents } from './collectionLogic';
import type { CollectionEntry } from './driveTypes';

const e1: CollectionEntry = { id: 'e1', title: 'All of Me', first: 2, last: 3, chartId: 'nico/all-of-me', key: 'c', writtenFor: 'Bb' };
const e2: CollectionEntry = { id: 'e2', title: 'Blue Bossa', first: 4, last: 4 };

function contents(extra: Record<string, unknown>): string {
  return JSON.stringify({ format: CONTENTS_FORMAT, version: CONTENTS_VERSION, ...extra });
}

describe('serializeContents and parseContents', () => {
  it('names the format and version', () => {
    expect(CONTENTS_FORMAT).toBe('musicforge.pdfContents');
    expect(CONTENTS_VERSION).toBe(1);
  });

  it('round-trips two entries', () => {
    const c = { sha256: 'abc123', pages: 12, entries: [e1, e2], nextEntry: 3 };
    expect(parseContents(serializeContents(c))).toEqual(c);
  });

  it('writes the file with pdfSha256 and the entries as given', () => {
    const json = JSON.parse(serializeContents({ sha256: 'h', pages: 12, entries: [e1], nextEntry: 5 }));
    expect(json).toEqual({ format: 'musicforge.pdfContents', version: 1, pdfSha256: 'h', pages: 12, nextEntry: 5, entries: [e1] });
  });

  it('round-trips a file with no hash and no page count', () => {
    const c = { entries: [e2], nextEntry: 3 };
    expect(parseContents(serializeContents(c))).toEqual(c);
  });

  it('returns null for text that is not JSON', () => {
    expect(parseContents('not json')).toBeNull();
  });

  it('returns null for another format', () => {
    expect(parseContents('{"format":"other","version":1}')).toBeNull();
  });

  it('returns null for a version it does not know', () => {
    expect(parseContents(contents({ version: 2, entries: [e1] }))).toBeNull();
  });

  it('returns null when the JSON is not an object', () => {
    expect(parseContents('[]')).toBeNull();
    expect(parseContents('null')).toBeNull();
  });

  it('reads a file with no entries list as an empty one', () => {
    expect(parseContents(contents({}))).toEqual({ entries: [], nextEntry: 1 });
  });

  it('drops an entry with a blank title', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, title: '   ' }] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops an entry whose first page is after its last', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, first: 5, last: 4 }] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops an entry whose first page is below 1', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, first: 0, last: 2 }] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops an entry whose pages are not whole numbers', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, first: 1.5, last: 3 }, { ...e2, id: 'e3', first: '2', last: 3 }] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops an entry whose id repeats an earlier entry', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, id: 'e1' }] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops an entry with no id', () => {
    const { id: _id, ...noId } = e2;
    void _id;
    const c = parseContents(contents({ entries: [e1, noId] }));
    expect(c?.entries).toEqual([e1]);
  });

  it('drops a writtenFor outside C, Bb, Eb and bass and keeps the entry', () => {
    const c = parseContents(contents({ entries: [{ ...e1, writtenFor: 'F' }] }));
    expect(c?.entries).toEqual([{ id: 'e1', title: 'All of Me', first: 2, last: 3, chartId: 'nico/all-of-me', key: 'c' }]);
  });

  it('reads a missing nextEntry as one more than the highest eN id', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, id: 'e7' }] }));
    expect(c?.nextEntry).toBe(8);
  });

  it('counts a dropped entry id in nextEntry, so its id is never reused', () => {
    const c = parseContents(contents({ entries: [e1, { ...e2, id: 'e9', title: '' }] }));
    expect(c?.nextEntry).toBe(10);
  });

  it('never lets nextEntry sit at or below an id in the file', () => {
    const c = parseContents(contents({ nextEntry: 1, entries: [e1, { ...e2, id: 'e4' }] }));
    expect(c?.nextEntry).toBe(5);
  });

  it('keeps a nextEntry above every id', () => {
    const c = parseContents(contents({ nextEntry: 20, entries: [e1] }));
    expect(c?.nextEntry).toBe(20);
  });

  it('ignores a pages or hash of the wrong type', () => {
    const c = parseContents(contents({ pdfSha256: 5, pages: 'many', entries: [e1] }));
    expect(c).toEqual({ entries: [e1], nextEntry: 2 });
  });
});

describe('entryIds', () => {
  it('hands out consecutive ids from nextEntry', () => {
    expect(entryIds(5, 3)).toEqual({ ids: ['e5', 'e6', 'e7'], nextEntry: 8 });
  });

  it('hands out none for a count of zero', () => {
    expect(entryIds(5, 0)).toEqual({ ids: [], nextEntry: 5 });
  });
});
