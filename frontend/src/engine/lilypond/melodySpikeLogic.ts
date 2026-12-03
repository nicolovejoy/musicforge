// Pure parts of the melody spike page (#1105; frontend/engine/melody-spike.html, shell
// melodySpikePage.ts): the key list for a song, what a compile's MIDI says about the tune (tempo,
// bars, seconds, note counts, melody range), the results line and JSON, and which controls each phase enables.
import { KEYS_CHROMATIC } from './keyArithmetic'
import { midiFromOutput } from './melodyMidiLogic'
import { totalSeconds } from './melodyPlayerLogic'
import type { PartTracks } from './melodyPlayer'
import { MELODY_SPIKE_COPY as COPY } from './melodySpikeCopy'
import { melodyParts, notesInSeconds, parseMidi, tempoAtTick, type MidiFile, type TimedNote } from './midiFileLogic'

export type MelodyPhase = 'idle' | 'preparing' | 'ready' | 'playing' | 'failed'

const ENHARMONIC: Readonly<Record<string, string>> = { df: 'cs', gf: 'fs', ds: 'ef', as: 'bf', gs: 'af' }
const pitchClass = (root: string) => KEYS_CHROMATIC.indexOf(ENHARMONIC[root] ?? root)

/** The twelve keys in the song's mode: its own key first, then the other eleven in chromatic order. */
export function keysForSong(songKey: string): string[] {
  const minor = songKey.length > 1 && songKey.endsWith('m')
  const root = minor ? songKey.slice(0, -1) : songKey
  const own = pitchClass(root)
  const mode = minor ? 'm' : ''
  const others = KEYS_CHROMATIC.filter((_, index) => index !== own).map((name) => `${name}${mode}`)
  return [songKey, ...others]
}

const LETTER_ACCIDENTAL: Readonly<Record<string, string>> = { f: '♭', s: '♯' }

/** 'ef' as 'E♭', 'dm' as 'D minor'. */
export function keyLabel(key: string): string {
  const minor = key.length > 1 && key.endsWith('m')
  const root = minor ? key.slice(0, -1) : key
  const accidental = root.length > 1 ? (LETTER_ACCIDENTAL[root.slice(1)] ?? '') : ''
  return `${root[0].toUpperCase()}${accidental}${minor ? ` ${COPY.minor}` : ''}`
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** A MIDI note number as a name with its octave, sharps only: 60 is 'C4', 61 is 'C#4'. */
export function midiNoteName(note: number): string {
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`
}

/**
 * How many bars `endTick` spans, from the file's time signatures segment by segment; 4/4 where none
 * is set (before the first signature, or in a file with none).
 */
export function barsOf(
  file: Pick<MidiFile, 'ticksPerQuarter' | 'timeSignatures'>,
  endTick: number,
): number {
  const segments = [{ tick: 0, numerator: 4, denominator: 4 }]
  for (const signature of file.timeSignatures) {
    if (signature.tick === segments[segments.length - 1].tick) segments.pop() // the later event at one tick wins
    segments.push(signature)
  }
  let bars = 0
  segments.forEach((segment, index) => {
    const to = Math.min(endTick, segments[index + 1]?.tick ?? endTick)
    if (to <= segment.tick) return
    bars += (to - segment.tick) / ((file.ticksPerQuarter * 4 * segment.numerator) / segment.denominator)
  })
  return bars
}

export type MidiSummary = {
  midiBytes: number
  bpm: number
  bars: number
  seconds: number
  chordNotes: number
  melodyNotes: number
  /** The lowest and highest melody pitch as MIDI note numbers. */
  melodyLow: number
  melodyHigh: number
}

export type Prepared =
  | { ok: true; notes: TimedNote[]; parts: PartTracks; summary: MidiSummary }
  | { ok: false; reason: 'no-midi' | 'no-melody'; detail?: undefined }
  | { ok: false; reason: 'unreadable'; detail?: string }

const oneDecimal = (value: number) => Math.round(value * 10) / 10

/** What the compile's output files hold: the tune ready to play, or the plain reason it cannot be. */
export function prepareFromOutput(files: Readonly<Record<string, Uint8Array>>): Prepared {
  const bytes = midiFromOutput(files)
  if (bytes === null) return { ok: false, reason: 'no-midi' }
  try {
    const file = parseMidi(bytes)
    const parts = melodyParts(file)
    if (parts.melody === null) return { ok: false, reason: 'no-melody' }
    const notes = notesInSeconds(file)
    const countOf = (track: number | null) => (track === null ? 0 : file.tracks[track].notes.length)
    const lastTick = Math.max(0, ...file.tracks.flatMap((track) => track.notes.map((note) => note.endTick)))
    // The tempo the tune starts at: LilyPond writes its default 60 bpm first, and the chart's own may follow before the first note.
    const firstNoteTick = Math.min(...file.tracks.flatMap((track) => track.notes.map((note) => note.startTick)))
    const microsPerQuarter = tempoAtTick(file.tempos, firstNoteTick)
    const melodyPitches = file.tracks[parts.melody].notes.map((note) => note.pitch)
    return {
      ok: true,
      notes,
      parts,
      summary: {
        midiBytes: bytes.length,
        bpm: Math.round(60e6 / microsPerQuarter),
        bars: oneDecimal(barsOf(file, lastTick)),
        seconds: oneDecimal(totalSeconds(notes)),
        chordNotes: countOf(parts.chords),
        melodyNotes: countOf(parts.melody),
        melodyLow: Math.min(...melodyPitches),
        melodyHigh: Math.max(...melodyPitches),
      },
    }
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: error instanceof Error ? error.message : String(error) }
  }
}

export function resultsLine(compileMs: number, summary: MidiSummary): string {
  return COPY.results({
    compileMs,
    ...summary,
    melodyLow: midiNoteName(summary.melodyLow),
    melodyHigh: midiNoteName(summary.melodyHigh),
  })
}

export function melodyResultsJson(run: {
  build: string
  song: string
  key: string
  compileMs: number
  summary: MidiSummary
}): string {
  const { build, song, key, compileMs, summary } = run
  return JSON.stringify({ build, song, key, compileMs, ...summary }, null, 2)
}

export type ControlState = { prepare: boolean; play: boolean; stop: boolean; copy: boolean; pickers: boolean }

/** Which controls are enabled in each phase. Play waits for a prepared tune; changing the song or key goes back to idle. */
export function controlState(phase: MelodyPhase): ControlState {
  return {
    prepare: phase === 'idle' || phase === 'ready' || phase === 'failed',
    play: phase === 'ready',
    stop: phase === 'playing',
    copy: phase === 'ready' || phase === 'playing',
    pickers: phase !== 'preparing',
  }
}
