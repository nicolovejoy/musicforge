import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MELODY_SPIKE_COPY as COPY } from './melodySpikeCopy'
import {
  controlState,
  keyLabel,
  barsOf,
  keysForSong,
  melodyResultsJson,
  prepareFromOutput,
  midiNoteName,
  resultsLine,
} from './melodySpikeLogic'

const fixture = () =>
  new Uint8Array(readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/deed-i-do-c.midi')))

/** A format 0 MIDI: header, one track with the given events (raw bytes, end-of-track added). */
function midiWith(events: number[], division = 96): Uint8Array {
  const track = [...events, 0x00, 0xff, 0x2f, 0x00]
  const length = track.length
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, division >> 8, division & 0xff,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, length >> 8, length & 0xff, ...track,
  ])
}

describe('keysForSong', () => {
  it('puts the song\'s own key first and lists the other eleven after it', () => {
    const keys = keysForSong('ef')
    expect(keys[0]).toBe('ef')
    expect(keys).toHaveLength(12)
    expect(new Set(keys).size).toBe(12)
  })

  it('keeps a flat spelling the song does not use out of the list twice (df is the same pitch as cs)', () => {
    const keys = keysForSong('df')
    expect(keys[0]).toBe('df')
    expect(keys).not.toContain('cs')
    expect(keys).toHaveLength(12)
  })

  it('writes every key in the song\'s mode', () => {
    const keys = keysForSong('dm')
    expect(keys[0]).toBe('dm')
    expect(keys.every((key) => key.endsWith('m'))).toBe(true)
    expect(keys).toContain('cm')
    expect(keys).toHaveLength(12)
  })
})

describe('keyLabel', () => {
  it('shows a LilyPond key name the way a musician writes it', () => {
    expect(keyLabel('c')).toBe('C')
    expect(keyLabel('ef')).toBe('E♭')
    expect(keyLabel('fs')).toBe('F♯')
    expect(keyLabel('dm')).toBe('D minor')
    expect(keyLabel('bf')).toBe('B♭')
  })
})

describe('midiNoteName', () => {
  it('names a pitch with sharps and the octave, middle C being C4', () => {
    expect(midiNoteName(60)).toBe('C4')
    expect(midiNoteName(61)).toBe('C#4')
    expect(midiNoteName(69)).toBe('A4')
    expect(midiNoteName(71)).toBe('B4')
    expect(midiNoteName(72)).toBe('C5')
    expect(midiNoteName(76)).toBe('E5')
    expect(midiNoteName(21)).toBe('A0')
    expect(midiNoteName(12)).toBe('C0')
    expect(midiNoteName(0)).toBe('C-1')
  })
})

describe('barsOf', () => {
  const sig = (tick: number, numerator: number, denominator: number) => ({ tick, numerator, denominator })

  it('counts 4/4 bars when the file has no time signature', () => {
    expect(barsOf({ ticksPerQuarter: 96, timeSignatures: [] }, 96 * 4 * 8)).toBe(8)
  })

  it('counts a part bar as a fraction', () => {
    expect(barsOf({ ticksPerQuarter: 96, timeSignatures: [sig(0, 3, 4)] }, 288 + 144)).toBe(1.5)
  })

  it('assumes 4/4 until the first signature when it comes after tick 0', () => {
    // 4/4 (384 ticks a bar) for one bar, then 2/4 (192 ticks a bar) for two bars
    expect(barsOf({ ticksPerQuarter: 96, timeSignatures: [sig(384, 2, 4)] }, 384 + 384)).toBe(3)
  })

  it('counts segment by segment when the signature changes', () => {
    // 3/4 (288 a bar) for two bars to tick 576, then 2/4 (192 a bar) for three bars to tick 1152
    const file = { ticksPerQuarter: 96, timeSignatures: [sig(0, 3, 4), sig(576, 2, 4)] }
    expect(barsOf(file, 1152)).toBe(5)
  })

  it('ignores a signature that starts at or after the end', () => {
    const file = { ticksPerQuarter: 96, timeSignatures: [sig(0, 3, 4), sig(576, 2, 4)] }
    expect(barsOf(file, 576)).toBe(2)
    expect(barsOf(file, 288)).toBe(1)
  })

  it('reads an eighth-note denominator', () => {
    expect(barsOf({ ticksPerQuarter: 96, timeSignatures: [sig(0, 6, 8)] }, 288 * 4)).toBe(4)
  })
})

/** A format 1 MIDI: header, then one track chunk per body (raw bytes, end-of-track added). */
function midiTracks(bodies: number[][], division = 96): Uint8Array {
  const chunks = bodies.map((body) => {
    const track = [...body, 0x00, 0xff, 0x2f, 0x00]
    return [0x4d, 0x54, 0x72, 0x6b, 0, 0, track.length >> 8, track.length & 0xff, ...track]
  })
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, bodies.length, division >> 8, division & 0xff,
    ...chunks.flat(),
  ])
}
/** A delta time as a variable-length quantity (seven bits a byte, high bit set on all but the last). */
const vlq = (n: number): number[] => {
  const out = [n & 0x7f]
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) out.unshift((rest & 0x7f) | 0x80)
  return out
}
const on = (delta: number, pitch: number) => [...vlq(delta), 0x90, pitch, 80]
const off = (delta: number, pitch: number) => [...vlq(delta), 0x80, pitch, 0]
const tempo = (delta: number, micros: number) => [...vlq(delta), 0xff, 0x51, 3, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff]
const signature = (delta: number, numerator: number, denominatorPower: number) => [...vlq(delta), 0xff, 0x58, 4, numerator, denominatorPower, 24, 8]

describe('prepareFromOutput: from hand-built MIDI', () => {
  const ok = (bytes: Uint8Array) => {
    const result = prepareFromOutput({ 'score.midi': bytes })
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`)
    return result
  }
  // chords: C and E at once; melody: one note at a time, G4 (67), C5 (72), A4 (69)
  const chordTrack = [...on(0, 48), ...on(0, 52), ...off(96, 48), ...off(0, 52)]
  const melodyTrack = [...on(0, 67), ...off(48, 67), ...on(0, 72), ...off(48, 72), ...on(0, 69), ...off(96, 69)]

  it('reports the lowest and highest melody pitch, not the chords\'', () => {
    const summary = ok(midiTracks([[], chordTrack, melodyTrack])).summary
    expect(summary.melodyLow).toBe(67)
    expect(summary.melodyHigh).toBe(72)
  })

  it('counts bars from the time signatures, segment by segment', () => {
    // 3/4 for two bars (576 ticks), then 2/4: the melody ends at tick 1152, 5 bars
    const tail = [...on(0, 60), ...off(1152 - 576, 60)]
    const head = [...signature(0, 3, 2), ...on(0, 60), ...off(576, 60), ...signature(0, 2, 2)]
    const summary = ok(midiTracks([[...head, ...tail]])).summary
    expect(summary.bars).toBe(5)
  })

  it('assumes 4/4 when there is no time signature', () => {
    expect(ok(midiTracks([[...on(0, 60), ...off(96 * 4 * 3, 60)]])).summary.bars).toBe(3)
  })

  it('names the tempo in force at the first sounding note, not the first tempo event', () => {
    // 60 bpm at tick 0, the chart's 150 bpm at tick 96, the first note at tick 192
    const body = [...tempo(0, 1000000), ...tempo(96, 400000), ...on(96, 60), ...off(96, 60)]
    expect(ok(midiTracks([body])).summary.bpm).toBe(150)
  })

  it('names the opening tempo when the first note sounds before any later tempo event', () => {
    const body = [...tempo(0, 1000000), ...on(0, 60), ...off(96, 60), ...tempo(0, 400000)]
    expect(ok(midiTracks([body])).summary.bpm).toBe(60)
  })

  it('takes a melody written in chords as the melody and plays its notes', () => {
    const chordsMelody = [...on(0, 72), ...on(0, 76), ...on(0, 79), ...off(96, 72), ...off(0, 76), ...off(0, 79), ...on(0, 74), ...off(96, 74)]
    const result = ok(midiTracks([[], chordTrack, chordsMelody]))
    expect(result.parts).toEqual({ chords: 1, melody: 2 })
    expect(result.summary.melodyNotes).toBe(4)
    expect(result.summary.melodyLow).toBe(72)
    expect(result.summary.melodyHigh).toBe(79)
  })
})

describe('prepareFromOutput', () => {
  it('reads the fixture: tempo, bars, seconds and both parts\' note counts', () => {
    const result = prepareFromOutput({ 'score.midi': fixture() })
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`)
    expect(result.summary.midiBytes).toBe(fixture().length)
    expect(result.summary.bpm).toBe(125)
    expect(result.summary.bars).toBeCloseTo(32, 0)
    // 128 quarters at 125 bpm
    expect(result.summary.seconds).toBeGreaterThan(60)
    expect(result.summary.seconds).toBeLessThan(63)
    expect(result.summary.chordNotes).toBe(187)
    expect(result.summary.melodyNotes).toBe(57)
    expect([result.summary.melodyLow, result.summary.melodyHigh]).toEqual([60, 74]) // C4 to D5
    expect(result.notes.length).toBe(187 + 57)
    expect(result.parts.melody).not.toBeNull()
    expect(result.parts.chords).not.toBeNull()
  })

  it('says there is no MIDI when the compile wrote none', () => {
    expect(prepareFromOutput({ 'score.pagestarts': new Uint8Array([1, 2, 3]) })).toEqual({ ok: false, reason: 'no-midi' })
    expect(prepareFromOutput({})).toEqual({ ok: false, reason: 'no-midi' })
  })

  it('says there is no melody when no track has notes one at a time', () => {
    // one track, one chord of two notes at once: 90 3c 40, 90 40 40, then off both
    const chordOnly = midiWith([
      0x00, 0x90, 60, 64, 0x00, 0x90, 64, 64, 0x60, 0x80, 60, 0, 0x00, 0x80, 64, 0,
    ])
    expect(prepareFromOutput({ 'score.midi': chordOnly })).toEqual({ ok: false, reason: 'no-melody' })
  })

  it('says the MIDI could not be read when it is cut short', () => {
    const cut = fixture().slice(0, 100)
    const result = prepareFromOutput({ 'score.midi': cut })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('unreadable')
  })
})

describe('resultsLine and melodyResultsJson', () => {
  const summary = {
    midiBytes: 2245, bpm: 125, bars: 32, seconds: 61.4, chordNotes: 187, melodyNotes: 57, melodyLow: 60, melodyHigh: 76,
  }

  it('puts the compile time, size, tempo, length and both note counts in one line', () => {
    const line = resultsLine(1234, summary)
    expect(line).toContain('1,234 ms')
    expect(line).toContain('2,245 bytes')
    expect(line).toContain('125 bpm')
    expect(line).toContain('32.0 bars')
    expect(line).toContain('61.4 s')
    expect(line).toContain('chords 187 notes')
    expect(line).toContain('melody 57 notes')
    expect(line).toContain('melody 57 notes, C4 to E5')
  })

  it('has one JSON object with the engine build, the song, the key and every number', () => {
    const json = JSON.parse(melodyResultsJson({ build: '0.2.0-mf2', song: 'Deed I Do', key: 'c', compileMs: 1234, summary }))
    expect(json).toEqual({
      build: '0.2.0-mf2',
      song: 'Deed I Do',
      key: 'c',
      compileMs: 1234,
      midiBytes: 2245,
      bpm: 125,
      bars: 32,
      seconds: 61.4,
      chordNotes: 187,
      melodyNotes: 57,
      melodyLow: 60,
      melodyHigh: 76,
    })
  })
})

describe('controlState', () => {
  it('lets Play and Stop through only when there is a tune to play or playing', () => {
    expect(controlState('idle')).toMatchObject({ prepare: true, play: false, stop: false, copy: false })
    expect(controlState('preparing')).toMatchObject({ prepare: false, play: false, stop: false, copy: false })
    expect(controlState('ready')).toMatchObject({ prepare: true, play: true, stop: false, copy: true })
    expect(controlState('playing')).toMatchObject({ prepare: false, play: false, stop: true, copy: true })
    expect(controlState('failed')).toMatchObject({ prepare: true, play: false, stop: false, copy: false })
  })

  it('locks the song and key pickers only while preparing', () => {
    expect(controlState('idle').pickers).toBe(true)
    expect(controlState('ready').pickers).toBe(true)
    expect(controlState('playing').pickers).toBe(true)
    expect(controlState('failed').pickers).toBe(true)
    expect(controlState('preparing').pickers).toBe(false)
  })
})

describe('copy', () => {
  it('has a plain message for each way a prepare can end without a tune', () => {
    expect(COPY.noMidi('a.pdf, b.log')).toContain('a.pdf, b.log')
    expect(COPY.noMidi('x').length).toBeGreaterThan(20)
    expect(COPY.noFiles.length).toBeGreaterThan(0)
    expect(COPY.noMelody.length).toBeGreaterThan(10)
    expect(COPY.unreadable('x')).toContain('x')
  })
})
