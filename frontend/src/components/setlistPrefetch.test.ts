import { describe, it, expect } from 'vitest';
import { getSongItems, buildBatches, buildInitialStatus, computePrefetchWindow, itemFetchSignature, renditionCacheKey, chartVersionToken, rowChartVersion, pdfCacheRequestKey, isCacheEntryFresh, selectCacheEvictions, selectCacheableSongIndices, isWindowPrefetchable, offlineCacheLabel, offlineCacheIsSaved, offlineCacheDetail, offlineRetryIndices, summarizeOfflineCache, offlineUnavailableNotice, OFFLINE_UNAVAILABLE_NOTICE, type OfflineCacheState } from './setlistPrefetch';
import { routeRow } from './setlistRowLogic';
import type { SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import type { PdfRowRef } from '@/utils/offlinePdfLogic';
import { layoutToOptions } from '@/utils/chartLayout';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { preferredVersion, type SongGroup } from '@/utils/songVersionsLogic';

function item(title: string, isSetBreak = false): SetlistItem {
  return { id: title, songTitle: title, position: 0, octaveOffset: 0, notes: null, isSetBreak };
}

function song(title: string, extra: Partial<SongSummary> = {}): SongSummary {
  return { title, default_key: 'C', ...extra } as SongSummary;
}

function barstock(title: string): SongSummary {
  return { title, default_key: 'C', format: 'barstock', chart_content: 'A | B' } as SongSummary;
}

// ============================================================================
// getSongItems
// ============================================================================

describe('getSongItems', () => {
  it('returns all items when none are set breaks', () => {
    const items = [item('A'), item('B'), item('C')];
    const result = getSongItems(items);
    expect(result).toHaveLength(3);
    expect(result.map(r => r.item.songTitle)).toEqual(['A', 'B', 'C']);
  });

  it('filters out set breaks', () => {
    const items = [item('A'), item('Break', true), item('B')];
    const result = getSongItems(items);
    expect(result).toHaveLength(2);
    expect(result.map(r => r.item.songTitle)).toEqual(['A', 'B']);
  });

  it('preserves original indices', () => {
    const items = [item('A'), item('Break', true), item('B')];
    const result = getSongItems(items);
    expect(result[0].index).toBe(0);
    expect(result[1].index).toBe(2);
  });

  it('returns empty for all set breaks', () => {
    const items = [item('B1', true), item('B2', true)];
    expect(getSongItems(items)).toEqual([]);
  });

  it('returns empty for empty list', () => {
    expect(getSongItems([])).toEqual([]);
  });
});

// ============================================================================
// buildBatches
// ============================================================================

describe('buildBatches', () => {
  it('splits into equal batches', () => {
    const result = buildBatches([1, 2, 3, 4], 2);
    expect(result).toEqual([[1, 2], [3, 4]]);
  });

  it('handles remainder in last batch', () => {
    const result = buildBatches([1, 2, 3, 4, 5], 2);
    expect(result).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('single batch when items <= batchSize', () => {
    const result = buildBatches([1, 2], 4);
    expect(result).toEqual([[1, 2]]);
  });

  it('each item in its own batch when batchSize is 1', () => {
    const result = buildBatches(['a', 'b', 'c'], 1);
    expect(result).toEqual([['a'], ['b'], ['c']]);
  });

  it('returns empty for empty input', () => {
    expect(buildBatches([], 4)).toEqual([]);
  });

  it('handles the default batch size of 4', () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const result = buildBatches(items, 4);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual([0, 1, 2, 3]);
    expect(result[1]).toEqual([4, 5, 6, 7]);
    expect(result[2]).toEqual([8, 9]);
  });
});

// ============================================================================
// buildInitialStatus
// ============================================================================

describe('buildInitialStatus', () => {
  it('marks all non-break items as pending', () => {
    const items = [item('A'), item('B'), item('C')];
    expect(buildInitialStatus(items)).toEqual({ 0: 'pending', 1: 'pending', 2: 'pending' });
  });

  it('skips set breaks', () => {
    const items = [item('A'), item('Break', true), item('B')];
    expect(buildInitialStatus(items)).toEqual({ 0: 'pending', 2: 'pending' });
  });

  it('returns empty for empty list', () => {
    expect(buildInitialStatus([])).toEqual({});
  });

  it('returns empty when all are set breaks', () => {
    const items = [item('B1', true), item('B2', true)];
    expect(buildInitialStatus(items)).toEqual({});
  });
});

// ============================================================================
// computePrefetchWindow
// ============================================================================

describe('computePrefetchWindow', () => {
  const songs = (n: number) => Array.from({ length: n }, (_, i) => item(`S${i}`));

  it('null anchor yields the first window+1 songs', () => {
    expect(computePrefetchWindow(songs(10), null)).toEqual([0, 1, 2, 3]);
  });

  it('anchor in the middle yields ± window, nearest first', () => {
    const result = computePrefetchWindow(songs(20), 10);
    expect(result).toHaveLength(7);
    expect(result[0]).toBe(10);
    expect([...result].sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12, 13]);
  });

  it('clamps at the start of the list', () => {
    const result = computePrefetchWindow(songs(20), 1);
    expect([...result].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  it('clamps at the end of the list', () => {
    const result = computePrefetchWindow(songs(10), 9);
    expect([...result].sort((a, b) => a - b)).toEqual([6, 7, 8, 9]);
  });

  it('window counts songs, not raw indices, across set breaks', () => {
    const items = [item('A'), item('Break', true), item('B'), item('C'), item('Break2', true), item('D')];
    // Anchor on B (index 2): window 1 → A (0), B (2), C (3)
    const result = computePrefetchWindow(items, 2, 1);
    expect([...result].sort((a, b) => a - b)).toEqual([0, 2, 3]);
  });

  it('never includes set breaks', () => {
    const items = [item('Break', true), item('A'), item('Break2', true), item('B')];
    const result = computePrefetchWindow(items, 1, 3);
    expect(result).toEqual(expect.arrayContaining([1, 3]));
    expect(result).not.toContain(0);
    expect(result).not.toContain(2);
  });

  it('anchor pointing at a removed/invalid index falls back to list head', () => {
    expect(computePrefetchWindow(songs(10), 99)).toEqual([0, 1, 2, 3]);
  });

  it('covers the whole list when window exceeds it', () => {
    const result = computePrefetchWindow(songs(3), 1, 10);
    expect([...result].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('returns empty for empty list', () => {
    expect(computePrefetchWindow([], null)).toEqual([]);
  });
});

// ============================================================================
// rowChartVersion (chart import Phase 3, Part B)
// ============================================================================

describe('rowChartVersion', () => {
  const instrument = { transposition: 'C', clef: 'treble', label: 'Concert' } as Instrument;
  const providers = { standard: { includeVersion: 'inc1' } } as unknown as Parameters<typeof chartVersionToken>[1];
  const hosted = { song_id: 'cat-wave', core_modified: '2026-08-01T00:00:00Z', format: 'standard' };

  it('a row that is not a stand-in signs byte-identically to chartVersionToken', () => {
    expect(rowChartVersion(hosted, providers)).toBe(chartVersionToken(hosted, providers));
    expect(rowChartVersion(hosted, providers, undefined)).toBe(chartVersionToken(hosted, providers));
    expect(rowChartVersion(undefined, undefined)).toBe(chartVersionToken(undefined, undefined));
    const a = item('A');
    expect(itemFetchSignature(a, instrument, rowChartVersion(hosted, providers), 'd', {}))
      .toBe(itemFetchSignature(a, instrument, chartVersionToken(hosted, providers), 'd', {}));
    expect(itemFetchSignature(a, instrument, rowChartVersion(undefined, undefined))).toBe('["A","A",null,0,null,"C","treble","|",""]');
  });

  it("a stand-in route appends the stand-in's song id, so two stand-ins with one version token never share a key", () => {
    const twin = { ...hosted, song_id: 'cat-wave-2' };
    expect(rowChartVersion(hosted, providers, { entry: hosted })).toBe(`${chartVersionToken(hosted, providers)}|cat-wave`);
    expect(rowChartVersion(twin, providers, { entry: twin })).not.toBe(rowChartVersion(hosted, providers, { entry: hosted }));
    expect(rowChartVersion(hosted, providers, { entry: hosted })).not.toBe(rowChartVersion(hosted, providers));
  });
});

// ============================================================================
// itemFetchSignature
// ============================================================================

describe('itemFetchSignature', () => {
  const instrument = { transposition: 'C', clef: 'treble', label: 'Concert' } as Instrument;

  it.each(['canonical', 'legacy params', 'legacy top-level'] as const)('invalidates cached PDFs when %s lyrics language changes', (shape) => {
    const withLanguage = (language: string): SetlistItem => ({
      ...item('A'),
      ...(shape === 'canonical'
        ? { rendition: { title: 'A', concertKey: 'c', octaveOffset: 0, lyricsLanguage: language } }
        : shape === 'legacy params' ? { params: { lyricsLanguage: language } } : { lyricsLanguage: language }),
    });
    expect(itemFetchSignature(withLanguage('french'), instrument)).not.toBe(itemFetchSignature(withLanguage('english'), instrument));
  });

  it('preserves existing offline keys when no language override is saved', () => {
    expect(itemFetchSignature(item('A'), instrument)).toBe('["A","A",null,0,null,"C","treble","",""]');
    expect(itemFetchSignature({ ...item('A'), params: { alternateChords: 'oldreal' } }, instrument))
      .toBe('["A","A",null,0,{"alternateChords":"oldreal"},"C","treble","",""]');
  });

  it('is stable across calls for the same item', () => {
    const a = item('A');
    expect(itemFetchSignature(a, instrument)).toBe(itemFetchSignature({ ...a }, instrument));
  });

  it('changes when the octave offset changes', () => {
    const a = item('A');
    const bumped = { ...a, octaveOffset: 1 };
    expect(itemFetchSignature(a, instrument)).not.toBe(itemFetchSignature(bumped, instrument));
  });

  it('changes when the instrument transposition changes', () => {
    const a = item('A');
    const bb = { ...instrument, transposition: 'Bb' } as Instrument;
    expect(itemFetchSignature(a, instrument)).not.toBe(itemFetchSignature(a, bb));
  });

  it('ignores instrument label (not a fetch input)', () => {
    const a = item('A');
    const relabeled = { ...instrument, label: 'Other' } as Instrument;
    expect(itemFetchSignature(a, instrument)).toBe(itemFetchSignature(a, relabeled));
  });

  it('changes when the chart version token changes (#163)', () => {
    const a = item('A');
    expect(itemFetchSignature(a, instrument, 'v1|inc1')).not.toBe(itemFetchSignature(a, instrument, 'v2|inc1'));
  });

  it('defaults to an empty version token (back-compat call shape)', () => {
    const a = item('A');
    expect(itemFetchSignature(a, instrument)).toBe(itemFetchSignature(a, instrument, ''));
  });

  // #987: the personal Layout and Hide lyrics preferences change what the
  // server draws, so they are part of a cached PDF's identity. Nothing else
  // personal is (printNoteNames is a known gap, out of scope here).
  describe('personal layout and lyrics (#987)', () => {
    const COMPACT = { noManualBreaks: true, noManualPageBreaks: true };
    const UNTOUCHED = '["A","A",null,0,null,"C","treble","",""]';
    const withParams = (params: Record<string, string | boolean>): SetlistItem => ({ ...item('A'), params });

    it('with personal omitted or empty, the signature is the pre-#987 literal (offline-pinned blobs keep hitting)', () => {
      expect(itemFetchSignature(item('A'), instrument)).toBe(UNTOUCHED);
      expect(itemFetchSignature(item('A'), instrument, '', undefined, {})).toBe(UNTOUCHED);
    });

    it('a compact personal layout changes the signature', () => {
      expect(itemFetchSignature(item('A'), instrument, '', undefined, COMPACT)).not.toBe(UNTOUCHED);
    });

    it('hidden lyrics in the personal preference change the signature', () => {
      expect(itemFetchSignature(item('A'), instrument, '', undefined, { hideLyrics: true })).not.toBe(UNTOUCHED);
    });

    it('an item at explicit Spacious under a compact preference signs like an untouched item under none', () => {
      const spacious = withParams({ noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false });
      expect(itemFetchSignature(spacious, instrument, '', undefined, COMPACT)).toBe(UNTOUCHED);
    });

    it('an item at its own Compact signs like an untouched item under a Compact preference', () => {
      expect(itemFetchSignature(withParams(COMPACT), instrument))
        .toBe(itemFetchSignature(item('A'), instrument, '', undefined, COMPACT));
    });

    it('a note-names preference leaves the signature unchanged', () => {
      expect(itemFetchSignature(item('A'), instrument, '', undefined, { printNoteNames: true })).toBe(UNTOUCHED);
      expect(itemFetchSignature(item('A'), instrument, '', undefined, { multiMeasureChords: true })).toBe(UNTOUCHED);
    });

    it('the params slot is the merged params with keys sorted, under every preference', () => {
      const own = withParams({ hideLyrics: true, alternateChords: 'billevans' });
      const sorted = '["A","A",null,0,{"alternateChords":"billevans","hideLyrics":true},"C","treble","",""]';
      expect(itemFetchSignature(own, instrument)).toBe(sorted);
      expect(itemFetchSignature(own, instrument, '', undefined, { hideLyrics: true })).toBe(sorted);
      expect(itemFetchSignature(withParams({ z: 'last', a: 'first' }), instrument, '', undefined, { hideLyrics: true }))
        .toBe('["A","A",null,0,{"a":"first","hideLyrics":true,"z":"last"},"C","treble","",""]');
    });

    it('stored key order never changes the signature', () => {
      expect(itemFetchSignature(withParams({ z: 'last', a: 'first' }), instrument))
        .toBe(itemFetchSignature(withParams({ a: 'first', z: 'last' }), instrument));
    });
  });

  // #1030: one key per drawing. Chart Options stores an explicit choice with
  // `false` values (Compact is noSectionBreaks: false), and the preference
  // reaches the same drawing without them: both spell one key.
  describe('one key per drawing (#1030)', () => {
    const LAYOUTS = ['spacious', 'compact', 'extraCompact'] as const;
    const PREFERENCES = LAYOUTS.flatMap((chartLayout) => [false, true].map((hideLyrics) => personalRenderParamsFrom({ chartLayout, hideLyrics })));
    const withParams = (params: Record<string, string | boolean>): SetlistItem => ({ ...item('A'), params });
    const explicit = (layout: (typeof LAYOUTS)[number], hideLyrics: boolean, extra: Record<string, string | boolean> = {}) =>
      withParams({ ...layoutToOptions(layout), hideLyrics, ...extra });

    it('an explicit Compact stored with noSectionBreaks: false signs like an untouched item under a Compact preference', () => {
      const stored = explicit('compact', false);
      expect(stored.params).toMatchObject({ noSectionBreaks: false, hideLyrics: false });
      expect(itemFetchSignature(stored, instrument))
        .toBe(itemFetchSignature(item('A'), instrument, '', undefined, personalRenderParamsFrom({ chartLayout: 'compact', hideLyrics: false })));
    });

    it('an explicit Spacious with lyrics shown signs like an untouched item with no preference', () => {
      expect(itemFetchSignature(explicit('spacious', false), instrument)).toBe('["A","A",null,0,null,"C","treble","",""]');
    });

    it.each(LAYOUTS.flatMap((layout) => [false, true].map((hidden) => [layout, hidden] as const)))(
      'an item at its own %s, hideLyrics %s, has the same key under all six preferences',
      (layout, hidden) => {
        const own = explicit(layout, hidden, { alternateChords: 'billevans' });
        const keys = new Set([itemFetchSignature(own, instrument), ...PREFERENCES.map((p) => itemFetchSignature(own, instrument, '', undefined, p))]);
        expect(keys.size).toBe(1);
      },
    );

    it('an item with only its own Layout still follows the Hide lyrics preference', () => {
      const own = withParams(layoutToOptions('compact'));
      const shown = itemFetchSignature(own, instrument, '', undefined, personalRenderParamsFrom({ chartLayout: 'spacious', hideLyrics: false }));
      expect(itemFetchSignature(own, instrument, '', undefined, personalRenderParamsFrom({ chartLayout: 'extraCompact', hideLyrics: false }))).toBe(shown);
      expect(itemFetchSignature(own, instrument, '', undefined, personalRenderParamsFrom({ chartLayout: 'spacious', hideLyrics: true }))).not.toBe(shown);
    });

    it('the six drawings of an untouched item keep six keys', () => {
      expect(new Set(PREFERENCES.map((p) => itemFetchSignature(item('A'), instrument, '', undefined, p))).size).toBe(6);
    });

    it('the six explicit drawings keep six keys', () => {
      const keys = LAYOUTS.flatMap((layout) => [false, true].map((hidden) => itemFetchSignature(explicit(layout, hidden), instrument)));
      expect(new Set(keys).size).toBe(6);
    });

    it('an option outside the two-level names stays in the key, false included', () => {
      const base = itemFetchSignature(item('A'), instrument);
      expect(itemFetchSignature(withParams({ alternateChords: 'billevans' }), instrument)).not.toBe(base);
      expect(itemFetchSignature(withParams({ alternateChords: 'billevans' }), instrument))
        .not.toBe(itemFetchSignature(withParams({ alternateChords: 'oldreal' }), instrument));
      expect(itemFetchSignature(withParams({ noIntro: false }), instrument)).not.toBe(base);
    });
  });

  // #300: the reader's per-user key override on a book-bound setlist renders a
  // DIFFERENT chart, so it has to be part of the cached blob's identity.
  describe('effective key override (#300)', () => {
    const keyed = (): SetlistItem => ({ ...item('A'), rendition: { title: 'A', concertKey: 'c', octaveOffset: 0 } });

    it('passing the item own key reproduces the pre-#300 signature byte-for-byte', () => {
      const a = keyed();
      expect(itemFetchSignature(a, instrument, 'v1', 'c')).toBe(itemFetchSignature(a, instrument, 'v1'));
    });

    it('a null override (item has no key) also reproduces it', () => {
      const a = item('A');
      expect(itemFetchSignature(a, instrument, 'v1', null)).toBe(itemFetchSignature(a, instrument, 'v1'));
    });

    it('a different effective key changes the signature — cached blobs cannot collide', () => {
      const a = keyed();
      expect(itemFetchSignature(a, instrument, 'v1', 'ef')).not.toBe(itemFetchSignature(a, instrument, 'v1'));
    });

    it('two readers with different overrides get different signatures', () => {
      const a = keyed();
      expect(itemFetchSignature(a, instrument, 'v1', 'ef')).not.toBe(itemFetchSignature(a, instrument, 'v1', 'g'));
    });
  });
});

describe('renditionCacheKey', () => {
  const base = {
    chartId: 'c1',
    version: 'v1',
    includeVersion: 'inc1',
    concertKey: 'c',
    octaveOffset: 0,
    params: { lyrics: 'english', alternateChords: false } as Record<string, string | boolean>,
    instrument: { transposition: 'C', clef: 'treble' },
  };

  it('changes when the version, includeVersion, key, octave, params or instrument change', () => {
    const k = renditionCacheKey(base);
    const variants = [
      { ...base, chartId: 'c2' },
      { ...base, version: 'v2' },
      { ...base, includeVersion: 'inc2' },
      { ...base, concertKey: 'ef' },
      { ...base, octaveOffset: 1 },
      { ...base, params: { ...base.params, lyrics: 'french' } },
      { ...base, instrument: { transposition: 'Bb', clef: 'treble' } },
      { ...base, instrument: { transposition: 'C', clef: 'bass' } },
    ];
    for (const v of variants) expect(renditionCacheKey(v)).not.toBe(k);
    expect(new Set(variants.map(renditionCacheKey)).size).toBe(variants.length);
  });

  it('two renditions that differ only in a personal param have different keys', () => {
    const a = renditionCacheKey({ ...base, params: { noteNames: true } });
    const b = renditionCacheKey({ ...base, params: { noteNames: false } });
    expect(a).not.toBe(b);
  });

  it('refuses an empty version (an edited copy must pass sha256(text))', () => {
    expect(() => renditionCacheKey({ ...base, version: '' })).toThrow(/version/);
  });

  it('does not depend on param order and never equals a server-path signature', () => {
    const a = renditionCacheKey({ ...base, params: { a: '1', b: true } });
    const b = renditionCacheKey({ ...base, params: { b: true, a: '1' } });
    expect(a).toBe(b);
    expect(a.startsWith('["engraved",')).toBe(true);
  });
});

// ============================================================================
// chartVersionToken (#163)
// ============================================================================

describe('chartVersionToken', () => {
  const providers = {
    standard: { includeVersion: 'inc-std' },
    custom: { includeVersion: 'inc-cus' },
  };

  it('combines core_modified with the standard provider includeVersion', () => {
    expect(chartVersionToken({ core_modified: '2026-06-10T12:00:00Z' }, providers))
      .toBe('2026-06-10T12:00:00Z|inc-std');
  });

  it('uses the custom provider for custom-format songs', () => {
    expect(chartVersionToken({ core_modified: 'x', format: 'custom' }, providers)).toBe('x|inc-cus');
  });

  it('changes when core_modified changes (Eric pushes a Core)', () => {
    expect(chartVersionToken({ core_modified: 'a' }, providers))
      .not.toBe(chartVersionToken({ core_modified: 'b' }, providers));
  });

  it('changes when includeVersion changes (Include-only push)', () => {
    expect(chartVersionToken({ core_modified: 'a' }, { standard: { includeVersion: 'i1' } }))
      .not.toBe(chartVersionToken({ core_modified: 'a' }, { standard: { includeVersion: 'i2' } }));
  });

  it('degrades to empty parts when the entry or providers are missing', () => {
    expect(chartVersionToken(undefined, undefined)).toBe('|');
    expect(chartVersionToken({ core_modified: null }, {})).toBe('|');
  });
});

// ============================================================================
// Persistent cache helpers (#160 part 2)
// ============================================================================

describe('pdfCacheRequestKey', () => {
  it('is deterministic and URL-safe for JSON signatures', () => {
    const sig = '["id-1","Água de Beber","ef",0,{"a":1},"C","treble"]';
    expect(pdfCacheRequestKey(sig)).toBe(pdfCacheRequestKey(sig));
    expect(pdfCacheRequestKey(sig)).not.toContain('"');
    expect(pdfCacheRequestKey(sig)).toMatch(/^\/__pdf-cache\//);
  });

  it('distinguishes different signatures', () => {
    expect(pdfCacheRequestKey('a')).not.toBe(pdfCacheRequestKey('b'));
  });
});

describe('isCacheEntryFresh', () => {
  const ttl = 1000;

  it('is fresh within the TTL and stale at/after it', () => {
    expect(isCacheEntryFresh(5000, 5999, ttl)).toBe(true);
    expect(isCacheEntryFresh(5000, 6000, ttl)).toBe(false);
  });

  it('treats missing or invalid storedAt as stale', () => {
    expect(isCacheEntryFresh(NaN, 6000, ttl)).toBe(false);
    expect(isCacheEntryFresh(0, 6000, ttl)).toBe(false);
  });
});

describe('selectCacheEvictions', () => {
  const ttl = 1000;
  const entry = (url: string, storedAt: number) => ({ url, storedAt });
  const pin = (url: string, storedAt: number) => ({ url, storedAt, pinned: true });
  const BIG = 1000;

  it('evicts expired entries regardless of the cap', () => {
    const entries = [entry('old', 100), entry('new', 5900)];
    expect(selectCacheEvictions(entries, 6000, ttl, 10, BIG)).toEqual(['old']);
  });

  it('evicts the oldest fresh entries beyond the cap', () => {
    const entries = [entry('a', 5100), entry('b', 5300), entry('c', 5200)];
    expect(selectCacheEvictions(entries, 6000, ttl, 2, BIG)).toEqual(['a']);
  });

  it('evicts nothing when under the cap and fresh', () => {
    expect(selectCacheEvictions([entry('a', 5900)], 6000, ttl, 2, BIG)).toEqual([]);
  });

  it('expired entries do not count against the cap', () => {
    const entries = [entry('dead', 100), entry('a', 5100), entry('b', 5200)];
    expect(selectCacheEvictions(entries, 6000, ttl, 2, BIG)).toEqual(['dead']);
  });

  // #252: the camp case is "saved in August, played a week later, no network".
  it('never TTL-evicts a pinned entry, however old', () => {
    const ancient = pin('camp', 1);
    expect(selectCacheEvictions([ancient], 1e12, ttl, 10, BIG)).toEqual([]);
  });

  it('pinned entries do not consume the unpinned budget', () => {
    // 3 pinned + 2 fresh unpinned, unpinned cap 2 → nothing over budget.
    const entries = [pin('p1', 10), pin('p2', 20), pin('p3', 30), entry('a', 5100), entry('b', 5200)];
    expect(selectCacheEvictions(entries, 6000, ttl, 2, BIG)).toEqual([]);
  });

  it('browsing a second setlist cannot evict the saved one', () => {
    // 125 pinned camp charts + 40 unpinned window-prefetch entries, cap 30.
    const camp = Array.from({ length: 125 }, (_, i) => pin(`camp-${i}`, 1000 + i));
    const browsed = Array.from({ length: 40 }, (_, i) => entry(`browse-${i}`, 5000 + i));
    const evicted = selectCacheEvictions([...camp, ...browsed], 5500, ttl, 30, BIG);
    expect(evicted.every(url => url.startsWith('browse-'))).toBe(true);
    expect(evicted).toHaveLength(10);
  });

  it('evicts the oldest pinned entries beyond the pinned budget', () => {
    const entries = [pin('p1', 30), pin('p2', 10), pin('p3', 20)];
    expect(selectCacheEvictions(entries, 6000, ttl, 10, 2)).toEqual(['p2']);
  });
});

// ============================================================================
// selectCacheableSongIndices (#256 — which items get a PDF pre-cached)
// ============================================================================

describe('selectCacheableSongIndices', () => {
  it('excludes set breaks', () => {
    const items = [item('A'), item('Break', true), item('B')];
    const catalog = [song('A'), song('B')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0, 2]);
  });

  it('excludes barstock songs (rendered client-side, no PDF)', () => {
    const items = [item('Std'), item('Chart')];
    const catalog = [song('Std'), barstock('Chart')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('excludes an imported item naming a chart nobody holds (chartId, no songID), even when a catalog song shares its title', () => {
    const items = [item('Known'), { ...item('Known'), id: 'ghost', chartId: 'eric/known' }];
    const catalog = [song('Known')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('includes songs missing from the catalog (fall back to PDF render path)', () => {
    const items = [item('Known'), item('Unknown')];
    const catalog = [song('Known')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0, 1]);
  });

  it('preserves original indices across mixed content', () => {
    // index 0 barstock, 1 break, 2 standard
    const items = [item('B0'), item('Break', true), item('Std')];
    const catalog = [barstock('B0'), song('Std')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([2]);
  });

  it('returns empty when every song is barstock or a break', () => {
    const items = [item('C1'), item('Break', true), item('C2')];
    const catalog = [barstock('C1'), barstock('C2')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([]);
  });

  it('a barstock entry with empty chart_content is treated as cacheable (needs the PDF path)', () => {
    const items = [item('Half')];
    const catalog = [song('Half', { format: 'barstock', chart_content: '' })];
    // isBarstockSong requires non-empty chart_content, so this still needs a PDF
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('excludes uploaded PDFs (already held in the user\'s storage, nothing to generate)', () => {
    const items = [item('Std'), item('Uploaded')];
    const catalog = [song('Std'), song('Uploaded', { format: 'pdf-upload', pdf_file_id: 'f1' })];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('excludes a drv: row whose chart is not on this device (stage 1: not held, so nothing to cache)', () => {
    const items = [item('Known'), { ...item('Known'), id: 'theirs', songID: 'drv:someone-elses-file' }];
    const catalog = [song('Known')];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('excludes a Drive-held LilyPond chart (rendered on demand, nothing to pre-cache)', () => {
    const items = [item('Std'), { ...item('Core'), songID: 'drv:ly1' }];
    const catalog = [song('Std'), song('Core', { format: 'lilypond', ly_file_id: 'ly1', song_id: 'drv:ly1' })];
    expect(selectCacheableSongIndices(items, catalog)).toEqual([0]);
  });

  it('counts a mirrored Drive-held LilyPond chart: engraving here fills the same cache', () => {
    const items = [item('Std'), { ...item('Core'), songID: 'drv:ly1' }, { ...item('Other'), songID: 'drv:ly2' }];
    const catalog = [
      song('Std'),
      song('Core', { format: 'lilypond', ly_file_id: 'ly1', song_id: 'drv:ly1' }),
      song('Other', { format: 'lilypond', ly_file_id: 'ly2', song_id: 'drv:ly2' }),
    ];
    const engravesHere = (entry: { song_id?: string | null }) => entry.song_id === 'drv:ly1';
    expect(selectCacheableSongIndices(items, catalog, engravesHere)).toEqual([0, 1]);
  });

  describe('uploaded PDFs, counted when the account keeps them', () => {
    const pdfSong = (song_id: string, title: string, extra: Pick<Partial<SongSummary>, 'pdf_pages' | 'collection_id' | 'collection_entry_id'> = {}) =>
      song(title, { song_id, format: 'pdf-upload', pdf_file_id: song_id.slice(4).split('#')[0], default_key: '', ...extra });
    const coll = (title: string, entryId: string) =>
      pdfSong(`drv:coll#p1-2.${entryId}`, title, { pdf_pages: { first: 1, last: 2 }, collection_id: 'coll', collection_entry_id: entryId });
    const row = (title: string, songID: string) => ({ ...item(title), songID });
    const pdfItems = [row('One', 'drv:coll#p1-2.e1'), row('Two', 'drv:coll#p1-2.e2'), row('Solo', 'drv:solo')];
    const pdfCatalog = [coll('One', 'e1'), coll('Two', 'e2'), pdfSong('drv:solo', 'Solo')];

    it('three PDF lines, two songs of one collection, are three indices with keepsPdfs and none without', () => {
      expect(selectCacheableSongIndices(pdfItems, pdfCatalog, undefined, { driveListed: true, keepsPdfs: true })).toEqual([0, 1, 2]);
      expect(selectCacheableSongIndices(pdfItems, pdfCatalog, undefined, { driveListed: true })).toEqual([]);
      expect(selectCacheableSongIndices(pdfItems, pdfCatalog, undefined, { driveListed: true, keepsPdfs: false })).toEqual([]);
    });
    it('a mixed setlist gives the union of hosted charts and PDFs', () => {
      const items = [item('Std'), ...pdfItems, item('Chart')];
      const catalog = [song('Std'), barstock('Chart'), ...pdfCatalog];
      expect(selectCacheableSongIndices(items, catalog, undefined, { driveListed: true, keepsPdfs: true })).toEqual([0, 1, 2, 3]);
      expect(selectCacheableSongIndices(items, catalog, undefined, { driveListed: true })).toEqual([0]);
    });
    it('a PDF line the reader does not hold (not-held) is never counted', () => {
      const items = [row('Theirs', 'drv:someone-elses-file'), ...pdfItems];
      expect(selectCacheableSongIndices(items, pdfCatalog, undefined, { driveListed: true, keepsPdfs: true })).toEqual([1, 2, 3]);
    });
    it('a stand-in PDF line is counted with keepsPdfs and a standIn context', () => {
      const standIn = {
        pick: (group: SongGroup) => preferredVersion(group, { instrument: { transposition: 'C', clef: 'treble' }, uid: 'reader', publisher: null, pinnedSongId: null }),
        uid: 'reader',
        publisher: null,
      };
      const items = [row('Solo', 'drv:someone-elses-file')];
      expect(selectCacheableSongIndices(items, [pdfSong('drv:solo', 'Solo')], undefined, { driveListed: true, standIn, keepsPdfs: true })).toEqual([0]);
      expect(selectCacheableSongIndices(items, [pdfSong('drv:solo', 'Solo')], undefined, { driveListed: true, standIn })).toEqual([]);
    });
  });

  describe('a row the reader\'s own chart stands in for (chart import Phase 3, Part B)', () => {
    const standIn = {
      pick: (group: SongGroup) => preferredVersion(group, { instrument: { transposition: 'C', clef: 'treble' }, uid: 'reader', publisher: null, pinnedSongId: null }),
      uid: 'reader',
      publisher: null,
    };
    const items = [{ ...item('Known'), id: 'theirs', songID: 'drv:someone-elses-file' }];
    const catalog = [song('Known')];
    it('counts the same-titled hosted song standing in once the Drive list has settled', () => {
      expect(selectCacheableSongIndices(items, catalog, undefined, { driveListed: true, standIn })).toEqual([0]);
    });
    it('does not count it while the Drive list loads: the prefetch refuses the row then', () => {
      expect(selectCacheableSongIndices(items, catalog, undefined, { driveListed: false, standIn })).toEqual([]);
    });
  });
});

// ============================================================================
// Offline cache state — label, evidence, resumable retry (#256, #252)
// ============================================================================

const state = (over: Partial<OfflineCacheState>): OfflineCacheState =>
  ({ status: 'idle', done: 0, total: 0, misses: [], ...over });

describe('offlineCacheLabel', () => {
  it('idle reads as the call to action', () => {
    expect(offlineCacheLabel(state({}))).toBe('Save offline');
  });

  it('shows n/m progress while caching', () => {
    expect(offlineCacheLabel(state({ status: 'caching', done: 2, total: 5 }))).toBe('Caching 2/5…');
  });

  // The count is the evidence: "Saved offline" alone was unfalsifiable.
  it('states how many charts are cached when fully saved', () => {
    expect(offlineCacheLabel(state({ status: 'saved', done: 125, total: 125 }))).toBe('Saved offline (125)');
  });

  it('offers to fetch only what is missing when partial', () => {
    const s = state({ status: 'partial', done: 122, total: 125, misses: [
      { index: 1, title: 'A' }, { index: 2, title: 'B' }, { index: 3, title: 'C' },
    ] });
    expect(offlineCacheLabel(s)).toBe('Save 3 missing');
  });

  it('says it is checking while probing the cache', () => {
    expect(offlineCacheLabel(state({ status: 'checking', total: 125 }))).toBe('Checking…');
  });
});

describe('offlineCacheIsSaved', () => {
  it('true only when verified fully cached', () => {
    expect(offlineCacheIsSaved(state({ status: 'saved', done: 1, total: 1 }))).toBe(true);
  });
  it('false when partial — a partial save must not read as done', () => {
    expect(offlineCacheIsSaved(state({ status: 'partial', done: 4, total: 5, misses: [{ index: 9, title: 'X' }] }))).toBe(false);
  });
  it('false when idle', () => {
    expect(offlineCacheIsSaved(state({}))).toBe(false);
  });
  it('false while actively caching', () => {
    expect(offlineCacheIsSaved(state({ status: 'caching', done: 2, total: 5 }))).toBe(false);
  });
});

describe('offlineUnavailableNotice (#359)', () => {
  it('reads the plain notice as soon as the registration is known to have failed', () => {
    expect(OFFLINE_UNAVAILABLE_NOTICE).toBe('Offline saving is unavailable in this browser');
    expect(offlineUnavailableNotice('unavailable')).toBe(OFFLINE_UNAVAILABLE_NOTICE);
  });
  it('says nothing while the registration is pending or once it succeeded', () => {
    expect(offlineUnavailableNotice('pending')).toBeNull();
    expect(offlineUnavailableNotice('registered')).toBeNull();
  });
});

describe('offlineCacheDetail', () => {
  it('names the missing charts', () => {
    const s = state({ status: 'partial', done: 3, total: 5, misses: [
      { index: 1, title: 'Sunny' }, { index: 4, title: 'Triste' },
    ] });
    expect(offlineCacheDetail(s)).toBe('3/5 cached — missing: Sunny, Triste');
  });

  it('caps the list at three and counts the rest', () => {
    const misses = ['A', 'B', 'C', 'D', 'E'].map((title, index) => ({ index, title }));
    const s = state({ status: 'partial', done: 120, total: 125, misses });
    expect(offlineCacheDetail(s)).toBe('120/125 cached — missing: A, B, C +2 more');
  });

  it('is silent when nothing is missing', () => {
    expect(offlineCacheDetail(state({ status: 'saved', done: 5, total: 5 }))).toBeNull();
    expect(offlineCacheDetail(state({}))).toBeNull();
  });
});

describe('offlineRetryIndices', () => {
  const all = [0, 2, 5, 7, 9];

  it('fetches everything on a first save', () => {
    expect(offlineRetryIndices(state({}), all)).toEqual(all);
  });

  // The point of the slice: a failed 125-song run retries 2 charts, not 125.
  it('fetches only the known misses after a partial run', () => {
    const s = state({ status: 'partial', done: 3, total: 5, misses: [
      { index: 2, title: 'B' }, { index: 9, title: 'E' },
    ] });
    expect(offlineRetryIndices(s, all)).toEqual([2, 9]);
  });

  it('ignores misses that are no longer cacheable (item removed)', () => {
    const s = state({ status: 'partial', done: 4, total: 5, misses: [{ index: 42, title: 'gone' }] });
    expect(offlineRetryIndices(s, all)).toEqual([]);
  });

  it('re-fetches everything when a verified-saved setlist is re-saved', () => {
    expect(offlineRetryIndices(state({ status: 'saved', done: 5, total: 5 }), all)).toEqual(all);
  });
});

describe('summarizeOfflineCache', () => {
  const expected = [
    { index: 0, title: 'Sunny', key: '/__pdf-cache/a' },
    { index: 1, title: 'Triste', key: '/__pdf-cache/b' },
    { index: 2, title: 'Água de Beber', key: '/__pdf-cache/c' },
  ];

  it('reports saved when every expected key is present', () => {
    const s = summarizeOfflineCache(expected, new Set(expected.map(e => e.key)));
    expect(s).toEqual({ status: 'saved', done: 3, total: 3, misses: [] });
  });

  it('reports the missing charts by index and title', () => {
    const s = summarizeOfflineCache(expected, new Set(['/__pdf-cache/a']));
    expect(s.status).toBe('partial');
    expect(s.done).toBe(1);
    expect(s.total).toBe(3);
    expect(s.misses).toEqual([
      { index: 1, title: 'Triste' },
      { index: 2, title: 'Água de Beber' },
    ]);
  });

  // A key/octave edit after saving changes the signature, so the old blob no
  // longer answers for this item — that must surface as a miss, not a pass.
  it('treats an unrelated cached key as absent', () => {
    const s = summarizeOfflineCache(expected, new Set(['/__pdf-cache/stale-signature']));
    expect(s.done).toBe(0);
    expect(s.misses).toHaveLength(3);
  });

  it('an empty cache is fully missing, never saved', () => {
    const s = summarizeOfflineCache(expected, new Set());
    expect(s.status).toBe('partial');
    expect(s.done).toBe(0);
  });

  it('a third argument of no heads changes nothing for entries with a key', () => {
    expect(summarizeOfflineCache(expected, new Set(['/__pdf-cache/a']), [])).toEqual(summarizeOfflineCache(expected, new Set(['/__pdf-cache/a'])));
  });

  describe('with uploaded PDFs (an entry with pdf, key empty)', () => {
    const score = (index: number, key: string) => ({ index, title: `Score ${index}`, key });
    const pdfEntry = (index: number, title: string, pdf: PdfRowRef) => ({ index, title, key: '', pdf });
    const heads: PdfHead[] = [{ fileId: 'coll', version: 'v2', bytes: 10, lastUsedAt: 1, pinnedAt: 3 }];

    it('two scores in the cache and two songs of one saved collection are saved, 4 of 4', () => {
      const entries = [score(0, '/__pdf-cache/a'), score(1, '/__pdf-cache/b'), pdfEntry(2, 'One', { fileId: 'coll', version: 'v2' }), pdfEntry(3, 'Two', { fileId: 'coll', version: 'v2' })];
      const s = summarizeOfflineCache(entries, new Set(['/__pdf-cache/a', '/__pdf-cache/b']), heads);
      expect(s).toEqual({ status: 'saved', done: 4, total: 4, misses: [] });
      expect(offlineCacheLabel(s)).toBe('Saved offline (4)');
    });
    it('a saved copy of an older version than the row\'s is a miss named by its title', () => {
      const entries = [score(0, '/__pdf-cache/a'), pdfEntry(1, 'One', { fileId: 'coll', version: 'v3' })];
      const s = summarizeOfflineCache(entries, new Set(['/__pdf-cache/a']), heads);
      expect(s).toEqual({ status: 'partial', done: 1, total: 2, misses: [{ index: 1, title: 'One' }] });
    });
    it('an unsaved copy (kept on open, no pinnedAt) is a miss', () => {
      const unsaved: PdfHead[] = [{ fileId: 'coll', version: 'v2', bytes: 10, lastUsedAt: 1 }];
      const s = summarizeOfflineCache([pdfEntry(0, 'One', { fileId: 'coll', version: 'v2' })], new Set(), unsaved);
      expect(s.misses).toEqual([{ index: 0, title: 'One' }]);
    });
    it('a row with no version and any saved copy is present', () => {
      const s = summarizeOfflineCache([pdfEntry(0, 'One', { fileId: 'coll' })], new Set(), heads);
      expect(s.status).toBe('saved');
    });
    it('a PDF entry is judged by the heads, never by the cache keys (its key is empty)', () => {
      const s = summarizeOfflineCache([pdfEntry(0, 'One', { fileId: 'coll' })], new Set(['']), []);
      expect(s.status).toBe('partial');
    });
  });
});

// ============================================================================
// the neighbour prefetch and rows that do not resolve (#876)
// ============================================================================

describe('window prefetch of unresolved rows (#876)', () => {
  const bsItem = { ...item('Monday Comes too Early'), songID: 'id-monday' } as SetlistItem;
  const monday = { ...barstock('Monday Comes too Early'), song_id: 'id-monday' } as SongSummary;

  it('the neighbour prefetch skips a row routeRow cannot resolve to a generate entry', () => {
    // During the race the merged catalog does not carry the BarStock row yet.
    const route = routeRow(bsItem, [song('All of Me')]);
    // Pins today's path: no entry, so the title fallback sends it to generate.
    expect(route).toEqual({ route: 'generate' });
    expect(isWindowPrefetchable(route, { pin: false })).toBe(false);
  });

  it('a row pending on an unresolved catalog prefetches once the catalog carries its entry', () => {
    expect(isWindowPrefetchable(routeRow(bsItem, []), { pin: false })).toBe(false);
    // The catalog arrives: the row resolves to BarStock, which needs no fetch and is handled before generate.
    expect(routeRow(bsItem, [monday]).route).toBe('barstock');
    const hosted = { ...song('All of Me'), song_id: 'id-aom' } as SongSummary;
    const lyItem = { ...item('All of Me'), songID: 'id-aom' } as SetlistItem;
    expect(isWindowPrefetchable(routeRow(lyItem, []), { pin: false })).toBe(false);
    expect(isWindowPrefetchable(routeRow(lyItem, [hosted]), { pin: false })).toBe(true);
  });

  it('an explicit Save offline still reaches the title path for a row the catalog does not know', () => {
    expect(isWindowPrefetchable(routeRow(item('Unknown'), []), { pin: true })).toBe(true);
  });
});
