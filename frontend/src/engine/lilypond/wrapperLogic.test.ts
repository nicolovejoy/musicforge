import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  KNOWN_STRING_PARAMS,
  baseClef,
  engravingDate,
  escapeLyString,
  generateWrapperContent,
  renderOctave,
} from './wrapperLogic'
import { renditionToGenerateParams } from '@/types/chartRendition'

// Each fixture is app.py's template (generate_wrapper_content) filled by hand;
// the blank line after the params is the empty param_lines followed by the
// template's newline.
const SERVER_EF_TREBLE_UP1 = [
  '%% -*- Mode: LilyPond -*-',
  '',
  '\\version "2.24.0"',
  '',
  '\\include "english.ly"',
  '',
  'subtitle = ""',
  "whatKey = ef'",
  'bassKey = ef',
  'whatClef = "treble"',
  'hideLyrics = ##t',
  'lyricsLanguage = "fr"',
  'printPageNumbers = ##t',
  '',
  '\\include "../Core/all-of-me.ly"',
  '',
].join('\n')

const SERVER_NO_PARAMS = [
  '%% -*- Mode: LilyPond -*-',
  '',
  '\\version "2.24.0"',
  '',
  '\\include "english.ly"',
  '',
  'subtitle = ""',
  'whatKey = c',
  'bassKey = c',
  'whatClef = "treble"',
  'printPageNumbers = ##t',
  '',
  '\\include "../Core/x.ly"',
  '',
].join('\n')

const SERVER_PRESET = [
  '%% -*- Mode: LilyPond -*-',
  '',
  '\\version "2.24.0"',
  '',
  '\\include "english.ly"',
  '',
  'subtitle = "Rosemary \\"Clooney\\" Key (F)"',
  'whatKey = f',
  'bassKey = f',
  'whatClef = "treble_8"',
  'useSimpleChords = ##f',
  'printPageNumbers = ##t',
  '',
  '\\include "../Core/x.ly"',
  '',
].join('\n')

describe('generateWrapperContent', () => {
  it('matches the server wrapper for ef treble +1 with params', () => {
    expect(
      generateWrapperContent({
        coreInclude: '../Core/all-of-me.ly',
        writtenKey: 'ef',
        clef: 'treble',
        renderOctave: 1,
        params: { lyricsLanguage: 'fr', hideLyrics: true },
      }),
    ).toBe(SERVER_EF_TREBLE_UP1)
  })

  it('Compact layout: noManualBreaks and noManualPageBreaks are emitted as ##t, noSectionBreaks is absent (#987)', () => {
    // The params come from the real rendition codec, as the viewer builds them.
    const params = renditionToGenerateParams({
      options: { noManualBreaks: true, noManualPageBreaks: true },
    })
    const out = generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0, params })
    expect(out).toContain('noManualBreaks = ##t\n')
    expect(out).toContain('noManualPageBreaks = ##t\n')
    expect(out).not.toContain('noSectionBreaks')
  })

  it('bass clef starts one octave down and stacks the offset', () => {
    expect(
      generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'f', clef: 'bass', renderOctave: -1 }),
    ).toContain('whatKey = f,,\nbassKey = f\n')
    expect(
      generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'f', clef: 'bass_8', renderOctave: 0 }),
    ).toContain('whatKey = f,\n')
  })

  it('no params: the page-number line follows whatClef, then a blank line and the include', () => {
    const out = generateWrapperContent({
      coreInclude: '../Core/x.ly',
      writtenKey: 'c',
      clef: 'treble',
      renderOctave: 0,
    })
    expect(out).toBe(SERVER_NO_PARAMS)
    expect(out).toContain('whatClef = "treble"\nprintPageNumbers = ##t\n\n\\include')
  })

  it('a given subtitle wins over the preset label and is escaped (#232)', () => {
    const out = generateWrapperContent({
      coreInclude: '../Core/x.ly',
      writtenKey: 'c',
      clef: 'treble',
      renderOctave: 0,
      params: { singerPreset: 'Ella Key (C)', alternateChords: 'billevans' },
      subtitle: 'Ella Key (C), Bill "B" Evans Chords',
    })
    expect(out).toContain('subtitle = "Ella Key (C), Bill \\"B\\" Evans Chords"\n')
    // An empty subtitle given stays empty: it does not fall back to the preset label.
    expect(generateWrapperContent({
      coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0,
      params: { singerPreset: 'Ella Key (C)' }, subtitle: '',
    })).toContain('subtitle = ""\n')
  })

  it('asks for page numbers before the Core include and never touches inBook (#1020)', () => {
    const out = generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0 })
    expect(out.indexOf('printPageNumbers = ##t')).toBeLessThan(out.indexOf('\\include "../Core/x.ly"'))
    expect(out).not.toContain('inBook')
    expect(out.endsWith('\\include "../Core/x.ly"\n')).toBe(true)
  })

  it('whatClef param overrides the clef line; singerPreset is escaped into subtitle, not emitted', () => {
    const out = generateWrapperContent({
      coreInclude: '../Core/x.ly',
      writtenKey: 'f',
      clef: 'treble',
      renderOctave: 0,
      params: { whatClef: 'treble_8', singerPreset: 'Rosemary "Clooney" Key (F)', useSimpleChords: false },
    })
    expect(out).toBe(SERVER_PRESET)
    expect(out).not.toContain('singerPreset')
  })

  it('strips trailing commas from bassKey', () => {
    expect(
      generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'f,', clef: 'treble', renderOctave: 0 }),
    ).toContain('whatKey = f,\nbassKey = f\n')
  })
})

// The server writes the same wrapper for the same inputs: tests/test_chart_subtitle.py
// reads these cases too.
const FIXTURE = path.join(__dirname, '..', '..', '..', '..', 'tests', 'fixtures', 'chart-subtitle-cases.json')
type WrapperCase = {
  name: string
  input: {
    coreFile: string
    writtenKey: string
    clef: string
    renderOctave: number
    params?: Record<string, string | boolean>
    subtitle?: string
    engravedOn?: string
  }
  expected: string
}

describe('generateWrapperContent: shared cases with app.py', () => {
  const cases = (JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as { wrapperCases: WrapperCase[] }).wrapperCases
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { coreFile, ...rest } = c.input
    expect(generateWrapperContent({ coreInclude: `../Core/${coreFile}`, ...rest })).toBe(c.expected)
  })
})

describe('the engraving date (#232)', () => {
  const cases = (JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as {
    engravingDateCases: { at: string; expected: string }[]
  }).engravingDateCases

  it.each(cases.map((c) => [c.at, c.expected] as const))('%s is %s in America/Los_Angeles (app.py engraving_date)', (at, expected) => {
    expect(engravingDate(new Date(at))).toBe(expected)
  })

  it('defaults to now, as YYYY-MM-DD', () => {
    expect(engravingDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('no date given writes no now line, so the book spike and the soak keep their wrapper', () => {
    expect(generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0 }))
      .not.toContain('now =')
  })

  it('a date given follows the page-number line, before the Core include, escaped', () => {
    const out = generateWrapperContent({
      coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0, engravedOn: '2026-11-23',
    })
    expect(out).toContain('printPageNumbers = ##t\nnow = "2026-11-23"\n\n\\include "../Core/x.ly"\n')
    expect(generateWrapperContent({
      coreInclude: '../Core/x.ly', writtenKey: 'c', clef: 'treble', renderOctave: 0, engravedOn: 'a"b\\c',
    })).toContain('now = "a\\"b\\\\c"\n')
  })
})

describe('renderOctave', () => {
  it('adds the base octave for treble + standard only', () => {
    expect(renderOctave(1, 1, 'treble', 'standard')).toBe(2)
    expect(renderOctave(1, 1, 'bass', 'standard')).toBe(1)
    expect(renderOctave(0, 1, 'treble_8', 'custom')).toBe(0)
  })
})

describe('helpers', () => {
  it('baseClef strips suffixes', () => {
    expect(baseClef('treble_8')).toBe('treble')
    expect(baseClef('bass^15')).toBe('bass')
    expect(baseClef('bass')).toBe('bass')
  })
  it('escapeLyString escapes backslash and quote', () => {
    expect(escapeLyString('a\\b"c')).toBe('a\\\\b\\"c')
  })
  it('KNOWN_STRING_PARAMS matches the server vocabulary', () => {
    expect([...KNOWN_STRING_PARAMS].sort()).toEqual(
      ['alternateChords', 'lyricsLanguage', 'singerGender', 'singerPreset', 'whatClef'].sort(),
    )
  })
})
