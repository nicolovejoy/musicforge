import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  chartSubtitle,
  chordSetLabels,
  chordSetToName,
  customizerDefaultChoice,
  defaultChordSetFor,
  legacySubtitle,
} from './subtitleLogic'
import { FALLBACK } from '@/services/chartOptionsRegistry'
import type { AvailableOptions, WrapperPreset } from '@/types/catalog'

// The server writes the same subtitle for the same inputs: tests/test_chart_subtitle.py
// reads these cases too.
const FIXTURE = path.join(__dirname, '..', '..', '..', '..', 'tests', 'fixtures', 'chart-subtitle-cases.json')

type SubtitleCase = {
  name: string
  params: Record<string, string | boolean> | null
  defaultChordSet: string | null
  presets: WrapperPreset[] | null
  concertKey: string | null
  octaveOffset: number | null
  expected: string
}
type CustomizerCase = { name: string; coreText: string; option: string; expected: string | null }
type DefaultCase = { name: string; availableOptions: AvailableOptions | null; coreText: string; expected: string | null }

const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as {
  chordLabels: Record<string, string>
  subtitleCases: SubtitleCase[]
  customizerCases: CustomizerCase[]
  defaultCases: DefaultCase[]
}

describe('chartSubtitle: shared cases with app.py', () => {
  it.each(fixture.subtitleCases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(chartSubtitle(c.params, c.defaultChordSet, c.presets, fixture.chordLabels, {
      concertKey: c.concertKey, octaveOffset: c.octaveOffset,
    })).toBe(c.expected)
  })
})

describe('defaultChordSetFor: shared cases with app.py', () => {
  it.each(fixture.defaultCases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(defaultChordSetFor(c.availableOptions, () => c.coreText)).toBe(c.expected)
  })

  it('reads the Core only when the row has no list', () => {
    let reads = 0
    expect(defaultChordSetFor({ toggles: [], choices: { alternateChords: ['hlrb'] } }, () => { reads += 1; return '' })).toBe('hlrb')
    expect(reads).toBe(0)
  })
})

describe('legacySubtitle', () => {
  it('is the preset label alone', () => {
    expect(legacySubtitle({ singerPreset: 'Ella Key (C)', alternateChords: 'billevans' })).toBe('Ella Key (C)')
    expect(legacySubtitle({ alternateChords: 'billevans' })).toBe('')
  })
})

describe('customizerDefaultChoice: shared cases with app.py', () => {
  it.each(fixture.customizerCases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(customizerDefaultChoice(c.coreText, c.option)).toBe(c.expected)
  })
})

describe('chordSetToName', () => {
  it('is the chord set to look a label up for, or null when none would be named', () => {
    expect(chordSetToName({ alternateChords: 'billevans' }, 'hlrb', [])).toBe('billevans')
    expect(chordSetToName({ alternateChords: 'hlrb' }, 'hlrb', [])).toBeNull()
    expect(chordSetToName({ alternateChords: 'billevans' }, null, [])).toBeNull()
    expect(chordSetToName({}, 'hlrb', [])).toBeNull()
    const ella = [{ subtitle: 'Ella Key', key: 'c', octave: 0, options: { alternateChords: 'billevans' } }]
    const params = { alternateChords: 'billevans', singerPreset: 'Ella Key (C)' }
    expect(chordSetToName(params, 'hlrb', ella, { concertKey: 'c', octaveOffset: 0 })).toBeNull()
    // Another key or octave than the render's: not the current preset.
    expect(chordSetToName(params, 'hlrb', ella, { concertKey: 'd', octaveOffset: 0 })).toBe('billevans')
    expect(chordSetToName(params, 'hlrb', ella, { concertKey: 'c', octaveOffset: 1 })).toBe('billevans')
  })
})

describe('chordSetLabels', () => {
  it('reads label, else description, for the chord-set choices only', () => {
    const labels = chordSetLabels({
      options: [],
      choices: [
        { option: 'alternateChords', name: 'billevans', description: 'Bill Evans Chords' },
        { option: 'alternateChords', name: 'x', description: 'X Chords', label: 'Short X' },
        { option: 'lyricsLanguage', name: 'french', description: 'French' },
      ],
    })
    expect(labels).toEqual({ billevans: 'Bill Evans Chords', x: 'Short X' })
  })

  it('the bundled fallback names every chord set the fixture uses', () => {
    const labels = chordSetLabels(FALLBACK)
    for (const value of ['hlrb', 'billevans', 'newreal', 'simple', '557']) {
      expect(labels[value]).toBe(fixture.chordLabels[value])
    }
  })
})
