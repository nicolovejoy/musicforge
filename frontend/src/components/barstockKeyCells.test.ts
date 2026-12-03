import { describe, it, expect } from 'vitest';
import { barstockKeyCells } from './barstockKeyCells';

describe('barstockKeyCells', () => {
  it('major chart: seven white and five black keys, in chart form', () => {
    const { whiteKeys, blackKeys, publishedKey } = barstockKeyCells('C', 'C');
    expect(whiteKeys.map(k => k.value)).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B']);
    expect(blackKeys.map(k => k?.value ?? null)).toEqual(['Db', 'Eb', null, 'F#', 'Ab', 'Bb', null]);
    expect(publishedKey).toBe('C');
  });

  it('minor chart: every key carries the mode', () => {
    const { whiteKeys, blackKeys } = barstockKeyCells('Am', 'Am');
    expect(whiteKeys.map(k => k.value)).toEqual(['Cm', 'Dm', 'Em', 'Fm', 'Gm', 'Am', 'Bm']);
    expect(blackKeys[0]?.value).toBe('Dbm');
  });

  it('marks the selected and the published key, form-insensitively', () => {
    const { whiteKeys } = barstockKeyCells('am', 'Dm');
    expect(whiteKeys.find(k => k.value === 'Am')?.isSelected).toBe(true);
    expect(whiteKeys.find(k => k.value === 'Dm')?.isStandard).toBe(true);
    expect(whiteKeys.filter(k => k.isSelected).length).toBe(1);
  });
});
