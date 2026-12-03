import { describe, it, expect } from 'vitest';
import { CHORD_SET_SHORT_LABELS, shortChipLabel } from './renditionChipLogic';
import { FALLBACK } from '@/services/chartOptionsRegistry';

describe('shortChipLabel (#585)', () => {
  // Every alternateChords entry in the registry (FALLBACK mirrors Eric's
  // lilypond-data/Wrappers/choices.json; the list below is the full set as of
  // 2026-09-24). The first three use CHORD_SET_SHORT_LABELS; the rest drop a
  // trailing " Chords" and then take the 24-character cap.
  const CHORD_SETS: Array<[string, string]> = [
    ['New (Sher Music) Real Book Chords', 'Sher'],
    ['New (Sher Music) Real Book Alternate Chords', 'Sher Alt'],
    ['Old (illegal) Real Book Chords', 'Old Real Book'],
    ['Simple Chords', 'Simple'],
    ['Django Fakebook Chords', 'Django Fakebook'],
    ['Hal Leonard Real Book Chords', 'Hal Leonard Real Book'],
    ['iReal Pro Chords', 'iReal Pro'],
    ['Robin Nolan Chords', 'Robin Nolan'],
    ['Firehouse Jazz Band Fake Book Chords', 'Firehouse Jazz Band Fak…'],
    ['Djypsy Djazz Djam Book Chords', 'Djypsy Djazz Djam Book'],
    ['557 Jazz Standards Chords', '557 Jazz Standards'],
    ['Bill Evans Chords', 'Bill Evans'],
    ['Gil Evans Chords', 'Gil Evans'],
    ['Nico Lovejoy Chords', 'Nico Lovejoy'],
    ['Real Dixieland Book Chords', 'Real Dixieland Book'],
    ['Vanilla Book Chords', 'Vanilla Book'],
    ['Colorado Cookbook Chords', 'Colorado Cookbook'],
    ['New Orleans Jam Book Chords', 'New Orleans Jam Book'],
    ['Modern Jazz Quartet Chords', 'Modern Jazz Quartet'],
    ['Cowboy Chords', 'Cowboy'],
    ['Jazz Chords', 'Jazz'],
    ['Original Sheet Music Chords', 'Original Sheet Music'],
  ];

  it.each(CHORD_SETS)('chord set %s -> %s', (full, short) => {
    expect(shortChipLabel('choice', full, 'alternateChords')).toBe(short);
  });

  it('the table covers every alternateChords entry in the registry', () => {
    const registryNames = FALLBACK.choices
      .filter((c) => c.option === 'alternateChords')
      .map((c) => c.description);
    expect(new Set(CHORD_SETS.map(([full]) => full))).toEqual(new Set(registryNames));
  });

  it('every short-label map key is a live registry chord set', () => {
    const registryNames = new Set(
      FALLBACK.choices.filter((c) => c.option === 'alternateChords').map((c) => c.description),
    );
    for (const key of Object.keys(CHORD_SET_SHORT_LABELS)) expect(registryNames.has(key)).toBe(true);
  });

  it('no two registry chord sets share a short label', () => {
    const shorts = CHORD_SETS.map(([, short]) => short);
    expect(new Set(shorts).size).toBe(shorts.length);
  });

  it('a hardcoded fallback label with lowercase " chords" drops it too', () => {
    expect(shortChipLabel('choice', 'Hal Leonard chords', 'alternateChords')).toBe('Hal Leonard');
  });

  it('singer preset: prefix and the word "Key" are dropped, the key is kept', () => {
    expect(
      shortChipLabel('choice', 'singer preset: Astrud Gilberto Key (Am)', 'singerPreset'),
    ).toBe('Astrud Gilberto (Am)');
  });

  it('singer preset: a long singer name keeps its key under the cap', () => {
    expect(
      shortChipLabel('choice', 'singer preset: Rosemary Clooney Key (Bb)', 'singerPreset'),
    ).toBe('Rosemary Clooney (Bb)');
  });

  it('an unregistered choice drops its "<role>: " prefix', () => {
    expect(shortChipLabel('choice', 'some new option: foo', 'someNewOption')).toBe('foo');
  });

  it('a parenthetical in a non-chord choice is not reinterpreted', () => {
    expect(shortChipLabel('choice', 'Portuguese (Brazil)', 'someOption')).toBe('Portuguese (Brazil)');
  });

  it('language chips keep their current short form', () => {
    expect(shortChipLabel('language', 'Portuguese (Brazil)')).toBe('Portuguese (Brazil)');
  });

  it('tempo chips keep their current short form', () => {
    expect(shortChipLabel('tempo', '132 bpm')).toBe('132 bpm');
  });

  it('time signature chips keep their current short form', () => {
    expect(shortChipLabel('timeSignature', '3/4')).toBe('3/4');
  });

  it('toggle chips keep their current short form', () => {
    expect(shortChipLabel('toggle', 'Hide lyrics')).toBe('Hide lyrics');
  });

  it('caps a pass-through kind at 24 characters with an ellipsis', () => {
    expect(shortChipLabel('toggle', 'No intro and no outro markers shown')).toBe(
      'No intro and no outro m…',
    );
  });
});
