import { describe, it, expect } from 'vitest';
import { parseCoreForm } from './coreForm';
import manilove from './__fixtures__/coreForms/manilove.json';
import canthelp from './__fixtures__/coreForms/canthelp.json';
import howlong from './__fixtures__/coreForms/howlong.json';
import rhythm from './__fixtures__/coreForms/rhythm.json';
import stlouis from './__fixtures__/coreForms/stlouis.json';

const fixtures = { manilove, canthelp, howlong, rhythm, stlouis };

describe('parseCoreForm', () => {
  it.each(Object.entries(fixtures))('returns the object for %s', (_name, fixture) => {
    expect(parseCoreForm(fixture)).toBe(fixture);
  });

  it('reads the measure and order counts of Cant Help Lovin', () => {
    const form = parseCoreForm(canthelp);
    expect(form?.measures).toHaveLength(26);
    expect(form?.order).toHaveLength(32);
  });

  it.each([
    ['null', null],
    ['a string', 'form'],
    ['an empty object', {}],
    ['schema 2', { ...canthelp, schema: 2 }],
    ['measures that are not an array', { ...canthelp, measures: {} }],
    ['an order holding a string', { ...canthelp, order: [1, 2, '3'] }],
    ['sections that are not an array', { ...canthelp, sections: null }],
    ['a measure with no numeric n', { ...canthelp, measures: [{ n: '1', harmony: [], lyrics: {} }] }],
    ['a measure with no harmony array', { ...canthelp, measures: [{ n: 1, lyrics: {} }] }],
    ['a measure with no lyrics object', { ...canthelp, measures: [{ n: 1, harmony: [] }] }],
    ['a title that is not a string', { ...canthelp, title: 4 }],
    ['a key that is not a string', { ...canthelp, key: null }],
  ])('returns null for %s', (_name, value) => {
    expect(parseCoreForm(value)).toBeNull();
  });
});
