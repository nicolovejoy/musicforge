import { describe, it, expect } from 'vitest';
import { chartPublisher, resolveCatalogEntry } from './catalogResolve';
import type { SongSummary } from '@/types/catalog';

function song(partial: Partial<SongSummary> & { title: string }): SongSummary {
  return { ...partial } as SongSummary;
}

const catalog: SongSummary[] = [
  song({ title: 'All of Me', song_id: 'id-allofme' }),
  song({ title: 'You Stepped Out of a Dream', song_id: 'id-dream' }),
  song({ title: 'My Songwriter Tune' }), // no song_id (e.g. composition)
];

describe('resolveCatalogEntry with a canonical chartId (bundle redesign)', () => {
  it('an item naming a chart nobody holds (chartId, no songID) resolves to nothing, not a same-titled song', () => {
    expect(resolveCatalogEntry(catalog, { songTitle: 'All of Me', chartId: 'eric/all-of-me' })).toBeUndefined();
  });
  it('a chartId item whose songID resolves still resolves by songID', () => {
    expect(resolveCatalogEntry(catalog, { songTitle: 'x', songID: 'id-dream', chartId: 'nico/dream' })?.title).toBe('You Stepped Out of a Dream');
  });
  it('chartPublisher', () => {
    expect(chartPublisher('eric/ghost')).toBe('eric');
  });
});

describe('resolveCatalogEntry (#88 songID-first)', () => {
  it('resolves by songID when present', () => {
    const found = resolveCatalogEntry(catalog, { songTitle: 'All of Me', songID: 'id-allofme' });
    expect(found?.title).toBe('All of Me');
  });

  it('survives a title rename — songID wins even when stored title is stale', () => {
    // The catalog has been recased/renamed since this row was saved; only the
    // stored songID still matches. This is the whole point of #88.
    const found = resolveCatalogEntry(catalog, { songTitle: 'all of me (old casing)', songID: 'id-allofme' });
    expect(found?.title).toBe('All of Me');
  });

  it('falls back to exact title when the row has no songID', () => {
    const found = resolveCatalogEntry(catalog, { songTitle: 'My Songwriter Tune' });
    expect(found?.title).toBe('My Songwriter Tune');
  });

  it('falls back to title when songID is present but not in the catalog', () => {
    // Stale/unknown songID (e.g. song removed and re-added) — title still resolves.
    const found = resolveCatalogEntry(catalog, { songTitle: 'All of Me', songID: 'id-gone' });
    expect(found?.title).toBe('All of Me');
  });

  it('returns undefined when neither songID nor title matches', () => {
    expect(resolveCatalogEntry(catalog, { songTitle: 'Nope', songID: 'id-nope' })).toBeUndefined();
  });

  it('treats null/empty songID as absent and uses title', () => {
    expect(resolveCatalogEntry(catalog, { songTitle: 'All of Me', songID: null })?.title).toBe('All of Me');
    expect(resolveCatalogEntry(catalog, { songTitle: 'All of Me', songID: '' })?.title).toBe('All of Me');
  });

  it('does not normalize the title fallback (exact match only)', () => {
    // Documents current behavior: fuzzy/diacritic matching is out of scope here.
    expect(resolveCatalogEntry(catalog, { songTitle: 'ALL OF ME' })).toBeUndefined();
  });

  it('a drv: songID that is not in the catalog does NOT fall back to title (stage 1, spec change 5)', () => {
    expect(resolveCatalogEntry(catalog, { songTitle: 'All of Me', songID: 'drv:someone-elses-file' })).toBeUndefined();
  });
});
