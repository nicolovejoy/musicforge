import { describe, it, expect } from 'vitest';
import { catalogMatchesOutsideSetlist, filterSetlistEntries } from './setlistFilterLogic';
import type { SetlistItem } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';
import type { OrderedSetlistEntry } from '@/utils/setlistOrdering';

// Minimal fixtures — filterSetlistEntries only reads item.songTitle / isSetBreak.
const entry = (songTitle: string, index: number, extra: Partial<SetlistItem> = {}): OrderedSetlistEntry =>
  ({ item: { id: songTitle, songTitle, ...extra } as SetlistItem, index });
const breakEntry = (id: string, index: number): OrderedSetlistEntry =>
  ({ item: { id, isSetBreak: true } as SetlistItem, index });

describe('filterSetlistEntries', () => {
  it('empty query returns everything unchanged, breaks included', () => {
    const entries = [entry('Zebra', 0), breakEntry('b1', 1), entry('Apple', 2)];
    expect(filterSetlistEntries(entries, '')).toEqual(entries);
  });

  it('whitespace-only query returns everything unchanged, breaks included', () => {
    const entries = [entry('Zebra', 0), breakEntry('b1', 1), entry('Apple', 2)];
    expect(filterSetlistEntries(entries, '   ')).toEqual(entries);
  });

  it('matches with the title\'s punctuation left untyped', () => {
    const entries = [entry('St. Louis Blues', 0), entry("Well You Needn't", 1), entry('Stella by Starlight', 2)];
    expect(filterSetlistEntries(entries, 'st louis').map((e) => e.index)).toEqual([0]);
    expect(filterSetlistEntries(entries, 'neednt').map((e) => e.index)).toEqual([1]);
  });

  it('matches on a title substring', () => {
    const entries = [entry('Autumn Leaves', 0), entry('Just One of Those Things', 1)];
    const out = filterSetlistEntries(entries, 'autumn');
    expect(out.map((e) => e.item.songTitle)).toEqual(['Autumn Leaves']);
  });

  it('is diacritic-fold-insensitive ("agua" matches "Água de Beber")', () => {
    const entries = [entry('Água de Beber', 0), entry('Blue Bossa', 1)];
    const out = filterSetlistEntries(entries, 'agua');
    expect(out.map((e) => e.item.songTitle)).toEqual(['Água de Beber']);
  });

  it('is quote-fold-insensitive (curly apostrophe query matches straight-quote title)', () => {
    const entries = [entry("'Deed I Do", 0), entry('Blue Bossa', 1)];
    const out = filterSetlistEntries(entries, '’Deed');
    expect(out.map((e) => e.item.songTitle)).toEqual(["'Deed I Do"]);
  });

  it('preserves original index on matched entries', () => {
    const entries = [entry('Zebra', 5), breakEntry('b1', 6), entry('Zoo Story', 7), entry('Apple', 8)];
    const out = filterSetlistEntries(entries, 'zo');
    expect(out.map((e) => e.index)).toEqual([7]);
    expect(out.map((e) => e.item.songTitle)).toEqual(['Zoo Story']);
  });

  it('excludes set-break rows whenever a non-empty query is active', () => {
    const entries = [entry('Zebra', 0), breakEntry('b1', 1), entry('Zoo Story', 2)];
    const out = filterSetlistEntries(entries, 'z');
    expect(out.some((e) => e.item.isSetBreak)).toBe(false);
    expect(out.map((e) => e.index)).toEqual([0, 2]);
  });

  it('returns an empty array when nothing matches', () => {
    const entries = [entry('Autumn Leaves', 0), entry('Blue Bossa', 1)];
    expect(filterSetlistEntries(entries, 'xyz')).toEqual([]);
  });
});

describe('catalogMatchesOutsideSetlist (#884)', () => {
  const song = (title: string, extra: Partial<SongSummary> = {}): SongSummary =>
    ({ title, default_key: 'c', format: 'standard', available_params: [], ...extra } as SongSummary);

  it('a blank query matches nothing', () => {
    expect(catalogMatchesOutsideSetlist([song('Blue Bossa')], '  ', [])).toEqual([]);
  });

  it('uses the overlay matcher: title or composer, diacritic-insensitive, catalog order', () => {
    const catalog = [song('Água de Beber'), song('Blue Bossa', { composer: 'Kenny Dorham' }), song('Aguas de Marco')];
    expect(catalogMatchesOutsideSetlist(catalog, 'agua', []).map((s) => s.title)).toEqual(['Água de Beber', 'Aguas de Marco']);
    expect(catalogMatchesOutsideSetlist(catalog, 'dorham', []).map((s) => s.title)).toEqual(['Blue Bossa']);
  });

  it('leaves out songs already in the setlist, by songID or folded title', () => {
    const catalog = [song('Blue Bossa', { song_id: 'id-bb' }), song('Blue Monk', { song_id: 'id-bm' }), song('Blue in Green', { song_id: 'id-big' })];
    const inSetlist = [{ songTitle: 'Renamed Bossa', songID: 'id-bb' }, { songTitle: 'BLUE MONK' }];
    expect(catalogMatchesOutsideSetlist(catalog, 'blue', inSetlist).map((s) => s.title)).toEqual(['Blue in Green']);
  });

  it('leaves out a Drive-won row whose hosted twin the setlist holds by the hosted id', () => {
    const driveWon = song('Stumbling Harmony', {
      song_id: 'drv:file-1',
      hosted_twin: { song_id: 'id-stumbling', title: 'Stumbling (with harmony)' },
    });
    const inSetlist = [{ songTitle: 'Stumbling (with harmony)', songID: 'id-stumbling' }];
    expect(catalogMatchesOutsideSetlist([driveWon], 'stumbling', inSetlist)).toEqual([]);
  });

  it('caps at 20 after leaving out the setlist songs', () => {
    const catalog = Array.from({ length: 30 }, (_, i) => song(`Blues ${i}`));
    const inSetlist = [{ songTitle: 'Blues 0' }, { songTitle: 'Blues 1' }];
    const out = catalogMatchesOutsideSetlist(catalog, 'blues', inSetlist);
    expect(out).toHaveLength(20);
    expect(out[0].title).toBe('Blues 2');
  });
});
