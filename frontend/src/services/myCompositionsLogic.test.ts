import { describe, expect, it } from 'vitest';
import { myCompositionsNewGroupId, unsharedMyCompositionsId } from './myCompositionsLogic';

describe('myCompositionsNewGroupId (#1099)', () => {
  it('creates in the active band when the account may share with a band', () => {
    expect(myCompositionsNewGroupId('g1', true)).toBe('g1');
  });

  it('creates in no band while the account may not', () => {
    expect(myCompositionsNewGroupId('g1', false)).toBeUndefined();
  });
});

describe('unsharedMyCompositionsId (#1099)', () => {
  it('is null when the account has none', () => {
    expect(unsharedMyCompositionsId([])).toBeNull();
  });

  it('skips one in a band, this band or another', () => {
    expect(unsharedMyCompositionsId([
      { id: 'in-g1', groupId: 'g1' },
      { id: 'in-g2', groupId: 'g2' },
    ])).toBeNull();
  });

  it('takes the first with no band, absent or null', () => {
    expect(unsharedMyCompositionsId([
      { id: 'in-g1', groupId: 'g1' },
      { id: 'mine', groupId: undefined },
      { id: 'later', groupId: null },
    ])).toBe('mine');
    expect(unsharedMyCompositionsId([{ id: 'nulled', groupId: null }])).toBe('nulled');
  });
});
