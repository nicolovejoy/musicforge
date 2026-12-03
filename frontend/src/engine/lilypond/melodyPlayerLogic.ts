// Pure helpers for the melody playback spike (#1105). No audio here: the Web
// Audio shell is melodyPlayer.ts.

import type { TimedNote } from './midiFileLogic';

export const MIN_TEMPO_PERCENT = 25;
export const MAX_TEMPO_PERCENT = 200;

/** Equal temperament, A4 = MIDI pitch 69 = 440 Hz. */
export function pitchToFrequency(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

/** 100 keeps the notes, 50 doubles every start and duration, 200 halves them. */
export function scaleTempo(notes: readonly TimedNote[], percent: number): TimedNote[] {
  const clamped = Math.min(MAX_TEMPO_PERCENT, Math.max(MIN_TEMPO_PERCENT, percent));
  const factor = 100 / clamped;
  return notes.map((n) => ({ ...n, start: n.start * factor, duration: n.duration * factor }));
}

/** The notes whose start is at or after `from` and before `to`. */
export function notesStartingIn(
  notes: readonly TimedNote[],
  from: number,
  to: number,
): TimedNote[] {
  return notes.filter((n) => n.start >= from && n.start < to);
}

/**
 * When a note can be scheduled, given the audio clock `now`: a note that is already over is skipped
 * (null), a late one that is still sounding starts now and keeps its end, any other is unchanged.
 * A timer that runs late would otherwise start every missed note at once.
 */
export function noteSpan(start: number, end: number, now: number): { start: number; end: number } | null {
  if (end <= now) return null;
  return { start: Math.max(start, now), end };
}

/** The end of the latest-ending note, 0 for none. */
export function totalSeconds(notes: readonly TimedNote[]): number {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.start + n.duration);
  return end;
}
