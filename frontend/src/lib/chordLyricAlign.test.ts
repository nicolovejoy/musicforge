import { describe, it, expect } from 'vitest';
import { alignLyricToSlots, flowLyricText } from './chordLyricAlign';
import type { Measure } from '@/types/songwriter';

function measures(slotCounts: number[]): Measure[] {
  return slotCounts.map(n => ({
    slots: Array.from({ length: n }, (_, i) => ({ chord: `S${i}` })),
  }));
}

describe('alignLyricToSlots', () => {
  it('splits evenly by word when no carets are present', () => {
    const result = alignLyricToSlots(measures([1, 1]), 'Monday comes early today');
    expect(result.leading).toBe('');
    expect(result.slots).toHaveLength(2);
    expect(result.slots.map(s => s.fragment).join('|')).not.toBe('');
    expect(result.slots.every(s => s.noLeadingSpace === false)).toBe(true);
  });

  it('pins fragments to carets and captures leading text before the first caret', () => {
    const result = alignLyricToSlots(measures([1, 1]), 'All these ^competing stories ^attention');
    expect(result.leading).toBe('All these ');
    expect(result.slots).toEqual([
      { fragment: 'competing stories', dots: 0, noLeadingSpace: false },
      { fragment: 'attention', dots: 0, noLeadingSpace: false },
    ]);
  });

  it('parses beat-offset dots after a caret ("^. words")', () => {
    const result = alignLyricToSlots(measures([1]), '^. offbeat');
    expect(result.slots).toEqual([{ fragment: 'offbeat', dots: 1, noLeadingSpace: false }]);
  });

  it('merges excess caret fragments into the last slot instead of dropping them (#129)', () => {
    const result = alignLyricToSlots(measures([1, 1]), '^one ^two ^three ^four');
    expect(result.slots).toHaveLength(2);
    expect(result.slots[0].fragment).toBe('one');
    expect(result.slots[1].fragment).toBe('two three four');
  });

  it('pads with empty fragments when there are fewer fragments than slots', () => {
    const result = alignLyricToSlots(measures([1, 1, 1]), '^only');
    expect(result.slots).toEqual([
      { fragment: 'only', dots: 0, noLeadingSpace: false },
      { fragment: '', dots: 0, noLeadingSpace: false },
      { fragment: '', dots: 0, noLeadingSpace: false },
    ]);
  });

  it('produces one empty-fragment slot per chord when the lyric is empty (chord-only line)', () => {
    const result = alignLyricToSlots(measures([1, 1]), '');
    expect(result.slots).toEqual([
      { fragment: '', dots: 0, noLeadingSpace: false },
      { fragment: '', dots: 0, noLeadingSpace: false },
    ]);
  });

  // #258 regression: a caret landing mid-word ("at^tention") or right before
  // punctuation ("alone^, ^there") must not get a rendered space inserted
  // between the split fragments — the print renderers previously always
  // added a space between cells, producing "at tention" / "alone , there".
  describe('mid-word / mid-punctuation joins (#258)', () => {
    it('flags a caret split mid-word with noLeadingSpace, joining the two fragments', () => {
      const result = alignLyricToSlots(measures([1, 1]), '^my at^tention.');
      expect(result.slots).toEqual([
        { fragment: 'my at', dots: 0, noLeadingSpace: false },
        { fragment: 'tention.', dots: 0, noLeadingSpace: true },
      ]);
    });

    it('flags a caret split right before punctuation, but not the word after the punctuation', () => {
      const result = alignLyricToSlots(measures([1, 1]), 'alone^, ^there');
      expect(result.leading).toBe('alone');
      expect(result.slots).toEqual([
        { fragment: ',', dots: 0, noLeadingSpace: true },
        { fragment: 'there', dots: 0, noLeadingSpace: false },
      ]);
    });

    it('does not join when either side of the caret has whitespace (the common case)', () => {
      const result = alignLyricToSlots(measures([1, 1]), '^Fly me ^to the moon');
      expect(result.slots.every(s => s.noLeadingSpace === false)).toBe(true);
    });

    it('preserves a mid-word join inside an excess-merged fragment (#129 x #258)', () => {
      // 3 carets against 1 slot: "my at" + "tention" (mid-word, joined) +
      // " more" (normal, spaced) all merge into the single slot's text.
      const result = alignLyricToSlots(measures([1]), '^my at^tention^ more');
      expect(result.slots).toEqual([
        { fragment: 'my attention more', dots: 0, noLeadingSpace: false },
      ]);
    });
  });

  describe('flowLyricText (#267 lyrics-only flow row)', () => {
    it('joins leading and fragments with single spaces', () => {
      const { leading, slots } = alignLyricToSlots(measures([1, 1]), "we're ^always replaying mistakes ^from the past");
      expect(flowLyricText(leading, slots)).toBe("we're always replaying mistakes from the past");
    });

    it('re-joins mid-word caret splits without a space', () => {
      const { leading, slots } = alignLyricToSlots(measures([1, 1]), 'pay ^my at^tention.');
      expect(flowLyricText(leading, slots)).toBe('pay my attention.');
    });

    it('re-joins punctuation splits without a space', () => {
      const { leading, slots } = alignLyricToSlots(measures([1, 1]), 'alone^, ^there');
      expect(flowLyricText(leading, slots)).toBe('alone, there');
    });

    it('skips empty slots and works with no leading text', () => {
      const { leading, slots } = alignLyricToSlots(measures([1, 1, 1, 1]), '^brains');
      expect(flowLyricText(leading, slots)).toBe('brains');
    });

    it('handles evenly-split (caret-less) lyrics', () => {
      const { leading, slots } = alignLyricToSlots(measures([1, 1]), 'four words split here');
      expect(flowLyricText(leading, slots)).toBe('four words split here');
    });

    it('returns empty string for an empty lyric', () => {
      const { leading, slots } = alignLyricToSlots(measures([1]), '');
      expect(flowLyricText(leading, slots)).toBe('');
    });
  });
});
