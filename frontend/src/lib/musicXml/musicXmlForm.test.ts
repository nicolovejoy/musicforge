import { describe, expect, it } from 'vitest';
import { readForm, type FormBar } from './musicXmlForm';

const bars = (count: number, marks: Record<number, Partial<FormBar>> = {}, pickup = false): FormBar[] =>
  Array.from({ length: count + (pickup ? 1 : 0) }, (_, i) => {
    const n = pickup ? i : i + 1;
    return { n, repeatForward: false, repeatBackward: null, endingStarts: [], endingStop: false, ...marks[n] };
  });

describe('readForm', () => {
  it('plays a tune with no repeat straight through', () => {
    const { repeats, order, notes } = readForm(bars(4));
    expect(repeats).toEqual([]);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(notes).toEqual([]);
  });

  it('runs a backward repeat with no forward repeat from the first bar', () => {
    const { repeats, order } = readForm(bars(4, { 4: { repeatBackward: 2 } }));
    expect(repeats).toEqual([{ type: 'repeat', from: 1, to: 4, times: 2, endings: [] }]);
    expect(order).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
  });

  it('does not replay a pickup', () => {
    const { order } = readForm(bars(2, { 2: { repeatBackward: 2 } }, true));
    expect(order).toEqual([0, 1, 2, 1, 2]);
  });

  it('reads two repeats in a row, the second from the bar after the first', () => {
    const { repeats, order } = readForm(bars(4, { 2: { repeatBackward: 2 }, 3: { repeatForward: true }, 4: { repeatBackward: 2 } }));
    expect(repeats.map((r) => [r.from, r.to])).toEqual([[1, 2], [3, 4]]);
    expect(order).toEqual([1, 2, 1, 2, 3, 4, 3, 4]);
  });

  it('plays a repeat as many times as its barline says', () => {
    const { order } = readForm(bars(2, { 2: { repeatBackward: 3 } }));
    expect(order).toEqual([1, 2, 1, 2, 1, 2]);
  });

  it('takes the first ending on pass one and the second on pass two', () => {
    const { repeats, order, notes } = readForm(
      bars(5, {
        3: { endingStarts: [[1]], endingStop: true, repeatBackward: 2 },
        4: { endingStarts: [[2]] },
        5: { endingStop: true },
      }),
    );
    expect(repeats).toEqual([
      { type: 'repeat', from: 1, to: 5, times: 2, endings: [{ number: '1', from: 3, to: 3 }, { number: '2', from: 4, to: 5 }] },
    ]);
    expect(order).toEqual([1, 2, 3, 1, 2, 4, 5]);
    expect(notes).toEqual([]);
  });

  it('plays an ending numbered "1, 2" on both passes and the third on the last', () => {
    const { order } = readForm(
      bars(4, {
        3: { endingStarts: [[1, 2]], endingStop: true, repeatBackward: 3 },
        4: { endingStarts: [[3]], endingStop: true },
      }),
    );
    expect(order).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 4]);
  });

  it('repairs two endings that start on one bar: the second starts after the first closes', () => {
    // As one Sibelius export wrote it: both endings start on bar 3, the first never
    // stops, the repeat is on bar 3, the second ending stops on bar 4.
    const { repeats, order, notes } = readForm(
      bars(4, {
        3: { endingStarts: [[1], [2]], repeatBackward: 2 },
        4: { endingStop: true },
      }),
    );
    expect(repeats[0].endings).toEqual([{ number: '1', from: 3, to: 3 }, { number: '2', from: 4, to: 4 }]);
    expect(order).toEqual([1, 2, 3, 1, 2, 4]);
    expect(notes).toEqual([{ kind: 'endingsUnclear', bar: 3 }]);
  });

  it('closes an ending that never stops on the bar before the next one starts', () => {
    const { repeats, notes } = readForm(
      bars(5, {
        3: { endingStarts: [[1]] },
        4: { repeatBackward: 2, endingStop: true },
        5: { endingStarts: [[2]] },
      }),
    );
    expect(repeats[0].endings).toEqual([{ number: '1', from: 3, to: 4 }, { number: '2', from: 5, to: 5 }]);
    expect(notes).toEqual([]);
  });

  it('notes a repeat inside a repeat', () => {
    const { notes } = readForm(bars(4, { 1: { repeatForward: true }, 2: { repeatForward: true }, 4: { repeatBackward: 2 } }));
    expect(notes).toEqual([{ kind: 'nestedRepeat', bar: 2 }]);
  });
});
