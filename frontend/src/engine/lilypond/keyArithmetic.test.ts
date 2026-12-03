import { describe, expect, it } from 'vitest';
import {
  INSTRUMENTS,
  KEYS_CHROMATIC,
  TRANSPOSITION_INTERVALS,
  calculateOptimalOctave,
  concertToWritten,
  getKeyOffset,
} from './keyArithmetic';

describe('keyArithmetic', () => {
  it('constants match app.py', () => {
    expect(KEYS_CHROMATIC).toEqual(['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b']);
    expect(TRANSPOSITION_INTERVALS).toEqual({ C: 0, Bb: 2, Eb: 9 });
    expect(Object.keys(INSTRUMENTS)).toHaveLength(11);
    expect(INSTRUMENTS.Trumpet).toEqual({ transposition: 'Bb', clef: 'treble', range: [54, 84] });
    expect(INSTRUMENTS.Piano.range).toBeNull();
  });

  it('getKeyOffset: signed shortest interval', () => {
    expect(getKeyOffset('c', 'ef')).toBe(3);
    expect(getKeyOffset('c', 'g')).toBe(-5);
    expect(getKeyOffset('Eb', 'C')).toBe(-3);
    expect(getKeyOffset('df', 'cs')).toBe(0);
    expect(getKeyOffset('efm', 'f')).toBe(2);
    expect(getKeyOffset('x', 'c')).toBe(0);
  });

  it('concertToWritten: Bb/Eb intervals and the flat-spelling rule (#33)', () => {
    expect(concertToWritten('ef', 'Bb')).toBe('f');
    expect(concertToWritten('c', 'Eb')).toBe('a');
    expect(concertToWritten('df', 'C')).toBe('df');
    expect(concertToWritten('cs', 'C')).toBe('cs');
    expect(concertToWritten('e', 'Bb')).toBe('fs');
    expect(concertToWritten('Db', 'Eb')).toBe('bf');
    expect(concertToWritten('zz', 'Bb')).toBe('zz');
  });

  it('calculateOptimalOctave: 0 for a rangeless instrument or song', () => {
    expect(calculateOptimalOctave({ low: 60, high: 72 }, 'c', 'c', 'Piano')).toBe(0);
    expect(calculateOptimalOctave(null, 'c', 'c', 'Trumpet')).toBe(0);
    expect(calculateOptimalOctave({ low: 60, high: 72 }, 'c', 'c', 'Kazoo')).toBe(0);
  });

  it('calculateOptimalOctave: stays at 0 unless a shift fits strictly better; prefers up on a tie', () => {
    expect(calculateOptimalOctave({ low: 60, high: 66 }, 'c', 'c', 'Trumpet')).toBe(0);
    expect(calculateOptimalOctave({ low: 48, high: 72 }, 'c', 'c', 'Trumpet')).toBe(1);
  });
});
