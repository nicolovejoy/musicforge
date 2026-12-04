import { describe, it, expect } from 'vitest';
import { gridRows, runningWords } from './chordsViewWords';
import type { PrintCell } from './printChartModel';

const cell = (text: string, over: Partial<PrintCell> = {}): PrintCell => ({ chord: null, text, ...over });

describe('runningWords', () => {
  it('joins the fragments of every bar with one space', () => {
    expect(runningWords([[cell('I got'), cell('rhythm,')], [cell('I got')], [cell('music,')]])).toBe('I got rhythm, I got music,');
  });

  it('skips slots with no words', () => {
    expect(runningWords([[cell(''), cell('Old')], [cell(''), cell('  ')], [cell('man')]])).toBe('Old man');
  });

  it('a cell that continues a word joins with no space', () => {
    expect(runningWords([[cell('at'), cell('tention', { noLeadingSpace: true })], [cell(',', { noLeadingSpace: true }), cell('there')]])).toBe('attention, there');
  });

  it('a word part held over an empty slot rejoins its word', () => {
    expect(runningWords([[cell('cra-'), cell('')], [cell('zy'), cell('for you')]])).toBe('crazy for you');
  });

  it('a part left open at the end of the line keeps its hyphen', () => {
    expect(runningWords([[cell('so'), cell('cra-')]])).toBe('so cra-');
  });

  it('a dash standing alone is not a word part', () => {
    expect(runningWords([[cell('-'), cell('yes')], [cell('no -'), cell('maybe')]])).toBe('- yes no - maybe');
  });

  it('no words is the empty string', () => {
    expect(runningWords([[cell('')], []])).toBe('');
    expect(runningWords([])).toBe('');
  });
});

describe('gridRows', () => {
  it('cuts the bars into runs of the count', () => {
    expect(gridRows([1, 2, 3, 4, 5, 6], 4)).toEqual([[1, 2, 3, 4], [5, 6]]);
    expect(gridRows([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
  });

  it('with no usable count the bars are one run', () => {
    expect(gridRows([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(gridRows([1, 2, 3], 0)).toEqual([[1, 2, 3]]);
    expect(gridRows([1, 2, 3], NaN)).toEqual([[1, 2, 3]]);
  });

  it('no bars is no runs', () => {
    expect(gridRows([], 4)).toEqual([]);
    expect(gridRows([])).toEqual([]);
  });
});
