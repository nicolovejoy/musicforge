import { describe, it, expect } from 'vitest';
import { BARLINE_STYLES, barlinesShown, resolveBarlineStyle } from './songbookBarlines';

describe('resolveBarlineStyle', () => {
  it('a stored style wins', () => {
    expect(resolveBarlineStyle({ barlineStyle: 'chords', showBarlines: false })).toBe('chords');
    expect(resolveBarlineStyle({ barlineStyle: 'none', showBarlines: true })).toBe('none');
  });

  it("today's default carries across: off is none, on or unset is full", () => {
    expect(resolveBarlineStyle({ showBarlines: false })).toBe('none');
    expect(resolveBarlineStyle({ showBarlines: true })).toBe('full');
    expect(resolveBarlineStyle({})).toBe('full');
    expect(resolveBarlineStyle(undefined)).toBe('full');
  });

  it('an unknown or non-string style falls to the boolean rule', () => {
    expect(resolveBarlineStyle({ barlineStyle: 'dashed' as never, showBarlines: false })).toBe('none');
    expect(resolveBarlineStyle({ barlineStyle: 3 as never })).toBe('full');
    expect(resolveBarlineStyle({ barlineStyle: null as never, showBarlines: true })).toBe('full');
  });

  it('barlinesShown is false only for none', () => {
    expect(BARLINE_STYLES).toEqual(['none', 'chords', 'full']);
    expect(barlinesShown('none')).toBe(false);
    expect(barlinesShown('chords')).toBe(true);
    expect(barlinesShown('full')).toBe(true);
  });
});
