/**
 * Rendition codec contract (rendition propagation review, fix 2).
 *
 * A fully populated rendition goes through every carrier's encode → wire →
 * decode, and what comes back must be exactly the carrier table's projection:
 * a field a carrier claims to carry survives, a field it declares not carried
 * is dropped, nothing else. Adding a field to ChartRendition fails to compile
 * (CarrierTable is mapped over every key) until each carrier answers, and
 * then fails here until each codec honours the answer.
 */
import { describe, it, expect, vi } from 'vitest';

// grooveSyncService (real serializer/parser) imports '../firebase'.
vi.mock('../firebase', () => ({ db: {}, auth: {} }));

import type { ChartRendition } from './chartRendition';
import type { SetlistItem } from './setlist';
import {
  CARRIER_FIELDS,
  projectForCarrier,
  encodeSharedSong,
  decodeFromSharedSong,
  encodeSetlistItemPatch,
  decodeSetlistItem,
  encodeUrlSearch,
  decodeUrlSearch,
  encodeHistoryEntry,
  decodeHistoryEntry,
  encodeGenerateRequest,
  decodeGenerateRequest,
  stripCatalogTempo,
  type Carrier,
  type CarrierTable,
} from './renditionCodec';
import { serializeSharedSong, parseSharedSong } from '@/services/grooveSyncService';
import { applyRenditionPatch } from '@/services/setlistItemsLogic';

/** Every field non-default; options carry a boolean and a string. */
const FULL: Required<ChartRendition> = {
  title: 'Autumn Leaves',
  concertKey: 'bf',
  octaveOffset: -1,
  tempoBpm: 132,
  timeSignature: '3/4',
  lyricsLanguage: 'french',
  options: { hideLyrics: true, alternateChords: 'dfb' },
};

const URL_DEFAULTS = { defaultKey: 'c', defaultTempoBpm: 120, defaultTimeSignature: '4/4' };

const carriers = Object.keys(CARRIER_FIELDS) as Carrier[];

/** One real round trip per carrier. Mapped over Carrier, so a new carrier
 *  does not compile until it has one. */
const roundTrip: { readonly [C in Carrier]: (r: ChartRendition) => Partial<ChartRendition> } = {
  sharedSong: (r) => {
    const wire = serializeSharedSong(encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2 }));
    const parsed = parseSharedSong(wire as Parameters<typeof parseSharedSong>[0]);
    return decodeFromSharedSong(parsed!);
  },
  setlistItem: (r) => {
    const seed: SetlistItem = {
      id: 'item-1',
      songTitle: r.title,
      position: 0,
      notes: null,
      rendition: { title: r.title, concertKey: '', octaveOffset: 0 },
    };
    return decodeSetlistItem(applyRenditionPatch(seed, encodeSetlistItemPatch(r)));
  },
  historyEntry: (r) => decodeHistoryEntry(encodeHistoryEntry(r, 'piano')),
  url: (r) => decodeUrlSearch(encodeUrlSearch(r, URL_DEFAULTS), URL_DEFAULTS),
  generateParams: (r) => decodeGenerateRequest(encodeGenerateRequest(r)),
};

describe('rendition codec contract', () => {
  it('FULL populates exactly the fields every carrier table answers for', () => {
    for (const carrier of carriers) {
      expect(Object.keys(FULL).sort()).toEqual(Object.keys(CARRIER_FIELDS[carrier]).sort());
    }
  });

  for (const carrier of carriers) {
    it(`${carrier}: decode(encode(FULL)) equals the table's projection`, () => {
      expect(roundTrip[carrier](FULL)).toEqual(projectForCarrier(FULL, carrier));
    });
  }

  // #987: an option set explicitly off is stored as `false`. Every carrier that
  // carries options must hand it back unchanged (these assert the stored and
  // carried value; the render request strips a layout or hideLyrics false later,
  // in mergeRenderParams).
  const EXPLICIT_OFF: ChartRendition = {
    title: 'Autumn Leaves',
    concertKey: 'bf',
    octaveOffset: 0,
    options: { hideLyrics: false, noSectionBreaks: false },
  };
  for (const carrier of ['sharedSong', 'setlistItem', 'historyEntry', 'generateParams'] as const) {
    it(`${carrier}: options holding explicit false values round-trip unchanged (#987)`, () => {
      expect(roundTrip[carrier](EXPLICIT_OFF).options).toEqual({ hideLyrics: false, noSectionBreaks: false });
    });
  }

  it('encodeSetlistItemPatch keeps an explicit false in options (#987)', () => {
    expect(encodeSetlistItemPatch(EXPLICIT_OFF).options).toEqual({ hideLyrics: false, noSectionBreaks: false });
  });

  it('every notCarried entry states a reason', () => {
    for (const carrier of carriers) {
      for (const [field, policy] of Object.entries(CARRIER_FIELDS[carrier])) {
        if (policy === 'carried') continue;
        expect(policy.notCarried.length, `${carrier}.${field}`).toBeGreaterThan(10);
      }
    }
  });

  it('the table is the compile-time guard: omitting a field does not type-check', () => {
    // The real guard is compile-time (tsc -b checks this file); the runtime
    // assertion below only makes vitest register the case.
    // @ts-expect-error -- a carrier table that omits a ChartRendition field must not compile
    const incomplete: CarrierTable = { title: 'carried' };
    expect(incomplete).toBeDefined();
  });

  it('decodeFromSharedSong prefers top-level tempo and falls back to the legacy params keys', () => {
    expect(decodeFromSharedSong({ title: 'x', concertKey: 'c', tempoBpm: 150, params: { tempoBpm: '90' } }).tempoBpm).toBe(150);
    expect(decodeFromSharedSong({ title: 'x', concertKey: 'c', params: { tempoBpm: '90', timeSignature: '6/8' } }))
      .toMatchObject({ tempoBpm: 90, timeSignature: '6/8' });
  });

  it('encodeSharedSong never sends personal barstock presentation prefs (Task 3 fix round 1)', () => {
    const r: ChartRendition = {
      title: 'x', concertKey: 'c', octaveOffset: 0,
      options: { hideLyrics: true, barstockTextScale: '1.2', barstockSpacing: '1', barstockShowBarlines: true },
    };
    expect(encodeSharedSong(r, { source: 'barstock', currentPage: 0, pageCount: 0 }).params).toEqual({ hideLyrics: true });
    const prefsOnly: ChartRendition = { ...r, options: { barstockTextScale: '1.2' } };
    expect(encodeSharedSong(prefsOnly, { source: 'barstock', currentPage: 0, pageCount: 0 })).not.toHaveProperty('params');
  });

  it('encodeSharedSong carries the chart reference from its context, not from the rendition (#683)', () => {
    const r: ChartRendition = { title: 'Blue in Green', concertKey: 'c', octaveOffset: 0 };
    const song = encodeSharedSong(r, {
      source: 'pdf', currentPage: 0, pageCount: 3,
      chartId: 'nico/blue-in-green', version: 'a1b2c3', userHeld: true,
    });
    expect(song).toMatchObject({ source: 'pdf', chartId: 'nico/blue-in-green', version: 'a1b2c3', userHeld: true });
  });

  it('encodeSharedSong omits empty or undefined reference fields (#683)', () => {
    const r: ChartRendition = { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 };
    const emptied = encodeSharedSong(r, {
      source: 'standard', currentPage: 0, pageCount: 2,
      chartId: '', version: '', userHeld: undefined,
    });
    const bare = encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2 });
    for (const song of [emptied, bare]) {
      expect(song).not.toHaveProperty('chartId');
      expect(song).not.toHaveProperty('version');
      expect(song).not.toHaveProperty('userHeld');
    }
  });

  // #987: the leader's resolved layout rides the share top-level, like tempoBpm.
  it('encodeSharedSong puts a layout from its context at top level and adds no layout name to params (#987)', () => {
    const r: ChartRendition = { title: 'Lush Life', concertKey: 'df', octaveOffset: 0, options: { alternateChords: 'dfb' } };
    const song = encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2, layout: 'compact' });
    expect(song.layout).toBe('compact');
    expect(song.params).toEqual({ alternateChords: 'dfb' });
    const bare = encodeSharedSong({ title: 'Lush Life', concertKey: 'df', octaveOffset: 0 }, {
      source: 'standard', currentPage: 0, pageCount: 2, layout: 'compact',
    });
    expect(bare).not.toHaveProperty('params');
    expect(encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2 })).not.toHaveProperty('layout');
  });

  it('parseSharedSong returns the serialized layout; an unknown layout string parses as absent (#987)', () => {
    const r: ChartRendition = { title: 'Lush Life', concertKey: 'df', octaveOffset: 0 };
    const wire = serializeSharedSong(encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2, layout: 'compact' }));
    expect(wire.layout).toBe('compact');
    expect(parseSharedSong(wire as Parameters<typeof parseSharedSong>[0])!.layout).toBe('compact');
    const unknown = { ...wire, layout: 'cramped' };
    expect(parseSharedSong(unknown as Parameters<typeof parseSharedSong>[0])).not.toHaveProperty('layout');
    const notString = { ...wire, layout: 2 };
    expect(parseSharedSong(notString as unknown as Parameters<typeof parseSharedSong>[0])).not.toHaveProperty('layout');
  });

  it('decodeFromSharedSong of a share with a layout and no layout names in params has no layout name in options (#987)', () => {
    const decoded = decodeFromSharedSong({
      title: 'Lush Life', concertKey: 'df', octaveOffset: 0, layout: 'compact', params: { alternateChords: 'dfb' },
    } as Parameters<typeof decodeFromSharedSong>[0]);
    expect(decoded.options).toEqual({ alternateChords: 'dfb' });
    const noParams = decodeFromSharedSong({ title: 'Lush Life', concertKey: 'df', layout: 'compact' } as Parameters<typeof decodeFromSharedSong>[0]);
    expect(noParams).not.toHaveProperty('options');
  });

  it('encodeSetlistItemPatch with fields keeps only those fields (no catalog tempo pinned by an octave edit)', () => {
    expect(encodeSetlistItemPatch(FULL, ['octaveOffset'])).toEqual({ octaveOffset: -1 });
    expect(encodeSetlistItemPatch({ title: 't', concertKey: 'c', octaveOffset: 0 }, ['tempoBpm'])).toEqual({ tempoBpm: null });
  });
});

describe('stripCatalogTempo (Add to Setlist, fix round 1)', () => {
  const base: ChartRendition = { title: 't', concertKey: 'c', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' };

  it('drops tempo and time signature that equal the song defaults', () => {
    expect(stripCatalogTempo(base, { tempoBpm: 120, timeSignature: '4/4' })).toEqual({ title: 't', concertKey: 'c', octaveOffset: 0 });
  });

  it('keeps values the user changed, and strips nothing when the defaults are unknown', () => {
    expect(stripCatalogTempo({ ...base, tempoBpm: 150 }, { tempoBpm: 120, timeSignature: '3/4' })).toEqual({ ...base, tempoBpm: 150 });
    expect(stripCatalogTempo(base, {})).toEqual(base);
  });
});

describe('encodeSharedSong: the page range of one song of a PDF with many songs', () => {
  it('rides from the context and round-trips through serialize and parse', () => {
    const r: ChartRendition = { title: 'Wave', concertKey: '', octaveOffset: 0 };
    const song = encodeSharedSong(r, { source: 'pdf', currentPage: 0, pageCount: 6, version: 'h', userHeld: true, pages: '7-12' });
    expect(song.pages).toBe('7-12');
    const parsed = parseSharedSong(serializeSharedSong(song) as Parameters<typeof parseSharedSong>[0]);
    expect(parsed).toEqual(song);
    expect(encodeSharedSong(r, { source: 'pdf', currentPage: 0, pageCount: 6 })).not.toHaveProperty('pages');
  });
});
