import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { melodyParts, notesInSeconds, parseMidi, tempoAtTick, type MidiFile } from './midiFileLogic'

// ---- byte builders (hand-built MIDI files) ----

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))
const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]
const u32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]

/** A variable-length quantity, as MIDI writes delta times and lengths. */
function vlq(n: number): number[] {
  const out = [n & 0x7f]
  let rest = n >>> 7
  while (rest > 0) {
    out.unshift((rest & 0x7f) | 0x80)
    rest >>>= 7
  }
  return out
}

const header = (format: number, tracks: number, division: number): number[] => [
  ...ascii('MThd'), ...u32(6), ...u16(format), ...u16(tracks), ...u16(division),
]
const trackChunk = (body: number[]): number[] => [...ascii('MTrk'), ...u32(body.length), ...body]
const endOfTrack = (delta = 0): number[] => [...vlq(delta), 0xff, 0x2f, 0x00]
const tempoEvent = (delta: number, micros: number): number[] => [
  ...vlq(delta), 0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff,
]
const nameEvent = (delta: number, type: 0x03 | 0x04, text: string): number[] => [
  ...vlq(delta), 0xff, type, text.length, ...ascii(text),
]
const timeSignatureEvent = (delta: number, numerator: number, denominatorPower: number): number[] => [
  ...vlq(delta), 0xff, 0x58, 0x04, numerator, denominatorPower, 24, 8,
]
const noteOn = (delta: number, pitch: number, velocity: number, channel = 0): number[] => [
  ...vlq(delta), 0x90 | channel, pitch, velocity,
]
const noteOff = (delta: number, pitch: number, channel = 0): number[] => [
  ...vlq(delta), 0x80 | channel, pitch, 0x40,
]
const file = (...parts: number[][]): Uint8Array => new Uint8Array(parts.flat())

describe('parseMidi: headers', () => {
  it('reads a format 0 file with one track', () => {
    const bytes = file(
      header(0, 1, 480),
      trackChunk([...noteOn(0, 60, 90), ...noteOff(480, 60), ...endOfTrack()]),
    )
    const midi = parseMidi(bytes)
    expect(midi.ticksPerQuarter).toBe(480)
    expect(midi.tracks).toHaveLength(1)
    expect(midi.tracks[0].notes).toEqual([{ pitch: 60, startTick: 0, endTick: 480, velocity: 90 }])
  })

  it('reads a format 1 file: a tempo track, then a note track', () => {
    const bytes = file(
      header(1, 2, 384),
      trackChunk([...tempoEvent(0, 500000), ...endOfTrack()]),
      trackChunk([...noteOn(0, 64, 80), ...noteOff(96, 64), ...endOfTrack()]),
    )
    const midi = parseMidi(bytes)
    expect(midi.ticksPerQuarter).toBe(384)
    expect(midi.tempos).toEqual([{ tick: 0, microsPerQuarter: 500000 }])
    expect(midi.tracks).toHaveLength(2)
    expect(midi.tracks[0].notes).toEqual([])
    expect(midi.tracks[1].notes).toEqual([{ pitch: 64, startTick: 0, endTick: 96, velocity: 80 }])
  })

  it('skips a chunk it does not know', () => {
    const bytes = file(
      header(1, 1, 96),
      [...ascii('XFIH'), ...u32(3), 1, 2, 3],
      trackChunk([...noteOn(0, 60, 64), ...noteOff(10, 60), ...endOfTrack()]),
    )
    expect(parseMidi(bytes).tracks[0].notes).toHaveLength(1)
  })

  it('accepts a track that has no end-of-track event', () => {
    const bytes = file(header(0, 1, 96), trackChunk([...noteOn(0, 60, 64), ...noteOff(10, 60)]))
    expect(parseMidi(bytes).tracks[0].notes).toHaveLength(1)
  })

  it('rejects a time division in SMPTE frames with a plain message', () => {
    const bytes = file(header(0, 1, 0xe728), trackChunk(endOfTrack()))
    expect(() => parseMidi(bytes)).toThrow(/SMPTE/)
  })

  it('rejects a time division of zero', () => {
    const bytes = file(header(0, 1, 0), trackChunk(endOfTrack()))
    expect(() => parseMidi(bytes)).toThrow(/time division/)
  })
})

describe('parseMidi: events', () => {
  it('reads a multi-byte delta time', () => {
    // 200 = 0x81 0x48; 16384 = 0x81 0x80 0x00
    const bytes = file(
      header(0, 1, 96),
      trackChunk([...noteOn(200, 60, 64), ...noteOff(16384, 60), ...endOfTrack()]),
    )
    expect(vlq(200)).toEqual([0x81, 0x48])
    expect(vlq(16384)).toEqual([0x81, 0x80, 0x00])
    expect(parseMidi(bytes).tracks[0].notes).toEqual([
      { pitch: 60, startTick: 200, endTick: 16584, velocity: 64 },
    ])
  })

  it('follows running status', () => {
    // One 0x90 status byte, then two more note-ons and the note-offs with no status byte.
    const body = [
      0x00, 0x90, 60, 70,
      0x10, 62, 71,
      0x10, 64, 72,
      0x10, 60, 0, // velocity 0 under running status: a note-off
      0x10, 62, 0,
      0x10, 64, 0,
      ...endOfTrack(),
    ]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([
      { pitch: 60, startTick: 0, endTick: 48, velocity: 70 },
      { pitch: 62, startTick: 16, endTick: 64, velocity: 71 },
      { pitch: 64, startTick: 32, endTick: 80, velocity: 72 },
    ])
  })

  it('treats a note-on with velocity 0 as a note-off', () => {
    const body = [...noteOn(0, 67, 100), ...noteOn(48, 67, 0), ...endOfTrack()]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([{ pitch: 67, startTick: 0, endTick: 48, velocity: 100 }])
  })

  it('keeps notes on different channels apart', () => {
    const body = [
      ...noteOn(0, 60, 64, 0), ...noteOn(0, 60, 65, 1),
      ...noteOff(10, 60, 0), ...noteOff(10, 60, 1),
      ...endOfTrack(),
    ]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([
      { pitch: 60, startTick: 0, endTick: 10, velocity: 64 },
      { pitch: 60, startTick: 0, endTick: 20, velocity: 65 },
    ])
  })

  it('collects every tempo event, from any track, in tick order', () => {
    const bytes = file(
      header(1, 2, 96),
      trackChunk([...tempoEvent(0, 500000), ...tempoEvent(384, 250000), ...endOfTrack()]),
      trackChunk([...tempoEvent(96, 400000), ...endOfTrack()]),
    )
    expect(parseMidi(bytes).tempos).toEqual([
      { tick: 0, microsPerQuarter: 500000 },
      { tick: 96, microsPerQuarter: 400000 },
      { tick: 384, microsPerQuarter: 250000 },
    ])
  })

  it('collects every time signature event, from any track, in tick order', () => {
    // 3/4 at tick 0 (denominator 2^2), 6/8 at tick 288 on another track (2^3), 2/2 at tick 96 (2^1)
    const bytes = file(
      header(1, 2, 96),
      trackChunk([...timeSignatureEvent(0, 3, 2), ...timeSignatureEvent(288, 6, 3), ...endOfTrack()]),
      trackChunk([...timeSignatureEvent(96, 2, 1), ...endOfTrack()]),
    )
    expect(parseMidi(bytes).timeSignatures).toEqual([
      { tick: 0, numerator: 3, denominator: 4 },
      { tick: 96, numerator: 2, denominator: 2 },
      { tick: 288, numerator: 6, denominator: 8 },
    ])
  })

  it('has no time signatures when the file sets none', () => {
    const bytes = file(header(0, 1, 96), trackChunk([...tempoEvent(0, 500000), ...endOfTrack()]))
    expect(parseMidi(bytes).timeSignatures).toEqual([])
  })

  it('ignores a time signature event too short to read or with a zero numerator', () => {
    const body = [
      0x00, 0xff, 0x58, 0x01, 3, // one byte long
      ...timeSignatureEvent(0, 0, 2), // 0/4
      ...endOfTrack(),
    ]
    expect(parseMidi(file(header(0, 1, 96), trackChunk(body))).timeSignatures).toEqual([])
  })

  it('keeps the last track or instrument name it saw as the track name', () => {
    const named = file(
      header(0, 1, 96),
      trackChunk([...nameEvent(0, 0x03, 'first'), ...nameEvent(0, 0x04, 'second'), ...endOfTrack()]),
    )
    expect(parseMidi(named).tracks[0].name).toBe('second')
    const other = file(
      header(0, 1, 96),
      trackChunk([...nameEvent(0, 0x04, 'organ'), ...nameEvent(0, 0x03, 'last'), ...endOfTrack()]),
    )
    expect(parseMidi(other).tracks[0].name).toBe('last')
    const none = file(header(0, 1, 96), trackChunk(endOfTrack()))
    expect(parseMidi(none).tracks[0].name).toBe('')
  })

  it('skips sysex, other meta events and every other channel event by its right length', () => {
    const body = [
      0x00, 0xf0, 0x03, 0x7e, 0x7f, 0xf7, // sysex, 3 bytes
      0x00, 0xf7, 0x02, 0x01, 0x02, // sysex continuation, 2 bytes
      0x00, 0xff, 0x01, 0x04, ...ascii('text'), // text meta
      0x00, 0xff, 0x58, 0x04, 4, 2, 24, 8, // time signature
      0x00, 0xc0, 0x10, // program change: one data byte
      0x00, 0xc0, 0x11, // program change again, as LilyPond repeats it
      0x00, 0xb0, 0x07, 0x64, // control change: two
      0x00, 0xe0, 0x00, 0x40, // pitch bend: two
      0x00, 0xa0, 60, 30, // key pressure: two
      0x00, 0xd0, 0x20, // channel pressure: one
      ...noteOn(0, 72, 99),
      ...noteOff(24, 72),
      ...endOfTrack(),
    ]
    const midi = parseMidi(file(header(0, 1, 96), trackChunk(body)))
    expect(midi.tracks[0].notes).toEqual([{ pitch: 72, startTick: 0, endTick: 24, velocity: 99 }])
  })

  it('reads a program change under running status as one data byte', () => {
    const body = [0x00, 0xc0, 0x10, 0x00, 0x11, ...noteOn(0, 60, 64), ...noteOff(5, 60), ...endOfTrack()]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([{ pitch: 60, startTick: 0, endTick: 5, velocity: 64 }])
  })

  it('ends a note still sounding at the end of its track at the track\'s last tick', () => {
    const body = [...noteOn(0, 60, 64), ...noteOn(10, 64, 64), ...endOfTrack(90)]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([
      { pitch: 60, startTick: 0, endTick: 100, velocity: 64 },
      { pitch: 64, startTick: 10, endTick: 100, velocity: 64 },
    ])
  })

  it('ends an unclosed note at the last event when the track has no end-of-track', () => {
    const body = [...noteOn(0, 60, 64), 30, 0xff, 0x01, 0x01, 0x78] // a text meta event 30 ticks later
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes).toEqual([{ pitch: 60, startTick: 0, endTick: 30, velocity: 64 }])
  })

  it('returns a track\'s notes in order of start', () => {
    const body = [
      ...noteOn(0, 60, 64), ...noteOn(5, 64, 64),
      ...noteOff(5, 64), ...noteOff(5, 60),
      ...endOfTrack(),
    ]
    const notes = parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes
    expect(notes.map((n) => n.startTick)).toEqual([0, 5])
  })

  it('ignores a note-off with no note-on', () => {
    const body = [...noteOff(0, 60), ...noteOn(0, 62, 64), ...noteOff(4, 62), ...endOfTrack()]
    expect(parseMidi(file(header(0, 1, 96), trackChunk(body))).tracks[0].notes).toHaveLength(1)
  })
})

describe('parseMidi: bad files', () => {
  it('rejects bytes that are not MIDI', () => {
    expect(() => parseMidi(new Uint8Array(ascii('RIFF....WAVEfmt ')))).toThrow(/not a MIDI file/)
    expect(() => parseMidi(new Uint8Array(0))).toThrow(/not a MIDI file/)
    expect(() => parseMidi(new Uint8Array(ascii('MTh')))).toThrow(/not a MIDI file/)
  })

  it('rejects a file cut short in the header', () => {
    const whole = file(header(0, 1, 96), trackChunk(endOfTrack()))
    expect(() => parseMidi(whole.slice(0, 10))).toThrow(/cut short/)
  })

  it('rejects a file cut short inside a track', () => {
    const whole = file(header(0, 1, 96), trackChunk([...noteOn(0, 60, 64), ...noteOff(10, 60), ...endOfTrack()]))
    expect(() => parseMidi(whole.slice(0, whole.length - 3))).toThrow(/cut short/)
  })

  it('rejects a file cut short before the track chunk header ends', () => {
    const whole = file(header(0, 1, 96), trackChunk(endOfTrack()))
    expect(() => parseMidi(whole.slice(0, 16))).toThrow(/cut short/)
  })

  it('rejects a file with fewer tracks than the header says', () => {
    const bytes = file(header(1, 2, 96), trackChunk(endOfTrack()))
    expect(() => parseMidi(bytes)).toThrow(/cut short/)
  })

  it('rejects an event that runs past the end of its track chunk', () => {
    // The chunk says 2 bytes; a note-on needs 3 after the delta.
    const bytes = file(header(0, 1, 96), trackChunk([0x00, 0x90, 60]))
    expect(() => parseMidi(bytes)).toThrow(/cut short/)
  })

  it('rejects a meta event whose length runs past the chunk', () => {
    const bytes = file(header(0, 1, 96), trackChunk([0x00, 0xff, 0x03, 0x20, 0x41]))
    expect(() => parseMidi(bytes)).toThrow(/cut short/)
  })

  it('rejects a delta time that never ends', () => {
    const bytes = file(header(0, 1, 96), trackChunk([0x81, 0x81, 0x81, 0x81, 0x81, 0x01, 0x90, 60, 64]))
    expect(() => parseMidi(bytes)).toThrow(/delta time/)
  })

  it('rejects running status before any status byte', () => {
    const bytes = file(header(0, 1, 96), trackChunk([0x00, 0x3c, 0x40]))
    expect(() => parseMidi(bytes)).toThrow(/status/)
  })

  it('rejects a tempo event that is not three bytes long', () => {
    const bytes = file(header(0, 1, 96), trackChunk([0x00, 0xff, 0x51, 0x02, 0x07, 0xa1]))
    expect(() => parseMidi(bytes)).toThrow(/tempo/)
  })

  it('rejects a stray system byte inside a track', () => {
    const bytes = file(header(0, 1, 96), trackChunk([0x00, 0xf5, 0x00]))
    expect(() => parseMidi(bytes)).toThrow(/unsupported/)
  })
})

// ---- notesInSeconds ----

function midiOf(
  tempos: MidiFile['tempos'],
  tracks: { notes: [number, number, number][] }[],
  ticksPerQuarter = 480,
): MidiFile {
  return {
    ticksPerQuarter,
    tempos,
    timeSignatures: [],
    tracks: tracks.map((t, i) => ({
      name: `t${i}`,
      notes: t.notes.map(([startTick, endTick, pitch]) => ({ pitch, startTick, endTick, velocity: 80 })),
    })),
  }
}

describe('notesInSeconds', () => {
  it('follows a tempo change from its tick on', () => {
    // 480 ticks per quarter. Tempo 500000 us per quarter (120 bpm, 0.5 s per quarter) from tick 0,
    // then 1000000 us per quarter (60 bpm, 1 s per quarter) from tick 960 (second 1.0).
    //   A: ticks 0 to 480    -> start 0.0, end 0.5, duration 0.5
    //   B: ticks 720 to 1200 -> start 720/480 * 0.5 = 0.75; the end is 1.0 s at tick 960 plus
    //                           240 ticks (0.5 quarter) at 1 s per quarter = 1.5; duration 0.75
    //   C: ticks 1440 to 1920 -> start 1.0 + 1 quarter * 1 s = 2.0, end 1.0 + 2 quarters = 3.0, duration 1.0
    const file = midiOf(
      [{ tick: 0, microsPerQuarter: 500000 }, { tick: 960, microsPerQuarter: 1000000 }],
      [{ notes: [[0, 480, 60], [720, 1200, 62], [1440, 1920, 64]] }],
    )
    const notes = notesInSeconds(file)
    expect(notes).toHaveLength(3)
    expect(notes[0]).toMatchObject({ track: 0, pitch: 60, velocity: 80 })
    expect(notes[0].start).toBeCloseTo(0, 9)
    expect(notes[0].duration).toBeCloseTo(0.5, 9)
    expect(notes[1].start).toBeCloseTo(0.75, 9)
    expect(notes[1].duration).toBeCloseTo(0.75, 9)
    expect(notes[2].start).toBeCloseTo(2.0, 9)
    expect(notes[2].duration).toBeCloseTo(1.0, 9)
  })

  it('plays at 120 bpm when the file has no tempo event', () => {
    // 96 ticks per quarter, 0.5 s per quarter: a note from tick 96 to tick 288 starts at 0.5 and lasts 1.0.
    const [note] = notesInSeconds(midiOf([], [{ notes: [[96, 288, 60]] }], 96))
    expect(note.start).toBeCloseTo(0.5, 9)
    expect(note.duration).toBeCloseTo(1.0, 9)
  })

  it('plays at 120 bpm until the first tempo event when it comes after tick 0', () => {
    // 480 per quarter; 0.5 s per quarter until tick 480 (0.5 s), then 0.25 s per quarter.
    // A note from tick 480 to 960: start 0.5, duration 1 quarter * 0.25 = 0.25.
    const [note] = notesInSeconds(
      midiOf([{ tick: 480, microsPerQuarter: 250000 }], [{ notes: [[480, 960, 60]] }]),
    )
    expect(note.start).toBeCloseTo(0.5, 9)
    expect(note.duration).toBeCloseTo(0.25, 9)
  })

  it('sorts every track\'s notes by start and names the track', () => {
    const file = midiOf(
      [{ tick: 0, microsPerQuarter: 500000 }],
      [{ notes: [] }, { notes: [[0, 480, 48], [960, 1440, 52]] }, { notes: [[480, 720, 72]] }],
    )
    const notes = notesInSeconds(file)
    expect(notes.map((n) => [n.track, n.pitch])).toEqual([[1, 48], [2, 72], [1, 52]])
    expect(notes.map((n) => n.start)).toEqual([...notes.map((n) => n.start)].sort((a, b) => a - b))
  })

  it('returns nothing for a file with no notes', () => {
    expect(notesInSeconds(midiOf([], [{ notes: [] }]))).toEqual([])
  })
})

// ---- tempoAtTick ----

describe('tempoAtTick', () => {
  const tempos = [
    { tick: 0, microsPerQuarter: 1000000 }, // 60 bpm: LilyPond's opening default
    { tick: 384, microsPerQuarter: 400000 }, // 150 bpm: the chart's own
    { tick: 1920, microsPerQuarter: 500000 },
  ]

  it('is the last tempo event at or before the tick', () => {
    expect(tempoAtTick(tempos, 0)).toBe(1000000)
    expect(tempoAtTick(tempos, 383)).toBe(1000000)
    expect(tempoAtTick(tempos, 384)).toBe(400000)
    expect(tempoAtTick(tempos, 1919)).toBe(400000)
    expect(tempoAtTick(tempos, 5000)).toBe(500000)
  })

  it('is 120 bpm when no event is at or before the tick', () => {
    expect(tempoAtTick([], 0)).toBe(500000)
    expect(tempoAtTick([{ tick: 100, microsPerQuarter: 400000 }], 50)).toBe(500000)
  })
})

// ---- melodyParts ----

describe('melodyParts', () => {
  const chord = (): [number, number, number][] => [[0, 96, 60], [0, 96, 64], [0, 96, 67], [96, 192, 62]]
  const line = (): [number, number, number][] => [[0, 48, 72], [48, 96, 74], [96, 192, 76]]

  it('finds the chord track and the one-note-at-a-time melody track', () => {
    const file = midiOf([], [{ notes: [] }, { notes: chord() }, { notes: line() }])
    expect(melodyParts(file)).toEqual({ chords: 1, melody: 2 })
  })

  it('does not depend on the order of the two tracks', () => {
    const file = midiOf([], [{ notes: [] }, { notes: line() }, { notes: chord() }])
    expect(melodyParts(file)).toEqual({ chords: 2, melody: 1 })
  })

  it('takes the later track as the melody when two tracks are monophonic', () => {
    const file = midiOf([], [{ notes: line() }, { notes: [[0, 192, 55]] }])
    expect(melodyParts(file)).toEqual({ chords: 0, melody: 1 })
  })

  it('counts notes that touch end to start as one at a time', () => {
    const file = midiOf([], [{ notes: [[0, 10, 60], [10, 20, 62]] }])
    expect(melodyParts(file)).toEqual({ chords: null, melody: 0 })
  })

  it('counts notes that overlap by a tick as two at once', () => {
    const file = midiOf([], [{ notes: [[0, 11, 60], [10, 20, 62]] }])
    expect(melodyParts(file)).toEqual({ chords: 0, melody: null })
  })

  it('catches a long note that covers a later short one', () => {
    const file = midiOf([], [{ notes: [[0, 100, 60], [10, 20, 62], [30, 40, 64]] }])
    expect(melodyParts(file)).toEqual({ chords: 0, melody: null })
  })

  it('takes the later track as the melody when the melody is written in chords too', () => {
    // The World Is Waiting for the Sunrise: three notes at once in the tune, so no track is one at a time.
    const melodyInChords = (): [number, number, number][] => [[0, 96, 72], [0, 96, 76], [0, 96, 79], [96, 192, 74]]
    const file = midiOf([], [{ notes: [] }, { notes: chord() }, { notes: melodyInChords() }])
    expect(melodyParts(file)).toEqual({ chords: 1, melody: 2 })
  })

  it('still finds no melody when only one track has notes and it holds chords', () => {
    const file = midiOf([], [{ notes: [] }, { notes: chord() }])
    expect(melodyParts(file)).toEqual({ chords: 1, melody: null })
  })

  it('gives null for a part that is absent', () => {
    expect(melodyParts(midiOf([], [{ notes: [] }]))).toEqual({ chords: null, melody: null })
    expect(melodyParts(midiOf([], [{ notes: chord() }]))).toEqual({ chords: 0, melody: null })
    expect(melodyParts(midiOf([], [{ notes: [] }, { notes: line() }]))).toEqual({ chords: null, melody: 1 })
  })
})

// ---- the fixture: what local LilyPond wrote for 'Deed I Do (chartId neonscribe/deed-i-do), concert key c ----

describe('fixture deed-i-do-c.midi', () => {
  const bytes = new Uint8Array(
    readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/deed-i-do-c.midi')),
  )
  const midi = parseMidi(bytes)

  it('reads the header, the tempo and three tracks', () => {
    expect(midi.ticksPerQuarter).toBe(384)
    expect(midi.tracks).toHaveLength(3)
    expect(midi.tempos[0]).toEqual({ tick: 0, microsPerQuarter: 480000 }) // 125 bpm
    expect(midi.tracks[0].notes).toHaveLength(0)
  })

  it('reads its time signature as 4/4 from tick 0', () => {
    expect(midi.timeSignatures[0]).toEqual({ tick: 0, numerator: 4, denominator: 4 })
  })

  it('has a chord track and a one-note-at-a-time melody track, and melodyParts names them', () => {
    expect(melodyParts(midi)).toEqual({ chords: 1, melody: 2 })
    expect(midi.tracks[1].notes).toHaveLength(187)
    expect(midi.tracks[2].notes).toHaveLength(57)
    expect(midi.tracks[2].notes.slice(0, 4).map((n) => n.pitch)).toEqual([69, 72, 69, 67])
  })

  it('runs a whole number of 4/4 bars', () => {
    const lastTick = Math.max(...midi.tracks.flatMap((t) => t.notes.map((n) => n.endTick)))
    const quarters = lastTick / midi.ticksPerQuarter
    expect(Number.isInteger(quarters)).toBe(true)
    expect(quarters % 4).toBe(0)
    expect(quarters).toBe(128)
  })

  it('puts the melody in seconds at the chart tempo', () => {
    const notes = notesInSeconds(midi)
    const melody = notes.filter((n) => n.track === 2)
    expect(melody).toHaveLength(57)
    // 125 bpm: a quarter is 0.48 s, so 128 quarters is 61.44 s.
    const end = Math.max(...notes.map((n) => n.start + n.duration))
    expect(end).toBeCloseTo(61.44, 6)
  })
})
