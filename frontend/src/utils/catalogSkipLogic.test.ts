import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import { catalogLeftOut, catalogReadiness, catalogSkipTitleKey, leftOutLine } from './catalogSkipLogic';
import type { EditorSong } from './contentsEditorLogic';
import { catalogTitleIndex } from './importReviewLogic';

const hosted = (title: string, extra: Partial<SongSummary> = {}): SongSummary =>
  ({ title, song_id: title.toLowerCase().replace(/\W+/g, '-'), format: 'standard', ...extra }) as SongSummary;
const song = (title: string, extra: Partial<EditorSong> = {}): EditorSong => ({ key: 'm1', title, first: 1, last: 2, ...extra });

describe('catalogSkipTitleKey', () => {
  it('"Act Naturally - E Chords" gives the key of "Act Naturally"', () => {
    expect(catalogSkipTitleKey('Act Naturally - E Chords')).toBe('act naturally');
  });

  it('drops a trailing word "Chords" alone', () => {
    expect(catalogSkipTitleKey('Lush Life Chords')).toBe('lush life');
    expect(catalogSkipTitleKey('Lush Life chords')).toBe('lush life');
  });

  it('drops a trailing key after a hyphen alone', () => {
    expect(catalogSkipTitleKey('Lush Life - Db')).toBe('lush life');
  });

  it('a key is A to G, an optional sharp or flat, an optional m', () => {
    for (const key of ['A', 'G', 'Db', 'F#', 'Bbm', 'C#m', 'Am', 'E♭', 'F♯m']) {
      expect(catalogSkipTitleKey(`Lush Life - ${key} Chords`), key).toBe('lush life');
    }
  });

  it('takes an en dash or an em dash for the hyphen', () => {
    expect(catalogSkipTitleKey('Lush Life – Db Chords')).toBe('lush life');
    expect(catalogSkipTitleKey('Lush Life — Db Chords')).toBe('lush life');
  });

  it('leaves a title with no separator before the letter untouched: "In A" stays "In A"', () => {
    expect(catalogSkipTitleKey('In A')).toBe('in a');
    expect(catalogSkipTitleKey('In A Chords')).toBe('in a');
    expect(catalogSkipTitleKey('Blues in F')).toBe('blues in f');
  });

  it('leaves what is not a key after the hyphen', () => {
    expect(catalogSkipTitleKey('Lush Life - H')).toBe('lush life h');
    expect(catalogSkipTitleKey('Lush Life - Live')).toBe('lush life live');
    expect(catalogSkipTitleKey('Lush Life - Dbmaj7')).toBe('lush life dbmaj7');
    expect(catalogSkipTitleKey('Lush Life - e')).toBe('lush life e');
  });

  it('leaves a hyphen inside a word: "Jay-B" keeps its B', () => {
    expect(catalogSkipTitleKey('Jay-B')).toBe('jay b');
  });

  it('leaves a word that only ends in "chords"', () => {
    expect(catalogSkipTitleKey('Powerchords')).toBe('powerchords');
  });

  it('drops the key only at the end, once', () => {
    expect(catalogSkipTitleKey('Song - A - E Chords')).toBe('song a');
    expect(catalogSkipTitleKey('Lush Life - Db Chords (Live)')).toBe('lush life db chords live');
  });

  it('a title that strips to nothing has an empty key', () => {
    expect(catalogSkipTitleKey('- E Chords')).toBe('');
    expect(catalogSkipTitleKey('Chords')).toBe('');
    expect(catalogSkipTitleKey('')).toBe('');
  });
});

describe('catalogLeftOut', () => {
  const catalog = catalogTitleIndex([hosted('Act Naturally'), hosted('Lush Life', { format: 'barstock' }), hosted('Chords')]);
  const leftOut = catalogLeftOut(catalog);

  it('leaves out a newly marked song the catalog has', () => {
    expect(leftOut(song('Act Naturally - E Chords'))).toBe(true);
    expect(leftOut(song('act naturally'))).toBe(true);
  });

  it('keeps a newly marked song the catalog does not have', () => {
    expect(leftOut(song('Bakersfield Bound - E Chords'))).toBe(false);
  });

  it('makes no difference between a chord chart and a lead sheet in the catalog', () => {
    expect(leftOut(song('Lush Life - Db Chords'))).toBe(true);
    expect(leftOut(song('Lush Life'))).toBe(true);
  });

  it('never leaves out a song already saved in the PDF\'s list (a mark with an entryId)', () => {
    expect(leftOut(song('Act Naturally - E Chords', { entryId: 'e-1' }))).toBe(false);
  });

  it('with unsavedSeeds, a song with an entryId is new too (the import list\'s own marks)', () => {
    const all = catalogLeftOut(catalog, { unsavedSeeds: true });
    expect(all(song('Act Naturally - E Chords', { entryId: 'e0' }))).toBe(true);
    expect(all(song('Bakersfield Bound', { entryId: 'e1' }))).toBe(false);
  });

  it('a title that strips to nothing matches nothing', () => {
    expect(leftOut(song('- E Chords'))).toBe(false);
    expect(leftOut(song('Chords'))).toBe(false);
    expect(leftOut(song(''))).toBe(false);
  });

  it('a Drive row is not the catalog', () => {
    const mine = catalogTitleIndex([hosted('Wave', { song_id: 'drv:abc' })]);
    expect(catalogLeftOut(mine)(song('Wave'))).toBe(false);
  });

  it('an empty catalog leaves nothing out', () => {
    expect(catalogLeftOut(new Map())(song('Act Naturally'))).toBe(false);
  });
});

describe('leftOutLine', () => {
  it('says nothing for none, and has a one and a many form', () => {
    expect(leftOutLine(0)).toBeNull();
    expect(leftOutLine(1)).toBe('1 song is left out: the catalog already has it.');
    expect(leftOutLine(3)).toBe('3 songs are left out: the catalog already has them.');
  });
});

describe('catalogReadiness: when the import list may read PDFs', () => {
  it('waits while the catalog is loading with no rows', () => {
    expect(catalogReadiness('loading', 0)).toBe('wait');
  });

  it('does not wait on rows in hand, even while the load goes on (the cached copy)', () => {
    expect(catalogReadiness('loading', 40)).toBe('ready');
  });

  it('is ready once the load is live, an empty answer included', () => {
    expect(catalogReadiness('live', 40)).toBe('ready');
    expect(catalogReadiness('live', 0)).toBe('ready');
  });

  it('is ready on a saved copy, so an offline device is not held', () => {
    expect(catalogReadiness('cached', 40)).toBe('ready');
    expect(catalogReadiness('cached', 0)).toBe('ready');
  });

  it('is ready without the catalog when the load ended with nothing at all', () => {
    expect(catalogReadiness('unavailable', 0)).toBe('without');
  });

  it('is ready, not without, when "unavailable" is reported with rows in hand', () => {
    expect(catalogReadiness('unavailable', 3)).toBe('ready');
  });
});
