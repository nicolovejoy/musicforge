// Web Audio shell for the melody playback spike (#1105): plays timed notes
// with oscillators, scheduled a short window ahead on the audio clock (the
// same look-ahead pattern as lib/metronomeEngine.ts). The logic that can be
// tested without audio is in melodyPlayerLogic.ts. An interrupted or suspended
// context is waited for and asked to resume, as in lib/metronomeEngine.ts.

import { contextNeedsResume, RESUME_RETRY_MS } from '@/lib/metronomeEngine';
import { noteSpan, notesStartingIn, pitchToFrequency, totalSeconds } from './melodyPlayerLogic';
import type { TimedNote } from './midiFileLogic';

export type Part = 'chords' | 'melody';

/** The `melodyParts` result: the track index each part lives on. */
export type PartTracks = { chords: number | null; melody: number | null };

export type MelodyPlayer = {
  play(notes: readonly TimedNote[], parts: PartTracks): Promise<void>;
  stop(): void;
  setMuted(part: Part, muted: boolean): void;
  readonly playing: boolean;
  onEnded: (() => void) | null;
};

/**
 * Levels. Every note's envelope peaks at NOTE_PEAK; a part's gain scales its
 * notes. Worst case, four chord notes plus the melody at once with an
 * oscillator amplitude of 1: 4 * 0.2 * 0.6 + 0.2 * 1 = 0.68, under 1, with
 * room for a chord's release tail overlapping the next chord. The melody is
 * louder than the chords (1 against 0.6).
 */
export const NOTE_PEAK = 0.2;
export const PART_GAIN: Record<Part, number> = { chords: 0.6, melody: 1 };

// Different waveforms so the two parts can be told apart: a soft sine under a
// brighter sawtooth tune.
const OSCILLATOR_TYPE: Record<Part, OscillatorType> = { chords: 'sine', melody: 'sawtooth' };

const LOOKAHEAD_SECONDS = 0.2; // how far ahead of the audio clock notes are handed over
const TICK_MS = 50; // how often the timer looks
const START_DELAY_SECONDS = 0.05; // the first note starts a moment after Play
const ATTACK_SECONDS = 0.01; // ramps in and out so a note does not click
const RELEASE_SECONDS = 0.05;
const STOP_FADE_SECONDS = 0.02; // stop() fades a sounding note out over this long

type Sounding = { osc: OscillatorNode; envelope: GainNode };

type Run = {
  notes: TimedNote[];
  startTime: number; // audio-clock time of tune second 0
  cursor: number; // tune seconds before this are already handed over
  endsAt: number; // tune seconds at which the run is over
  timer: ReturnType<typeof setTimeout> | null;
};

export function createMelodyPlayer(deps: { createContext?: () => AudioContext } = {}): MelodyPlayer {
  const createContext = deps.createContext ?? (() => new AudioContext());

  let ctx: AudioContext | null = null;
  let partGains: Record<Part, GainNode> | null = null;
  const muted: Record<Part, boolean> = { chords: false, melody: false };
  const sounding = new Set<Sounding>();
  let run: Run | null = null;
  let token = 0; // bumped by every play and stop, so a stale async play gives up
  let playing = false;
  let lastResumeAt = -Infinity; // performance.now() of the last resume() request

  const levelOf = (part: Part) => (muted[part] ? 0 : PART_GAIN[part]);

  function ensureContext(): AudioContext {
    if (!ctx) {
      ctx = createContext();
      const chords = ctx.createGain();
      const melody = ctx.createGain();
      chords.connect(ctx.destination);
      melody.connect(ctx.destination);
      partGains = { chords, melody };
      applyLevels();
    }
    return ctx;
  }

  function applyLevels() {
    if (!ctx || !partGains) return;
    for (const part of ['chords', 'melody'] as const) {
      partGains[part].gain.setValueAtTime(levelOf(part), ctx.currentTime);
    }
  }

  function silenceSounding() {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const { osc, envelope } of sounding) {
      // Fade rather than cut, so stopping does not click; a note not yet
      // started is stopped before its start time and never sounds.
      envelope.gain.cancelScheduledValues(now);
      envelope.gain.setTargetAtTime(0, now, STOP_FADE_SECONDS / 4);
      osc.stop(now + STOP_FADE_SECONDS);
    }
    sounding.clear();
  }

  /** The one place resume() is called; a rejection is swallowed and the tick asks again. */
  function requestResume(audio: AudioContext): void {
    lastResumeAt = performance.now();
    Promise.resolve(audio.resume()).catch(() => {});
  }

  function clearRun() {
    if (run?.timer != null) clearTimeout(run.timer);
    run = null;
  }

  function scheduleNote(note: TimedNote, part: Part, current: Run, audio: AudioContext) {
    if (!partGains) return;
    const wanted = current.startTime + note.start;
    // A late timer must not start every missed note at once: skip what is over, start what still sounds now.
    const span = noteSpan(wanted, wanted + Math.max(note.duration, ATTACK_SECONDS + RELEASE_SECONDS), audio.currentTime);
    if (!span) return;
    const { start, end } = span;

    const osc = audio.createOscillator();
    osc.type = OSCILLATOR_TYPE[part];
    osc.frequency.value = pitchToFrequency(note.pitch);

    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(NOTE_PEAK, start + ATTACK_SECONDS);
    envelope.gain.setValueAtTime(NOTE_PEAK, end - RELEASE_SECONDS);
    envelope.gain.linearRampToValueAtTime(0, end);

    osc.connect(envelope);
    envelope.connect(partGains[part]);
    const entry: Sounding = { osc, envelope };
    sounding.add(entry);
    osc.onended = () => {
      sounding.delete(entry);
      osc.disconnect();
      envelope.disconnect();
    };
    osc.start(start);
    osc.stop(end + 0.01);
  }

  function tick(current: Run, audio: AudioContext, partOfTrack: Map<number, Part>) {
    if (run !== current) return;
    current.timer = null;
    // An interrupted or suspended context: the clock is frozen, so schedule
    // nothing, ask to resume about once a second and look again.
    if (contextNeedsResume(audio.state)) {
      if (performance.now() - lastResumeAt >= RESUME_RETRY_MS) requestResume(audio);
      current.timer = setTimeout(() => tick(current, audio, partOfTrack), TICK_MS);
      return;
    }
    const elapsed = audio.currentTime - current.startTime;
    if (elapsed >= current.endsAt) {
      clearRun();
      playing = false;
      player.onEnded?.();
      return;
    }
    const to = elapsed + LOOKAHEAD_SECONDS;
    for (const note of notesStartingIn(current.notes, current.cursor, to)) {
      const part = partOfTrack.get(note.track);
      if (part) scheduleNote(note, part, current, audio);
    }
    current.cursor = Math.max(current.cursor, to);
    current.timer = setTimeout(() => tick(current, audio, partOfTrack), TICK_MS);
  }

  const player: MelodyPlayer = {
    onEnded: null,

    get playing() {
      return playing;
    },

    async play(notes, parts) {
      silenceSounding();
      clearRun();
      const mine = ++token;
      playing = true;

      const audio = ensureContext();
      // Not awaited: an interrupted resume can stay pending for the length of
      // the call, and tick does the waiting.
      if (contextNeedsResume(audio.state)) requestResume(audio);
      if (mine !== token) return;

      const partOfTrack = new Map<number, Part>();
      if (parts.chords !== null) partOfTrack.set(parts.chords, 'chords');
      if (parts.melody !== null) partOfTrack.set(parts.melody, 'melody');
      const playable = notes.filter((n) => partOfTrack.has(n.track));

      const current: Run = {
        notes: playable,
        startTime: audio.currentTime + START_DELAY_SECONDS,
        cursor: 0,
        endsAt: totalSeconds(playable) + RELEASE_SECONDS,
        timer: null,
      };
      run = current;
      tick(current, audio, partOfTrack);
    },

    stop() {
      token += 1;
      clearRun();
      silenceSounding();
      playing = false;
      lastResumeAt = -Infinity;
    },

    setMuted(part, isMuted) {
      muted[part] = isMuted;
      if (ctx && partGains) {
        partGains[part].gain.setValueAtTime(levelOf(part), ctx.currentTime);
      }
    },
  };

  return player;
}
