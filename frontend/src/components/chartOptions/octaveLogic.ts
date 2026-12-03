export const OCTAVE_MIN = -2;
export const OCTAVE_MAX = 2;
export const clampOctave = (o: number) => Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, o));
