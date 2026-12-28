import { describe, it, expect } from 'vitest';
import { readViewParam, withViewParam, chordsAddressShown, chordsAddressStep } from './chordsViewAddressLogic';

describe('readViewParam', () => {
  it('reads the literal chords only', () => {
    expect(readViewParam('?view=chords')).toBe('chords');
    expect(readViewParam('?key=f&view=chords&v=x')).toBe('chords');
    expect(readViewParam('')).toBeNull();
    expect(readViewParam('?view=pdf')).toBeNull();
    expect(readViewParam('?view=CHORDS')).toBeNull();
    expect(readViewParam('?view=')).toBeNull();
    expect(readViewParam('?view')).toBeNull();
  });
  it('reads chords when any view entry says chords', () => {
    expect(readViewParam('?view=pdf&view=chords')).toBe('chords');
  });
});

describe('withViewParam', () => {
  it('adds view last and keeps the rest as written', () => {
    expect(withViewParam('', 'chords')).toBe('?view=chords');
    expect(withViewParam('?key=f&ts=6%2F8&lyrics=Fran%C3%A7ais&v=drv%3Aabc', 'chords'))
      .toBe('?key=f&ts=6%2F8&lyrics=Fran%C3%A7ais&v=drv%3Aabc&view=chords');
  });
  it('removes view and leaves no stray separator', () => {
    expect(withViewParam('?view=chords', null)).toBe('');
    expect(withViewParam('?key=f&view=chords&v=x', null)).toBe('?key=f&v=x');
    expect(withViewParam('?key=f', null)).toBe('?key=f');
    expect(withViewParam('?view&key=g', null)).toBe('?key=g');
    expect(withViewParam('?view=pdf&view=chords', null)).toBe('');
  });
  it('never writes view twice', () => {
    expect(withViewParam('?view=chords&key=f', 'chords')).toBe('?key=f&view=chords');
    expect(withViewParam('?view=pdf', 'chords')).toBe('?view=chords');
  });
});

describe('chordsAddressShown', () => {
  it('names the PDF, the chords view, or nothing', () => {
    expect(chordsAddressShown({ kind: 'pdf' })).toBe('pdf');
    expect(chordsAddressShown({ kind: 'barstock', derived: true, sheetReturn: {} })).toBe('chords');
    expect(chordsAddressShown({ kind: 'barstock', derived: true })).toBeNull();
    expect(chordsAddressShown({ kind: 'barstock' })).toBeNull();
    expect(chordsAddressShown(null)).toBeNull();
  });
});

describe('chordsAddressStep', () => {
  const base = {
    pathname: '/song/cant-help-lovin-dat-man', search: '', chartSlug: 'cant-help-lovin-dat-man',
    shown: 'pdf' as const, following: false, available: true, busy: false, tried: false,
  };
  it('opens the chords view when the address asks and it is offered', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords' })).toEqual({ kind: 'open' });
  });
  it('removes view when the chart has no chords view, and opens nothing', () => {
    expect(chordsAddressStep({ ...base, search: '?key=f&view=chords', available: false })).toEqual({ kind: 'write', search: '?key=f' });
  });
  it('waits while the open is in flight, then removes view if the PDF is still up', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true, busy: true })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true })).toEqual({ kind: 'write', search: '' });
  });
  it('removes view once the chords view was shown and the PDF is back', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true })).toEqual({ kind: 'write', search: '' });
  });
  it('adds view when the chords view is up', () => {
    expect(chordsAddressStep({ ...base, shown: 'chords' })).toEqual({ kind: 'write', search: '?view=chords' });
    expect(chordsAddressStep({ ...base, shown: 'chords', search: '?view=chords' })).toEqual({ kind: 'none' });
  });
  it('puts view back after a key change rewrote the query', () => {
    expect(chordsAddressStep({ ...base, shown: 'chords', search: '?key=f' })).toEqual({ kind: 'write', search: '?key=f&view=chords' });
  });
  it('leaves a PDF address with no view alone', () => {
    expect(chordsAddressStep({ ...base, search: '?key=f' })).toEqual({ kind: 'none' });
  });
  it('does nothing for a follower', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', following: true })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, shown: 'chords', following: true })).toEqual({ kind: 'none' });
  });
  it('does nothing off a song address (a setlist)', () => {
    expect(chordsAddressStep({ ...base, pathname: '/setlist/abc', shown: 'chords' })).toEqual({ kind: 'none' });
  });
  it('does nothing while the address names another chart', () => {
    expect(chordsAddressStep({ ...base, pathname: '/song/other-song', search: '?view=chords' })).toEqual({ kind: 'none' });
  });
  it('reads a hand-typed address for the same chart as the canonical one, and keeps its pathname', () => {
    for (const pathname of [
      '/song/Cant-Help-Lovin-Dat-Man',
      '/song/cant-help-lovin-dat-man/',
      '/song/cant%2Dhelp%2Dlovin%2Ddat%2Dman',
    ]) {
      expect(chordsAddressStep({ ...base, pathname, search: '?view=chords' })).toEqual({ kind: 'open' });
      expect(chordsAddressStep({ ...base, pathname, search: '?key=f&view=chords', available: false })).toEqual({ kind: 'write', search: '?key=f' });
      expect(chordsAddressStep({ ...base, pathname, shown: 'chords', search: '?key=f' })).toEqual({ kind: 'write', search: '?key=f&view=chords' });
    }
  });
  it('does nothing for a malformed escape, and does not throw', () => {
    expect(chordsAddressStep({ ...base, pathname: '/song/%E0%A4%A', search: '?view=chords' })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, pathname: '/song/%E0%A4%A', shown: 'chords' })).toEqual({ kind: 'none' });
  });
  it('does nothing for another chart or a setlist, however written', () => {
    expect(chordsAddressStep({ ...base, pathname: '/song/other', search: '?view=chords' })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, pathname: '/setlist/abc', search: '?view=chords' })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, pathname: '/song/cant-help-lovin-dat-man/extra', search: '?view=chords' })).toEqual({ kind: 'none' });
  });
  it('does nothing with no chart shown', () => {
    expect(chordsAddressStep({ ...base, shown: null, search: '?view=chords' })).toEqual({ kind: 'none' });
  });
});
