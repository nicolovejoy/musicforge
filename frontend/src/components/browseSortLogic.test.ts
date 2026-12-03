import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import { BROWSE_SORT_STORAGE_KEY, readBrowseSortMode, sortCatalogRows, writeBrowseSortMode } from './browseSortLogic';

/** Catalog order is title order (catalogMergeLogic sorts the merged shelf). */
const catalog: SongSummary[] = [
  { title: 'All of Me', default_key: 'c', first_published_at: '2026-01-10T00:00:00.000Z' },
  { title: 'Avalon', default_key: 'c' },
  { title: 'Blue Bossa', default_key: 'c', first_published_at: '2026-11-05T18:00:00.000Z' },
  { title: 'The Days of Wine and Roses', default_key: 'f' },
  { title: 'Monday Comes too Early', default_key: 'af', first_published_at: '2026-11-05T18:00:00.000Z' },
  { title: 'Body and Soul', default_key: 'df', first_published_at: '2026-06-01T12:30:00.000Z' },
];

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
  };
}

describe('sortCatalogRows', () => {
  it('recently added sorts newest first with unstamped rows last by title', () => {
    expect(sortCatalogRows(catalog, 'recent').map((s) => s.title)).toEqual([
      // Same stamp: by title.
      'Blue Bossa',
      'Monday Comes too Early',
      'Body and Soul',
      'All of Me',
      // No stamp (a Drive-held row never has one): last, by title, leading article ignored.
      'Avalon',
      'The Days of Wine and Roses',
    ]);
  });

  it('title keeps the catalog order, which is already title order', () => {
    expect(sortCatalogRows(catalog, 'title')).toEqual(catalog);
  });

  it('does not reorder its input', () => {
    const before = catalog.map((s) => s.title);
    sortCatalogRows(catalog, 'recent');
    expect(catalog.map((s) => s.title)).toEqual(before);
  });
});

describe('browse sort preference', () => {
  it('the sort choice persists per device', () => {
    const storage = memoryStorage();
    expect(readBrowseSortMode(storage)).toBe('title');
    writeBrowseSortMode('recent', storage);
    expect(storage.getItem(BROWSE_SORT_STORAGE_KEY)).toBe('recent');
    expect(readBrowseSortMode(storage)).toBe('recent');
    writeBrowseSortMode('title', storage);
    expect(readBrowseSortMode(storage)).toBe('title');
  });

  it('an unknown stored value reads as Title', () => {
    expect(readBrowseSortMode(memoryStorage({ [BROWSE_SORT_STORAGE_KEY]: 'newest' }))).toBe('title');
  });

  it('storage that throws reads as Title and a write does not throw', () => {
    const broken = memoryStorage();
    broken.getItem = () => { throw new Error('denied'); };
    broken.setItem = () => { throw new Error('quota'); };
    expect(readBrowseSortMode(broken)).toBe('title');
    expect(() => writeBrowseSortMode('recent', broken)).not.toThrow();
  });
});
