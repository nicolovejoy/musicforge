import { describe, it, expect } from 'vitest';
import { readHeaderField } from './barstockHeaderLogic';

const CHART = 'Title: Smoke 721\nKey: C\nTempo: 96\nTime: 3/4\n\n[A]\n| C | Am | F | G |\n^ la la\n';

describe('readHeaderField (#721)', () => {
  it('reads the trimmed value of a header line, any case and spacing', () => {
    expect(readHeaderField(CHART, 'tempo')).toBe('96');
    expect(readHeaderField(CHART, 'time')).toBe('3/4');
    expect(readHeaderField('  TEMPO :  120  \n', 'tempo')).toBe('120');
  });
  it('returns null when the field is absent', () => {
    expect(readHeaderField('Title: X\nKey: C\n', 'tempo')).toBeNull();
    expect(readHeaderField('', 'time')).toBeNull();
  });
  it('last line wins when the field is written twice, as parseHeaderFields reads it', () => {
    expect(readHeaderField('Tempo: 90\nTempo: 100\n', 'tempo')).toBe('100');
  });
  it('a bar line that happens to contain the word is not a header', () => {
    expect(readHeaderField('| C | Tempo: no |\n', 'tempo')).toBeNull();
  });
});
