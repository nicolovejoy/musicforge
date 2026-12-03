import { describe, it, expect } from 'vitest';
import {
  resolveItemKey,
  resolveItemLyricsLanguage,
  resolveItemExtraParams,
  resolveItemTempoBpm,
  resolveItemTimeSignature,
  resolveItemModalHydration,
  resolveItemPdfConfig,
  resolveItemOctaveOffset,
  isBookBound,
  type SetlistItem,
} from './setlist';

function makeItem(overrides: Partial<SetlistItem> = {}): SetlistItem {
  return {
    id: '1',
    songTitle: 'Test Song',
    position: 0,
    octaveOffset: 0,
    notes: null,
    ...overrides,
  };
}

describe('resolveItemPdfConfig', () => {
  const canonical = { title: 'Test Song', concertKey: 'c', octaveOffset: 0, lyricsLanguage: 'french' };
  it.each([
    { name: 'canonical rendition', item: { rendition: canonical } },
    { name: 'legacy params', item: { params: { lyricsLanguage: 'french' } } },
    { name: 'legacy top-level field', item: { lyricsLanguage: 'french' } },
    { name: 'canonical language over both legacy fields', item: { rendition: canonical, params: { lyricsLanguage: 'english' }, lyricsLanguage: 'portuguese' } },
  ])('uses $name for both rendering and viewer hydration', ({ item }) => {
    const config = resolveItemPdfConfig(makeItem(item));
    expect(config.params).toEqual({ lyricsLanguage: 'french' });
    expect(config.initialChoiceValues).toEqual({ lyricsLanguage: 'french' });
  });

  it('preserves boolean and choice options beside the resolved language', () => {
    const config = resolveItemPdfConfig(makeItem({
      params: { lyricsLanguage: 'french', hideLyrics: true, showChords: false, alternateChords: 'oldreal', whatKey: 'ef' },
    }));
    expect(config.params).toEqual({ hideLyrics: true, showChords: false, alternateChords: 'oldreal', lyricsLanguage: 'french' });
    expect(config.initialEnabledToggles).toEqual(new Set(['hideLyrics']));
    expect(config.initialChoiceValues).toEqual({ alternateChords: 'oldreal', lyricsLanguage: 'french' });
  });

  it('omits an unset language so rendering keeps the authored chart default', () => {
    expect(resolveItemPdfConfig(makeItem())).toEqual({ params: undefined });
    const config = resolveItemPdfConfig(makeItem({ params: { alternateChords: 'oldreal' } }));
    expect(config.params).toEqual({ alternateChords: 'oldreal' });
    expect(config.initialChoiceValues).toEqual({ alternateChords: 'oldreal' });
  });
});

// ============================================================================
// resolveItemKey
// ============================================================================

describe('resolveItemKey', () => {
  it('returns params.whatKey when present', () => {
    const item = makeItem({ params: { whatKey: 'bf' } });
    expect(resolveItemKey(item)).toBe('bf');
  });

  it('falls back to concertKey when no params.whatKey', () => {
    const item = makeItem({ concertKey: 'g', params: {} });
    expect(resolveItemKey(item)).toBe('g');
  });

  it('falls back to concertKey when no params at all', () => {
    const item = makeItem({ concertKey: 'ef' });
    expect(resolveItemKey(item)).toBe('ef');
  });

  it('returns null when neither is set', () => {
    const item = makeItem();
    expect(resolveItemKey(item)).toBeNull();
  });

  it('returns null when concertKey is null', () => {
    const item = makeItem({ concertKey: null });
    expect(resolveItemKey(item)).toBeNull();
  });

  it('prefers params.whatKey over concertKey', () => {
    const item = makeItem({ concertKey: 'g', params: { whatKey: 'bf' } });
    expect(resolveItemKey(item)).toBe('bf');
  });

  it('ignores non-string whatKey', () => {
    const item = makeItem({ concertKey: 'a', params: { whatKey: true } });
    expect(resolveItemKey(item)).toBe('a');
  });
});

// ============================================================================
// resolveItemLyricsLanguage
// ============================================================================

describe('resolveItemLyricsLanguage', () => {
  it('returns params.lyricsLanguage when present', () => {
    const item = makeItem({ params: { lyricsLanguage: 'french' } });
    expect(resolveItemLyricsLanguage(item)).toBe('french');
  });

  it('falls back to flat lyricsLanguage field', () => {
    const item = makeItem({ lyricsLanguage: 'portuguese', params: {} });
    expect(resolveItemLyricsLanguage(item)).toBe('portuguese');
  });

  it('falls back to flat field when no params', () => {
    const item = makeItem({ lyricsLanguage: 'english' });
    expect(resolveItemLyricsLanguage(item)).toBe('english');
  });

  it('returns undefined when neither is set', () => {
    const item = makeItem();
    expect(resolveItemLyricsLanguage(item)).toBeUndefined();
  });

  it('prefers params over flat field', () => {
    const item = makeItem({ lyricsLanguage: 'english', params: { lyricsLanguage: 'french' } });
    expect(resolveItemLyricsLanguage(item)).toBe('french');
  });

  it('ignores non-string params.lyricsLanguage', () => {
    const item = makeItem({ lyricsLanguage: 'english', params: { lyricsLanguage: true } });
    expect(resolveItemLyricsLanguage(item)).toBe('english');
  });
});

// ============================================================================
// resolveItemExtraParams
// ============================================================================

describe('resolveItemExtraParams', () => {
  it('returns undefined when no params', () => {
    const item = makeItem();
    expect(resolveItemExtraParams(item)).toBeUndefined();
  });

  it('returns undefined when params only has reserved keys', () => {
    const item = makeItem({ params: { whatKey: 'c', lyricsLanguage: 'english', tempoBpm: '140', timeSignature: '4/4' } });
    expect(resolveItemExtraParams(item)).toBeUndefined();
  });

  it('returns extra params excluding whatKey and lyricsLanguage', () => {
    const item = makeItem({
      params: { whatKey: 'c', lyricsLanguage: 'english', treble8: true, instrument: 'trumpet' },
    });
    const result = resolveItemExtraParams(item);
    expect(result).toEqual({ treble8: true, instrument: 'trumpet' });
  });

  it('returns all params when no whatKey or lyricsLanguage', () => {
    const item = makeItem({ params: { treble8: true, boldChords: false } });
    const result = resolveItemExtraParams(item);
    expect(result).toEqual({ treble8: true, boldChords: false });
  });

  it('returns undefined for empty params', () => {
    const item = makeItem({ params: {} });
    expect(resolveItemExtraParams(item)).toBeUndefined();
  });

  it('reads from rendition.options when present (R-3c+ rendition-only item)', () => {
    const item = makeItem({
      rendition: { title: 'Test Song', concertKey: 'd', octaveOffset: 0, options: { alternateChords: true } },
    });
    expect(resolveItemExtraParams(item)).toEqual({ alternateChords: true });
  });

  it('prefers rendition.options over legacy params when both present', () => {
    const item = makeItem({
      rendition: { title: 'Test Song', concertKey: 'd', octaveOffset: 0, options: { alternateChords: true } },
      params: { boldChords: true },
    });
    expect(resolveItemExtraParams(item)).toEqual({ alternateChords: true });
  });

  it('still strips reserved keys when reading from rendition.options', () => {
    const item = makeItem({
      rendition: {
        title: 'Test Song', concertKey: 'd', octaveOffset: 0,
        options: { alternateChords: true, whatKey: 'bogus', tempoBpm: '120' },
      },
    });
    expect(resolveItemExtraParams(item)).toEqual({ alternateChords: true });
  });
});

// ============================================================================
// resolveItemTempoBpm
// ============================================================================

describe('resolveItemTempoBpm', () => {
  it('returns parsed number from string param', () => {
    const item = makeItem({ params: { tempoBpm: '140' } });
    expect(resolveItemTempoBpm(item)).toBe(140);
  });

  it('returns null when no params', () => {
    const item = makeItem();
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('returns null when tempoBpm not in params', () => {
    const item = makeItem({ params: { whatKey: 'c' } });
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('returns null for zero BPM', () => {
    const item = makeItem({ params: { tempoBpm: '0' } });
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('returns null for negative BPM', () => {
    const item = makeItem({ params: { tempoBpm: '-10' } });
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('returns null for non-numeric string', () => {
    const item = makeItem({ params: { tempoBpm: 'fast' } });
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('handles boolean value (returns null)', () => {
    const item = makeItem({ params: { tempoBpm: true } });
    expect(resolveItemTempoBpm(item)).toBeNull();
  });

  it('returns decimal BPM', () => {
    const item = makeItem({ params: { tempoBpm: '120.5' } });
    expect(resolveItemTempoBpm(item)).toBe(120.5);
  });
});

// ============================================================================
// resolveItemTimeSignature
// ============================================================================

describe('resolveItemTimeSignature', () => {
  it('returns string from params', () => {
    const item = makeItem({ params: { timeSignature: '3/4' } });
    expect(resolveItemTimeSignature(item)).toBe('3/4');
  });

  it('returns null when no params', () => {
    const item = makeItem();
    expect(resolveItemTimeSignature(item)).toBeNull();
  });

  it('returns null when timeSignature not in params', () => {
    const item = makeItem({ params: { whatKey: 'c' } });
    expect(resolveItemTimeSignature(item)).toBeNull();
  });

  it('returns null for boolean value', () => {
    const item = makeItem({ params: { timeSignature: true } });
    expect(resolveItemTimeSignature(item)).toBeNull();
  });

  it('returns common time signatures', () => {
    for (const ts of ['4/4', '3/4', '6/8', '5/4', '12/8']) {
      const item = makeItem({ params: { timeSignature: ts } });
      expect(resolveItemTimeSignature(item)).toBe(ts);
    }
  });
});

// ============================================================================
// resolveItemModalHydration
// ============================================================================

describe('resolveItemModalHydration', () => {
  it('returns empty object when no params', () => {
    const item = makeItem();
    expect(resolveItemModalHydration(item)).toEqual({});
  });

  it('splits non-reserved params into toggle set + choice dict', () => {
    const item = makeItem({
      params: {
        hideLyrics: true,
        noIntro: true,
        alternateChords: 'billevans',
        singerGender: 'female',
      },
    });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toEqual(new Set(['hideLyrics', 'noIntro']));
    expect(result.initialChoiceValues).toEqual({
      alternateChords: 'billevans',
      singerGender: 'female',
    });
  });

  it('excludes reserved params (whatKey, lyricsLanguage, etc.)', () => {
    const item = makeItem({
      params: {
        whatKey: 'c',
        lyricsLanguage: 'french',
        tempoBpm: '180',
        timeSignature: '3/4',
        hideLyrics: true,
      },
    });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toEqual(new Set(['hideLyrics']));
    expect(result.initialChoiceValues).toBeUndefined();
  });

  it('omits initialEnabledToggles when no toggle-true keys', () => {
    const item = makeItem({ params: { alternateChords: 'billevans' } });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toBeUndefined();
    expect(result.initialChoiceValues).toEqual({ alternateChords: 'billevans' });
  });

  it('hydrates from rendition.options for R-3c+ rendition-only items', () => {
    const item = makeItem({
      rendition: {
        title: 'Test Song', concertKey: 'd', octaveOffset: 0,
        options: { alternateChords: true, singerGender: 'female' },
      },
    });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toEqual(new Set(['alternateChords']));
    expect(result.initialChoiceValues).toEqual({ singerGender: 'female' });
  });

  it('omits initialChoiceValues when no string keys', () => {
    const item = makeItem({ params: { hideLyrics: true } });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toEqual(new Set(['hideLyrics']));
    expect(result.initialChoiceValues).toBeUndefined();
  });

  it('keeps keys with `false` values out of the toggles and choices, in initialExplicitOff (#987)', () => {
    const item = makeItem({ params: { hideLyrics: false } });
    const result = resolveItemModalHydration(item);
    expect(result.initialEnabledToggles).toBeUndefined();
    expect(result.initialChoiceValues).toBeUndefined();
    expect(result.initialExplicitOff).toEqual(new Set(['hideLyrics']));
  });

  it('hydrates initialExplicitOff from rendition.options, for any name that is exactly false (#987)', () => {
    const item = makeItem({
      rendition: {
        title: 'Test Song', concertKey: 'd', octaveOffset: 0,
        options: { hideLyrics: false, noIntro: true, noSectionBreaks: false, singerGender: 'female' },
      },
    });
    const result = resolveItemModalHydration(item);
    expect(result.initialExplicitOff).toEqual(new Set(['hideLyrics', 'noSectionBreaks']));
    expect(result.initialEnabledToggles).toEqual(new Set(['noIntro']));
    expect(result.initialChoiceValues).toEqual({ singerGender: 'female' });
  });

  it('omits initialExplicitOff when no key is false (#987)', () => {
    const item = makeItem({ params: { hideLyrics: true } });
    expect(resolveItemModalHydration(item).initialExplicitOff).toBeUndefined();
  });

  it('resolveItemPdfConfig carries initialExplicitOff through (#987)', () => {
    const item = makeItem({
      rendition: { title: 'Test Song', concertKey: 'd', octaveOffset: 0, options: { hideLyrics: false } },
    });
    expect(resolveItemPdfConfig(item).initialExplicitOff).toEqual(new Set(['hideLyrics']));
  });
});

// ============================================================================
// ChartRendition precedence (Phase 2 dual-write — readers prefer rendition)
// ============================================================================

describe('resolvers prefer rendition when present', () => {
  it('resolveItemKey returns rendition.concertKey over params.whatKey/legacy', () => {
    const item = makeItem({
      concertKey: 'c',
      params: { whatKey: 'bf' },
      rendition: { title: 'Test Song', concertKey: 'ef', octaveOffset: 0 },
    });
    expect(resolveItemKey(item)).toBe('ef');
  });

  it('resolveItemLyricsLanguage returns rendition.lyricsLanguage', () => {
    const item = makeItem({
      lyricsLanguage: 'english',
      params: { lyricsLanguage: 'french' },
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0, lyricsLanguage: 'portuguese' },
    });
    expect(resolveItemLyricsLanguage(item)).toBe('portuguese');
  });

  it('resolveItemTempoBpm returns rendition.tempoBpm', () => {
    const item = makeItem({
      params: { tempoBpm: '120' },
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0, tempoBpm: 88 },
    });
    expect(resolveItemTempoBpm(item)).toBe(88);
  });

  it('resolveItemTimeSignature returns rendition.timeSignature', () => {
    const item = makeItem({
      params: { timeSignature: '4/4' },
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0, timeSignature: '3/4' },
    });
    expect(resolveItemTimeSignature(item)).toBe('3/4');
  });

  it('resolveItemOctaveOffset returns rendition.octaveOffset over legacy field', () => {
    const item = makeItem({
      octaveOffset: 0,
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 1 },
    });
    expect(resolveItemOctaveOffset(item)).toBe(1);
  });

  it('falls back to legacy fields when rendition is absent', () => {
    const item = makeItem({
      octaveOffset: -1,
      params: { whatKey: 'g', tempoBpm: '140', timeSignature: '6/8', lyricsLanguage: 'french' },
    });
    expect(resolveItemKey(item)).toBe('g');
    expect(resolveItemTempoBpm(item)).toBe(140);
    expect(resolveItemTimeSignature(item)).toBe('6/8');
    expect(resolveItemLyricsLanguage(item)).toBe('french');
    expect(resolveItemOctaveOffset(item)).toBe(-1);
  });
});

// ============================================================================
// isBookBound
// ============================================================================

describe('isBookBound', () => {
  it('true when sourceBook is set', () => {
    expect(isBookBound({ sourceBook: 'Manine' })).toBe(true);
  });

  it('false when sourceBook is absent', () => {
    expect(isBookBound({})).toBe(false);
  });

  it('false when sourceBook is empty string', () => {
    expect(isBookBound({ sourceBook: '' })).toBe(false);
  });
});
