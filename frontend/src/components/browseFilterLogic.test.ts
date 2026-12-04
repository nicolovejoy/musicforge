import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import { applyPublicDomainFilter, filterCatalogRows, publicDomainFilterAvailable } from './browseFilterLogic';

const catalog: SongSummary[] = [
  { title: 'Avalon', default_key: 'c', public: true },
  { title: 'Blue Bossa', default_key: 'c', public: false },
  { title: 'Monday Comes too Early', default_key: 'af' },
  { title: 'Body and Soul', default_key: 'df', public: true },
];

describe('publicDomainFilterAvailable', () => {
  it('is true when any song carries the flag', () => {
    expect(publicDomainFilterAvailable(catalog)).toBe(true);
  });

  it('is false for a catalog that predates the flag (a stale backend)', () => {
    expect(publicDomainFilterAvailable([
      { title: 'Blue Bossa', default_key: 'c' },
      { title: 'Solar', default_key: 'c', public: false },
    ])).toBe(false);
  });

  it('is false for an empty catalog', () => {
    expect(publicDomainFilterAvailable([])).toBe(false);
  });
});

describe('applyPublicDomainFilter', () => {
  it('keeps only public-domain songs, in order, when on', () => {
    expect(applyPublicDomainFilter(catalog, true).map((s) => s.title)).toEqual(['Avalon', 'Body and Soul']);
  });

  it('returns the same list when off', () => {
    expect(applyPublicDomainFilter(catalog, false)).toBe(catalog);
  });

  it('drops songs without the flag (Drive-held charts never carry it)', () => {
    expect(applyPublicDomainFilter(catalog, true).some((s) => s.title === 'Monday Comes too Early')).toBe(false);
  });

  it('is a no-op when no song carries the flag, so a stale backend never empties Browse', () => {
    const stale: SongSummary[] = [{ title: 'Solar', default_key: 'c' }];
    expect(applyPublicDomainFilter(stale, true)).toBe(stale);
  });
});

describe('filterCatalogRows', () => {
  it('with no query returns the pool in the sort order', () => {
    expect(filterCatalogRows(catalog, { query: '', publicDomainOnly: false, sortMode: 'title' })).toEqual(catalog);
  });

  it('matches title or composer, folded, and ignores spaces around the query', () => {
    const rows = [
      { title: 'Água de Beber', default_key: 'c', composer: 'Antônio Carlos Jobim' },
      { title: 'Lush Life', default_key: 'c', composer: 'Billy Strayhorn' },
    ] as SongSummary[];
    const titles = (query: string) =>
      filterCatalogRows(rows, { query, publicDomainOnly: false, sortMode: 'title' }).map((s) => s.title);
    expect(titles('  AGUA ')).toEqual(['Água de Beber']);
    expect(titles('strayhorn')).toEqual(['Lush Life']);
    expect(titles('   ')).toEqual(['Água de Beber', 'Lush Life']);
  });
});

describe('filterCatalogRows, punctuation', () => {
  it('finds a title with its punctuation left untyped', () => {
    const rows: SongSummary[] = [
      { title: 'St. Louis Blues', default_key: 'g' },
      { title: 'Stella by Starlight', default_key: 'bf' },
    ];
    const out = filterCatalogRows(rows, { query: 'st louis', publicDomainOnly: false, sortMode: 'title' });
    expect(out.map((s) => s.title)).toEqual(['St. Louis Blues']);
  });
});
