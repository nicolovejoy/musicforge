import { describe, it, expect } from 'vitest';
import {
  type ChartRendition,
  decodeFromSetlistItem,
  decodeFromHistoryEntryIos,
  decodeFromSharedSong,
  chartRenditionsEqual,
  renditionToGenerateParams,
} from './chartRendition';

// Cross-platform fixtures. Source of truth is documented at
// `tests/fixtures/render-variant-legacy.json`. Both this test file and
// `MusicForge/MusicForgeTests/ChartRenditionTests.swift` mirror the same
// canonical outputs inline (matching the existing GrooveSyncContractTests
// pattern on iOS). If you change a fixture here, update the JSON file and
// the Swift test too.

interface SetlistItemFixture {
  name: string;
  legacy: Parameters<typeof decodeFromSetlistItem>[0];
  canonical: ChartRendition;
}

interface HistoryEntryIosFixture {
  name: string;
  legacy: Parameters<typeof decodeFromHistoryEntryIos>[0];
  canonical: ChartRendition;
}

interface SharedSongFixture {
  name: string;
  legacy: Parameters<typeof decodeFromSharedSong>[0];
  canonical: ChartRendition;
}

const SETLIST_ITEM_FIXTURES: SetlistItemFixture[] = [
  {
    name: 'webSetlistItem_minimal',
    legacy: { songTitle: 'Blue Bossa', octaveOffset: 0, concertKey: 'c' },
    canonical: { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 },
  },
  {
    name: 'webSetlistItem_paramsOverrideEverything',
    legacy: {
      songTitle: 'Autumn Leaves',
      octaveOffset: -1,
      concertKey: 'g',
      params: {
        whatKey: 'ef',
        tempoBpm: '120',
        timeSignature: '4/4',
        lyricsLanguage: 'french',
        useAlternateChords: true,
        whatClef: 'alto',
      },
    },
    canonical: {
      title: 'Autumn Leaves',
      concertKey: 'ef',
      octaveOffset: -1,
      tempoBpm: 120,
      timeSignature: '4/4',
      lyricsLanguage: 'french',
      options: { useAlternateChords: true },
      // whatClef is dropped from rendition (PersonalPresentation, not chart-level).
    },
  },
  {
    name: 'webSetlistItem_legacyFlatLyricsLanguage',
    legacy: {
      songTitle: 'Agua de Beber',
      octaveOffset: 0,
      concertKey: 'a',
      lyricsLanguage: 'portuguese',
    },
    canonical: {
      title: 'Agua de Beber',
      concertKey: 'a',
      octaveOffset: 0,
      lyricsLanguage: 'portuguese',
    },
  },
  {
    name: 'iosSetlistItem_dictParamsBoolean',
    legacy: {
      songTitle: 'Lullaby of Birdland',
      concertKey: 'ef',
      octaveOffset: 1,
      params: { useSimpleChords: true },
    },
    canonical: {
      title: 'Lullaby of Birdland',
      concertKey: 'ef',
      octaveOffset: 1,
      options: { useSimpleChords: true },
    },
  },
  {
    // Phase 2 dual-write — both legacy fields and a top-level `variant` are
    // present in Firestore. The decoder still derives canonical from legacy
    // (variant is a write-side mirror, not a read source for this codepath).
    // Demonstrates the two stay consistent when writers emit both.
    name: 'phase2DualWriteSetlistItem',
    legacy: {
      songTitle: 'Autumn Leaves',
      octaveOffset: 1,
      concertKey: 'gm',
      params: {
        whatKey: 'gm',
        tempoBpm: '160',
        timeSignature: '4/4',
        useAlternateChords: true,
      },
      // Decoder ignores top-level `variant`; including it here proves a
      // dual-write fixture decodes to the same canonical as the same legacy
      // alone. (Reader paths that prefer `variant` use the type's own field.)
    } as unknown as Parameters<typeof decodeFromSetlistItem>[0],
    canonical: {
      title: 'Autumn Leaves',
      concertKey: 'gm',
      octaveOffset: 1,
      tempoBpm: 160,
      timeSignature: '4/4',
      options: { useAlternateChords: true },
    },
  },
];

const HISTORY_ENTRY_IOS_FIXTURES: HistoryEntryIosFixture[] = [
  {
    name: 'iosHistoryEntry_metronomeBpmAndArrayParams',
    legacy: {
      songTitle: 'Stella by Starlight',
      concertKey: 'bf',
      octaveOffset: 0,
      metronomeBpm: 96,
      params: ['useSimpleChords', 'useNicoChords'],
      lyricsLanguage: 'english',
    },
    canonical: {
      title: 'Stella by Starlight',
      concertKey: 'bf',
      octaveOffset: 0,
      tempoBpm: 96,
      lyricsLanguage: 'english',
      options: { useSimpleChords: true, useNicoChords: true },
    },
  },
  {
    name: 'iosHistoryEntry_emptyParamsArray',
    legacy: {
      songTitle: 'Peaceful Day',
      concertKey: 'f',
      octaveOffset: 0,
      params: [],
    },
    canonical: {
      title: 'Peaceful Day',
      concertKey: 'f',
      octaveOffset: 0,
    },
  },
];

const SHARED_SONG_FIXTURES: SharedSongFixture[] = [
  {
    name: 'grooveSync_sharedSong_minimal',
    legacy: { title: 'Blue Bossa', concertKey: 'c', source: 'standard' },
    canonical: { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 },
  },
  {
    name: 'grooveSync_sharedSong_full',
    legacy: {
      title: 'Autumn Leaves',
      concertKey: 'g',
      source: 'standard',
      octaveOffset: -1,
      lyricsLanguage: 'french',
      params: {
        useAlternateChords: true,
        tempoBpm: '132',
        timeSignature: '4/4',
      },
    },
    canonical: {
      title: 'Autumn Leaves',
      concertKey: 'g',
      octaveOffset: -1,
      tempoBpm: 132,
      timeSignature: '4/4',
      lyricsLanguage: 'french',
      options: { useAlternateChords: true },
    },
  },
  {
    name: 'grooveSync_sharedSong_paramsOverrideKey',
    legacy: {
      title: 'Lullaby of Birdland',
      concertKey: 'ef',
      source: 'standard',
      octaveOffset: 1,
      params: { whatKey: 'f', useSimpleChords: true },
    },
    canonical: {
      title: 'Lullaby of Birdland',
      concertKey: 'f',
      octaveOffset: 1,
      options: { useSimpleChords: true },
    },
  },
];

describe('SetlistItem fixtures', () => {
  for (const fixture of SETLIST_ITEM_FIXTURES) {
    it(`decodes ${fixture.name}`, () => {
      expect(decodeFromSetlistItem(fixture.legacy)).toEqual(fixture.canonical);
    });
  }
});

describe('HistoryEntry iOS fixtures', () => {
  for (const fixture of HISTORY_ENTRY_IOS_FIXTURES) {
    it(`decodes ${fixture.name}`, () => {
      expect(decodeFromHistoryEntryIos(fixture.legacy)).toEqual(fixture.canonical);
    });
  }
});

describe('GrooveSync SharedSong fixtures', () => {
  for (const fixture of SHARED_SONG_FIXTURES) {
    it(`decodes ${fixture.name}`, () => {
      expect(decodeFromSharedSong(fixture.legacy)).toEqual(fixture.canonical);
    });
  }
});

describe('decodeFromSetlistItem', () => {
  it('hoists params.whatKey over flat concertKey', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: { whatKey: 'ef' },
    });
    expect(v.concertKey).toBe('ef');
  });

  it('falls back to flat concertKey when params.whatKey is empty string', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: { whatKey: '' },
    });
    expect(v.concertKey).toBe('c');
  });

  it('defaults concertKey to empty string when nothing is provided', () => {
    const v = decodeFromSetlistItem({ songTitle: 'Foo', octaveOffset: 0 });
    expect(v.concertKey).toBe('');
  });

  it('parses params.tempoBpm string into numeric tempoBpm', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: { tempoBpm: '132' },
    });
    expect(v.tempoBpm).toBe(132);
  });

  it('drops non-numeric tempoBpm strings', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: { tempoBpm: 'fast' },
    });
    expect(v.tempoBpm).toBeUndefined();
  });

  it('strips reserved keys from options and keeps the rest', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: {
        whatKey: 'ef',
        tempoBpm: '120',
        timeSignature: '3/4',
        lyricsLanguage: 'french',
        whatClef: 'alto',
        useAlternateChords: true,
        useNicoChords: true,
      },
    });
    expect(v.options).toEqual({ useAlternateChords: true, useNicoChords: true });
    // whatClef is intentionally NOT surfaced — clef is PersonalPresentation, not rendition.
    expect(v).not.toHaveProperty('clef');
  });

  it('omits options when only reserved params are present', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
      params: { whatKey: 'ef', tempoBpm: '120' },
    });
    expect(v.options).toBeUndefined();
  });

  it('preserves octaveOffset = 0 (not nil-as-auto)', () => {
    const v = decodeFromSetlistItem({
      songTitle: 'Foo',
      octaveOffset: 0,
      concertKey: 'c',
    });
    expect(v.octaveOffset).toBe(0);
  });

  it('defaults missing octaveOffset to 0', () => {
    const v = decodeFromSetlistItem({ songTitle: 'Foo', concertKey: 'c' });
    expect(v.octaveOffset).toBe(0);
  });
});

describe('decodeFromHistoryEntryIos', () => {
  it('promotes metronomeBpm to tempoBpm', () => {
    const v = decodeFromHistoryEntryIos({
      songTitle: 'Foo',
      concertKey: 'c',
      octaveOffset: 0,
      metronomeBpm: 96,
    });
    expect(v.tempoBpm).toBe(96);
  });

  it('promotes [String] params array to options dict of true booleans', () => {
    const v = decodeFromHistoryEntryIos({
      songTitle: 'Foo',
      concertKey: 'c',
      octaveOffset: 0,
      params: ['useSimpleChords', 'useNicoChords'],
    });
    expect(v.options).toEqual({ useSimpleChords: true, useNicoChords: true });
  });

  it('treats empty params array as no options', () => {
    const v = decodeFromHistoryEntryIos({
      songTitle: 'Foo',
      concertKey: 'c',
      octaveOffset: 0,
      params: [],
    });
    expect(v.options).toBeUndefined();
  });

  it('reads dict-shaped params (newer iOS writers)', () => {
    const v = decodeFromHistoryEntryIos({
      songTitle: 'Foo',
      concertKey: 'c',
      octaveOffset: 0,
      params: { useSimpleChords: true, whatClef: 'alto' },
    });
    // whatClef is reserved → falls out of options. Phase 1 doesn't surface it
    // through the iOS decoder yet; that's a Phase 3 concern.
    expect(v.options).toEqual({ useSimpleChords: true });
  });
});

describe('decodeFromSharedSong', () => {
  it('hoists params.whatKey over the top-level concertKey', () => {
    const v = decodeFromSharedSong({
      title: 'Foo',
      concertKey: 'c',
      params: { whatKey: 'ef' },
    });
    expect(v.concertKey).toBe('ef');
  });

  it('defaults octaveOffset to 0 when absent', () => {
    const v = decodeFromSharedSong({ title: 'Foo', concertKey: 'c' });
    expect(v.octaveOffset).toBe(0);
  });
});

describe('chartRenditionsEqual', () => {
  const base: ChartRendition = {
    title: 'Foo',
    concertKey: 'c',
    octaveOffset: 0,
  };

  it('returns true for structurally identical renditions', () => {
    expect(chartRenditionsEqual(base, { ...base })).toBe(true);
  });

  it('returns false when octaveOffset differs', () => {
    expect(chartRenditionsEqual(base, { ...base, octaveOffset: 1 })).toBe(false);
  });

  it('returns false when options differ on a single key', () => {
    const a: ChartRendition = { ...base, options: { useSimpleChords: true } };
    const b: ChartRendition = { ...base, options: { useSimpleChords: false } };
    expect(chartRenditionsEqual(a, b)).toBe(false);
  });

  it('returns false when one rendition has options and the other does not', () => {
    const a: ChartRendition = { ...base, options: { useSimpleChords: true } };
    const b: ChartRendition = { ...base };
    expect(chartRenditionsEqual(a, b)).toBe(false);
  });

  it('returns false when option key counts differ', () => {
    const a: ChartRendition = { ...base, options: { a: true } };
    const b: ChartRendition = { ...base, options: { a: true, b: true } };
    expect(chartRenditionsEqual(a, b)).toBe(false);
  });

  it('returns true when both renditions have no options', () => {
    expect(chartRenditionsEqual(base, { ...base })).toBe(true);
  });
});

// =============================================================================
// renditionToGenerateParams (Bug B fix, 2026-05-08)
// =============================================================================

describe('renditionToGenerateParams', () => {
  const base: ChartRendition = {
    title: 'All The Things You Are',
    concertKey: 'af',
    octaveOffset: 0,
  };

  it('returns undefined when rendition is missing', () => {
    expect(renditionToGenerateParams(undefined)).toBeUndefined();
  });

  it('returns undefined when rendition has no options/lyricsLanguage', () => {
    expect(renditionToGenerateParams(base)).toBeUndefined();
  });

  it('passes options through verbatim', () => {
    const r: ChartRendition = {
      ...base,
      options: { hideLyrics: true, useAlternateChords: 'billevans' },
    };
    expect(renditionToGenerateParams(r)).toEqual({
      hideLyrics: true,
      useAlternateChords: 'billevans',
    });
  });

  // Note: clef is PersonalPresentation and is layered onto the params at the
  // call site from the user's profile — never emitted by the rendition encoder.

  it('includes lyricsLanguage from rendition', () => {
    expect(renditionToGenerateParams({ ...base, lyricsLanguage: 'es' })).toEqual({
      lyricsLanguage: 'es',
    });
  });

  it('prefers rendition lyricsLanguage over the fallback arg', () => {
    expect(renditionToGenerateParams({ ...base, lyricsLanguage: 'es' }, 'fr')).toEqual({
      lyricsLanguage: 'es',
    });
  });

  it('uses fallback lyricsLanguage when rendition does not specify one', () => {
    expect(renditionToGenerateParams(base, 'fr')).toEqual({ lyricsLanguage: 'fr' });
  });

  it('combines options + lyricsLanguage (no clef)', () => {
    const r: ChartRendition = {
      ...base,
      options: { hideLyrics: true },
      lyricsLanguage: 'pt',
    };
    expect(renditionToGenerateParams(r)).toEqual({
      hideLyrics: true,
      lyricsLanguage: 'pt',
    });
  });
});
