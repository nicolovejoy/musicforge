import { describe, expect, it } from 'vitest';
import {
  noteSpan,
  notesStartingIn,
  pitchToFrequency,
  scaleTempo,
  totalSeconds,
} from './melodyPlayerLogic';
import type { TimedNote } from './midiFileLogic';

const note = (start: number, duration: number, pitch = 60, track = 1): TimedNote => ({
  track,
  pitch,
  start,
  duration,
  velocity: 90,
});

describe('pitchToFrequency', () => {
  it('puts A4 (69) at 440 Hz', () => {
    expect(pitchToFrequency(69)).toBeCloseTo(440, 6);
  });

  it('doubles per octave', () => {
    expect(pitchToFrequency(81)).toBeCloseTo(880, 6);
    expect(pitchToFrequency(57)).toBeCloseTo(220, 6);
  });

  it('puts middle C near 261.63 Hz', () => {
    expect(pitchToFrequency(60)).toBeCloseTo(261.6256, 3);
  });
});

describe('scaleTempo', () => {
  const notes = [note(0, 1), note(2, 0.5, 62)];

  it('leaves the notes as they are at 100', () => {
    expect(scaleTempo(notes, 100)).toEqual(notes);
  });

  it('doubles starts and durations at 50', () => {
    const out = scaleTempo(notes, 50);
    expect(out.map((n) => [n.start, n.duration])).toEqual([
      [0, 2],
      [4, 1],
    ]);
  });

  it('halves starts and durations at 200', () => {
    const out = scaleTempo(notes, 200);
    expect(out.map((n) => [n.start, n.duration])).toEqual([
      [0, 0.5],
      [1, 0.25],
    ]);
  });

  it('keeps pitch, track and velocity', () => {
    const [first] = scaleTempo([note(1, 1, 64, 2)], 50);
    expect(first).toMatchObject({ pitch: 64, track: 2, velocity: 90 });
  });

  it('clamps below 25 to 25 and above 200 to 200', () => {
    expect(scaleTempo(notes, 5)[1].start).toBe(8);
    expect(scaleTempo(notes, 1000)[1].start).toBe(1);
  });

  it('does not change the input', () => {
    scaleTempo(notes, 50);
    expect(notes[1].start).toBe(2);
  });

  it('returns an empty list for no notes', () => {
    expect(scaleTempo([], 50)).toEqual([]);
  });
});

describe('notesStartingIn', () => {
  const notes = [note(0, 1), note(1, 1), note(2, 1), note(3, 1)];

  it('includes a note exactly at from', () => {
    expect(notesStartingIn(notes, 1, 2).map((n) => n.start)).toEqual([1]);
  });

  it('excludes a note exactly at to', () => {
    expect(notesStartingIn(notes, 0, 2).map((n) => n.start)).toEqual([0, 1]);
  });

  it('returns every note whose start falls in the window', () => {
    expect(notesStartingIn(notes, 0.5, 3.5).map((n) => n.start)).toEqual([1, 2, 3]);
  });

  it('returns nothing for an empty list or an empty window', () => {
    expect(notesStartingIn([], 0, 10)).toEqual([]);
    expect(notesStartingIn(notes, 2, 2)).toEqual([]);
  });
});

describe('noteSpan', () => {
  it('keeps a note that is still ahead of the clock exactly as it is', () => {
    expect(noteSpan(5, 6, 4.9)).toEqual({ start: 5, end: 6 });
  });

  it('keeps a note starting right now', () => {
    expect(noteSpan(5, 6, 5)).toEqual({ start: 5, end: 6 });
  });

  it('starts a note a late timer found already sounding at now, with its end unchanged', () => {
    expect(noteSpan(5, 6, 5.3)).toEqual({ start: 5.3, end: 6 });
  });

  it('skips a note that ended before now', () => {
    expect(noteSpan(5, 6, 6.5)).toBeNull();
  });

  it('skips a note that ends exactly now', () => {
    expect(noteSpan(5, 6, 6)).toBeNull();
  });
});

describe('totalSeconds', () => {
  it('is 0 for no notes', () => {
    expect(totalSeconds([])).toBe(0);
  });

  it('is the end of the last note', () => {
    expect(totalSeconds([note(0, 1), note(2, 1.5)])).toBe(3.5);
  });

  it('uses the latest end, not the last start, when a long note comes first', () => {
    expect(totalSeconds([note(0, 10), note(2, 1)])).toBe(10);
  });
});
