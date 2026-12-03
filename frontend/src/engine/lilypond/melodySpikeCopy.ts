// Every string the melody spike page shows (frontend/engine/melody-spike.html, melodySpikePage.ts).
const number = (value: number) => value.toLocaleString('en-US')
const oneDecimal = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export const MELODY_SPIKE_COPY = {
  title: 'Melody playback spike',
  intro: (build: string) =>
    `Plays a chart's tune in this tab: the engine (build ${build}) compiles the chart to MIDI, and the page plays ` +
    'the chords and the melody with plain tones, at concert pitch. The numbers answer what it costs on this device. ' +
    'Nothing runs until you press Prepare.',
  songLabel: 'Song',
  keyLabel: 'Concert key',
  prepare: 'Prepare',
  play: 'Play',
  stop: 'Stop',
  copy: 'Copy results',
  chordsLabel: 'Chords',
  melodyLabel: 'Melody',
  tempoLabel: 'Tempo',
  tempoValue: (percent: number) => `${percent}%`,
  tempoHint: 'Read when you press Play. Moving it while the tune plays changes nothing until the next Play.',
  notPrepared: 'Not prepared. Pick a song and a key, then press Prepare.',
  loadingSongs: 'Fetching the song list…',
  loadingEngine: 'Loading the engine (about 31 MB the first time)…',
  compiling: (song: string, key: string) => `Compiling ${song} in ${key}…`,
  ready: 'Ready. Press Play.',
  playing: 'Playing…',
  stopped: 'Stopped. Press Play to hear it again.',
  ended: 'The tune ended. Press Play to hear it again.',
  changed: 'Song or key changed. Press Prepare.',
  noMidi: (names: string) => `The compile finished but wrote no MIDI file, so there is nothing to play. Files returned: ${names}.`,
  noFiles: 'none',
  noMelody: 'The MIDI has no melody track (no part that plays one note at a time), so there is nothing to play.',
  unreadable: (detail: string) => `The MIDI file could not be read: ${detail}`,
  compileFailed: (detail: string) => `The compile failed: ${detail}`,
  playFailed: (detail: string) => `The tune could not be played: ${detail}`,
  setupFailed: (detail: string) => `The spike could not start: ${detail}`,
  copied: 'Copied the results to the clipboard as JSON.',
  copyFailed: 'The clipboard refused. The results are in the box below: select all and copy.',
  /** The one line of numbers after a Prepare. */
  results: (parts: {
    compileMs: number
    midiBytes: number
    bpm: number
    bars: number
    seconds: number
    chordNotes: number
    melodyNotes: number
    melodyLow: string
    melodyHigh: string
  }) =>
    `Compile ${number(parts.compileMs)} ms · MIDI ${number(parts.midiBytes)} bytes · ${parts.bpm} bpm · ` +
    `${oneDecimal(parts.bars)} bars, ${oneDecimal(parts.seconds)} s · chords ${number(parts.chordNotes)} notes · ` +
    `melody ${number(parts.melodyNotes)} notes, ${parts.melodyLow} to ${parts.melodyHigh}`,
  minor: 'minor',
} as const
