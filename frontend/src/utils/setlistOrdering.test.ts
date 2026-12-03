import { describe, it, expect } from 'vitest';
import { orderSetlistItems, setlistSortKey } from './setlistOrdering';
import type { SetlistItem } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';

// Minimal fixtures — the orderer only reads isSetBreak / songTitle / songID,
// and resolveCatalogEntry only reads song_id / title.
const item = (songTitle: string, extra: Partial<SetlistItem> = {}): SetlistItem =>
  ({ id: songTitle, songTitle, ...extra } as SetlistItem);
const setBreak = (id: string): SetlistItem => ({ id, isSetBreak: true } as SetlistItem);
const song = (title: string, song_id?: string): SongSummary =>
  ({ title, song_id } as SongSummary);

describe('setlistSortKey', () => {
  it('strips a leading article', () => {
    expect(setlistSortKey('The Sun Rises Every Day')).toBe('sun rises every day');
  });
  it('strips a single leading parenthetical', () => {
    expect(setlistSortKey('(Je Suis) Seul ce Soir')).toBe('seul ce soir');
  });
  it('strips diacritics and lowercases', () => {
    expect(setlistSortKey('Água de Beber')).toBe('agua de beber');
  });
  it('leaves a word that merely starts like an article alone', () => {
    expect(setlistSortKey('Anna')).toBe('anna');
  });
});

describe('orderSetlistItems', () => {
  const catalog: SongSummary[] = [];

  it('manual mode preserves order and keeps set breaks inline', () => {
    const items = [item('Zebra'), setBreak('b1'), item('Apple')];
    const out = orderSetlistItems(items, catalog, 'manual');
    expect(out.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(out.map((e) => e.item.songTitle)).toEqual(['Zebra', undefined, 'Apple']);
  });

  it('alpha mode sorts by title and preserves original indices', () => {
    const items = [item('Zebra'), item('Apple'), item('Mango')];
    const out = orderSetlistItems(items, catalog, 'alpha');
    expect(out.map((e) => e.item.songTitle)).toEqual(['Apple', 'Mango', 'Zebra']);
    expect(out.map((e) => e.index)).toEqual([1, 2, 0]);
  });

  it('alpha mode drops set breaks', () => {
    const items = [item('Zebra'), setBreak('b1'), item('Apple')];
    const out = orderSetlistItems(items, catalog, 'alpha');
    expect(out.map((e) => e.item.songTitle)).toEqual(['Apple', 'Zebra']);
    expect(out.some((e) => e.item.isSetBreak)).toBe(false);
  });

  it('alpha mode sorts on article/paren/diacritic-normalized title', () => {
    const items = [
      item('The Sun Rises Every Day'), // -> "sun..."
      item('Apple'),
      item('(Je Suis) Seul ce Soir'), // -> "seul..."
      item('Água de Beber'), // -> "agua..."
    ];
    const out = orderSetlistItems(items, catalog, 'alpha');
    expect(out.map((e) => e.item.songTitle)).toEqual([
      'Água de Beber',
      'Apple',
      '(Je Suis) Seul ce Soir',
      'The Sun Rises Every Day',
    ]);
  });

  it('alpha mode sorts by the resolved catalog title, not the stored title (#88)', () => {
    // Row stored under an old title but stamped with a stable songID; catalog
    // has since renamed it. Sort should use the live title ("Apple").
    const renamed = item('Zzz Old Name', { songID: 'sid-1' } as Partial<SetlistItem>);
    const items = [renamed, item('Mango')];
    const cat: SongSummary[] = [song('Apple', 'sid-1'), song('Mango')];
    const out = orderSetlistItems(items, cat, 'alpha');
    expect(out.map((e) => e.item.songTitle)).toEqual(['Zzz Old Name', 'Mango']);
    expect(out.map((e) => e.index)).toEqual([0, 1]);
  });

  it('alpha mode breaks ties on original index for stability', () => {
    const items = [item('Same'), item('Same'), item('Same')];
    const out = orderSetlistItems(items, catalog, 'alpha');
    expect(out.map((e) => e.index)).toEqual([0, 1, 2]);
  });
});
