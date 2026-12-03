// Port of app.py generate_wrapper_content and its helpers (base_clef,
// _escape_ly_string, the render_octave rule, KNOWN_STRING_PARAMS). The output
// must be byte-identical to the server's for the same inputs.

export interface WrapperInput {
  /** The `\include` target as the wrapper writes it, e.g. '../Core/all-of-me.ly'. */
  coreInclude: string
  /** The WRITTEN key, LilyPond name ('ef'); the caller has already applied concertToWritten. */
  writtenKey: string
  /** 'treble' | 'bass', optionally with _8/_15/^8/^15. */
  clef: string
  /** octaveOffset + baseOctave as renderOctave() computes it. */
  renderOctave: number
  params?: Readonly<Record<string, string | boolean>>
  /**
   * The subtitle line, unescaped (subtitleLogic.ts chartSubtitle). Absent, the
   * preset label alone, as before #232.
   */
  subtitle?: string
  /**
   * The engraving date (engravingDate's result), written as `now = "..."` after
   * the page-number line (#232). Absent, no date line: the book spike and the
   * soak keep their wrapper as before.
   */
  engravedOn?: string
}

const SINGER_PRESET_PARAM = 'singerPreset'

/**
 * The page-number line (#1020, ruled 2026-11-22), before the Core include: app.py
 * WRAPPER_PAGE_NUMBERS_LINE. Eric's Include/paperdef.ily and chordsonly-paperdef.ily
 * read it since his 908da761 (2026-11-23): `print-page-number = #(if (defined?
 * 'printPageNumbers) printPageNumbers inBook)`. A single chart gets his top-corner
 * numbers on every page but the first, and a book keeps `inBook`. An Include set
 * from before that line ignores it and draws the chart as before.
 */
export const PAGE_NUMBERS_LINE = 'printPageNumbers = ##t'

/** The zone whose calendar day is the engraving date (app.py ENGRAVING_DATE_ZONE). */
const ENGRAVING_DATE_ZONE = 'America/Los_Angeles'

/**
 * The engraving date for an engrave at `at` (default now), as app.py
 * engraving_date: the calendar day in America/Los_Angeles, 'YYYY-MM-DD' (#232,
 * ruled 2026-11-22). The wrapper sets `now` to it; Eric's Include/utilities.ily
 * keeps it since his 0b356b62 (`now = #(if (defined? 'now) now "")`) and prints
 * it in his `\now " " \headerCopyright` slot. An older Include set resets `now`
 * to "" and the chart comes out as before. Both twins read the engravingDateCases
 * of tests/fixtures/chart-subtitle-cases.json.
 */
export function engravingDate(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ENGRAVING_DATE_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** app.py KNOWN_STRING_PARAMS: params emitted as quoted strings, not ##t/##f. */
export const KNOWN_STRING_PARAMS: ReadonlySet<string> = new Set([
  'lyricsLanguage',
  'alternateChords',
  'singerGender',
  'whatClef',
  SINGER_PRESET_PARAM,
])

/** 'treble_8' -> 'treble'; 'bass' -> 'bass'. */
export function baseClef(clef: string): string {
  return clef.split('_')[0].split('^')[0]
}

/** Escape for a LilyPond double-quoted string: only backslash and quote. */
export function escapeLyString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/** Per-song base octave applies to treble + standard charts only. */
export function renderOctave(
  octaveOffset: number,
  baseOctave: number,
  clef: string,
  source: 'standard' | 'custom',
): number {
  return baseClef(clef) !== 'bass' && source === 'standard' ? octaveOffset + baseOctave : octaveOffset
}

export function generateWrapperContent(input: WrapperInput): string {
  const { coreInclude, writtenKey, clef, params } = input
  const octave = input.renderOctave

  const bassKey = writtenKey.replace(/,+$/, '')

  let whatKey = baseClef(clef) === 'bass' ? `${writtenKey},` : writtenKey
  if (octave > 0) whatKey += "'".repeat(octave)
  else if (octave < 0) whatKey += ','.repeat(-octave)

  // Python `or`: an empty whatClef falls back to the clef.
  const whatClef = (params?.whatClef as string | undefined) || clef
  const singerPreset = params?.[SINGER_PRESET_PARAM]

  let paramLines = ''
  if (params) {
    for (const name of Object.keys(params).sort()) {
      if (name === 'whatClef' || name === SINGER_PRESET_PARAM) continue
      const value = params[name]
      if (KNOWN_STRING_PARAMS.has(name)) paramLines += `${name} = "${String(value)}"\n`
      else paramLines += `${name} = ${value ? '##t' : '##f'}\n`
    }
  }

  const subtitle = escapeLyString(input.subtitle ?? (singerPreset ? String(singerPreset) : ''))
  const dateLine = input.engravedOn !== undefined ? `now = "${escapeLyString(input.engravedOn)}"\n` : ''

  return `%% -*- Mode: LilyPond -*-

\\version "2.24.0"

\\include "english.ly"

subtitle = "${subtitle}"
whatKey = ${whatKey}
bassKey = ${bassKey}
whatClef = "${whatClef}"
${paramLines}${PAGE_NUMBERS_LINE}
${dateLine}
\\include "${coreInclude}"
`
}
