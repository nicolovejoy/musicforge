import { describe, expect, it } from 'vitest'
import { generateWrapperContent } from './wrapperLogic'
import { MIDI_ONLY_LINE, PRINTED_STUB, melodyWrapperContent, midiFromOutput } from './melodyMidiLogic'

const CORE = '../Core/Deed I Do - Ly Core - C.ly'

describe('melodyWrapperContent', () => {
  it('sets midiOnly before the Core include and prints a small thing after it', () => {
    const text = melodyWrapperContent({ coreInclude: CORE, concertKey: 'c', renderOctave: 0 })
    const midiOnlyAt = text.indexOf(MIDI_ONLY_LINE)
    const includeAt = text.indexOf(`\\include "${CORE}"`)
    const printedAt = text.indexOf(PRINTED_STUB)
    expect(midiOnlyAt).toBeGreaterThan(-1)
    expect(includeAt).toBeGreaterThan(midiOnlyAt)
    expect(printedAt).toBeGreaterThan(includeAt)
    expect(text.trimEnd().endsWith(PRINTED_STUB)).toBe(true)
  })

  it('sets midiOnly once, as a variable the includes can read', () => {
    const text = melodyWrapperContent({ coreInclude: CORE, concertKey: 'c', renderOctave: 0 })
    expect(MIDI_ONLY_LINE).toBe('midiOnly = ##t')
    expect(text.split(MIDI_ONLY_LINE).length - 1).toBe(1)
  })

  it('writes the key and the octave to whatKey as generateWrapperContent does', () => {
    const text = melodyWrapperContent({ coreInclude: CORE, concertKey: 'ef', renderOctave: 1 })
    expect(text).toContain("whatKey = ef'\n")
    expect(text).toContain('bassKey = ef\n')
    expect(melodyWrapperContent({ coreInclude: CORE, concertKey: 'fs', renderOctave: -1 })).toContain('whatKey = fs,\n')
  })

  it('writes the concert key as the written key: treble, no params, no subtitle, no date', () => {
    const text = melodyWrapperContent({ coreInclude: CORE, concertKey: 'bf', renderOctave: 0 })
    expect(text).toContain('subtitle = ""\n')
    expect(text).toContain('whatClef = "treble"\n')
    expect(text).not.toContain('now = ')
    const plain = generateWrapperContent({ coreInclude: CORE, writtenKey: 'bf', clef: 'treble', renderOctave: 0 })
    expect(text).toContain(plain.slice(plain.indexOf('subtitle = '), plain.indexOf('\\include "../Core')))
  })

  it('drops a minor marker: the tune is played at the key it is engraved in', () => {
    const text = melodyWrapperContent({ coreInclude: CORE, concertKey: 'dm', renderOctave: 0 })
    expect(text).toContain('whatKey = d\n')
  })
})

describe('midiFromOutput', () => {
  const midi = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1])

  it('returns the bytes of score.midi', () => {
    expect(midiFromOutput({ 'score.pdf': Uint8Array.from([0x25]), 'score.midi': midi })).toBe(midi)
  })

  it('accepts score.mid too', () => {
    expect(midiFromOutput({ 'score.mid': midi })).toBe(midi)
  })

  it('is null when no MIDI file was written', () => {
    expect(midiFromOutput({ 'score.pdf': Uint8Array.from([0x25]) })).toBeNull()
    expect(midiFromOutput({})).toBeNull()
  })

  it('is null when the bytes do not start with MThd', () => {
    expect(midiFromOutput({ 'score.midi': Uint8Array.from([1, 2, 3, 4, 5]) })).toBeNull()
    expect(midiFromOutput({ 'score.midi': new Uint8Array(0) })).toBeNull()
  })
})
