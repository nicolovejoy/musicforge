// Pure parts of the book spike page (#1014; frontend/engine/book-spike.html, shell bookSpikePage.ts):
// one LilyPond \book of N songs, written the way lilypond-data/Scripts/book_to_ly.py (lilybook.py until 2026-11-21) writes it, for
// timing two compiles of it in a tab. A spike: the songs are the soak's public-domain jobs in
// rotation. Pass two places its blank pages by that script's rule, from the page each song starts on
// in pass one's PDF and, for a three-page song, from the left or right start its Core asks for
// (bookPageStarts.ts). Pass two's PDF then gets its bookmarks, as the script adds them (bookOutline.ts).
import { addBookmarks, bookBookmarks, bookmarkTitle } from './bookOutline'
import { blankPagesBefore, bookFirstPageOrientation, bookStartPages } from './bookPageStarts'
import { concertToWritten } from './keyArithmetic'
import type { CompileInput } from './lilypondEngineLogic'
import type { SoakJob, SoakJobList } from './soakLogic'
import { errorText, jobAt } from './soakLogic'
import { PAGE_NUMBERS_LINE, generateWrapperContent, renderOctave } from './wrapperLogic'

/** The book is compiled from Generated/, so ../Core and ../Include resolve as they do for one chart. */
export const BOOK_FILE = 'Generated/book.ly'
export const DEFAULT_SONGS = 30
const MAX_SONGS = 200

/** book_to_ly.py's varnum: the index as six letters, digits 0 to 9 written a to j. 12 is songaaaabc. */
export function songVariable(index: number): string {
  const letters = String(index).padStart(6, '0').replace(/\d/g, (d) => String.fromCharCode(97 + Number(d)))
  return `song${letters}`
}

/**
 * A song's variables as the app's wrapper writes them, then its Core: everything after english.ly,
 * without the wrapper's single-chart page-number line (#1020). A book numbers its pages by `inBook`
 * alone, as book_to_ly.py writes it, so its source stays free of single-chart settings.
 */
function songBlock(job: SoakJob, index: number): string {
  const clef = 'treble'
  const wrapper = generateWrapperContent({
    coreInclude: `../Core/${job.core}`,
    writtenKey: concertToWritten(job.key, 'C'),
    clef,
    renderOctave: renderOctave(0, job.baseOctave, clef, 'standard'),
  })
  const variables = wrapper
    .slice(wrapper.indexOf('subtitle = '))
    .replace(`${PAGE_NUMBERS_LINE}\n`, '')
  return `${variables}\n${songVariable(index)} = \\bookpart { \\thisPart }\n`
}

/**
 * The book source. In book mode (`inBook`) each Core only defines `thisPart`, which is kept under
 * the song's own name and printed inside the one \book, after LilyPond's own table of contents.
 */
export function bookSource(title: string, songs: readonly SoakJob[], blankBefore: ReadonlySet<number>): string {
  const blocks = songs.map((job, index) => songBlock(job, index)).join('\n')
  const parts = songs
    .map((_, index) => {
      const blank = blankBefore.has(index) ? '  \\include "../Include/blank-page.ily"\n' : ''
      return `${blank}  \\bookpart { \\${songVariable(index)} }\n`
    })
    .join('')
  return `\\version "2.26.0"

\\include "english.ly"

inBook = ##t

thisPart = ##f

${blocks}
\\book {
  \\paper {
    \\include "../Include/toc-margins.ily"
    tocItemMarkup = \\tocItemWithDotsMarkup
    tocTitleMarkup = \\markup \\huge \\larger \\larger \\larger \\column {
      \\fill-line { \\null "${title.replace(/["\\]/g, '')}" \\null }
      \\hspace #1
    }
  }

  \\markuplist \\table-of-contents

${parts}}
`
}

/** The songs of an N-song book: the soak's jobs in rotation. */
export function bookSongs(list: SoakJobList, count: number): SoakJob[] {
  return Array.from({ length: count }, (_, index) => jobAt(list.jobs, index))
}

/** The book of `count` songs, with a blank page before each song index in `blankBefore` (none in pass one). */
export function bookCompileInput(
  list: SoakJobList,
  title: string,
  count: number,
  blankBefore: ReadonlySet<number>,
): CompileInput {
  const songs = bookSongs(list, count)
  const files: Record<string, string> = {}
  for (const [name, text] of Object.entries(list.includes)) files[`Include/${name}`] = text
  for (const job of songs) files[`Core/${job.core}`] = job.coreText
  return { source: bookSource(title, songs, blankBefore), files, filename: BOOK_FILE }
}

/** The count field: a whole number of songs from 1 up, else null. */
export function parseSongCount(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const count = Number(trimmed)
  return count >= 1 && count <= MAX_SONGS ? count : null
}

/** Pages in a PDF LilyPond wrote: the count of page objects. Null when none is found. */
export function pdfPageCount(pdf: Uint8Array): number | null {
  let text = ''
  for (let at = 0; at < pdf.length; at += 8192) text += String.fromCharCode(...pdf.subarray(at, at + 8192))
  const pages = text.match(/\/Type\s*\/Page(?![s\w])/g)
  return pages ? pages.length : null
}

export interface BookSpikeRow {
  pass: 1 | 2
  ms: number
  bytes: number | null
  pages: number | null
  ok: boolean
  error?: string
}

export interface BookPasses {
  rows: BookSpikeRow[]
  /** Pass one's start pages as bookStartPages reads them (the contents page first); null when not read. */
  starts: number[] | null
  /** The song indexes that got a blank page before them in pass two; null when pass two was not planned. */
  blankBefore: number[] | null
  /** The bookmarks added to pass two's PDF; with an error, none were and the PDF is as compiled. Null when not tried. */
  bookmarks: { added: number; error?: string } | null
}

/**
 * The two passes. Pass one compiles the book as written; the page each song starts on is read from
 * its PDF, the blank pages are placed by the rule, and pass two compiles the book with them. Pass
 * two is not run when pass one fails, and pass one fails when its PDF cannot be read or its contents
 * page does not link to one start per song. Pass two's PDF gets its bookmarks, `contentsTitle` and
 * then each song's title with " - " and the key it is engraved in (Eric's form, bookmarkTitle); when they cannot be added it is kept as compiled, and the pass is still
 * passed. A row is about the compile: its time and size leave the bookmarks out. `onRow` gets each
 * row with its PDF, when there is one, and the passes so far: the object this resolves to, filled as
 * the run goes, so that the page can copy pass one's results while pass two is still compiling.
 */
export async function runBookPasses(options: {
  list: SoakJobList
  title: string
  /** The first bookmark, on the contents page. */
  contentsTitle: string
  count: number
  compile: (input: CompileInput) => Promise<Uint8Array>
  /** A clock in milliseconds. */
  now: () => number
  onPass?: (pass: 1 | 2) => void
  onRow?: (row: BookSpikeRow, pdf: Uint8Array | null, running: BookPasses) => void
}): Promise<BookPasses> {
  const { list, title, contentsTitle, count, compile, now, onPass, onRow } = options
  const result: BookPasses = { rows: [], starts: null, blankBefore: null, bookmarks: null }
  const songs = bookSongs(list, count)
  // A three-page song's left or right start comes from its Core's text, never from its title.
  const orientations = songs.map((job) => bookFirstPageOrientation(job.coreText))
  for (const pass of [1, 2] as const) {
    onPass?.(pass)
    const started = now()
    let pdf: Uint8Array | null = null
    let row: BookSpikeRow
    try {
      pdf = await compile(bookCompileInput(list, title, count, new Set(result.blankBefore ?? [])))
      if (pass === 1) {
        const { starts, pageCount } = bookStartPages(pdf)
        result.starts = starts
        result.blankBefore = blankPagesBefore(starts, pageCount, orientations).blankBefore
      }
      row = { pass, ms: Math.round(now() - started), bytes: pdf.length, pages: pdfPageCount(pdf), ok: true }
    } catch (error) {
      const made = pdf ? { bytes: pdf.length, pages: pdfPageCount(pdf) } : { bytes: null, pages: null }
      row = { pass, ms: Math.round(now() - started), ...made, ok: false, error: errorText(error) }
    }
    if (pass === 2 && pdf && row.ok) {
      try {
        const bookmarks = bookBookmarks(pdf, contentsTitle, songs.map((song) => bookmarkTitle(song.title, song.key)))
        pdf = addBookmarks(pdf, bookmarks)
        result.bookmarks = { added: bookmarks.length }
      } catch (error) {
        result.bookmarks = { added: 0, error: errorText(error) }
      }
    }
    result.rows.push(row)
    onRow?.(row, pdf, result)
    if (!row.ok) break
  }
  return result
}

/** Where a run stands: body[data-spike] on the page, and `phase` in what Copy results writes. */
export type BookSpikePhase = 'idle' | 'running' | 'finished' | 'failed'

/**
 * The one PDF the page offers, decided when the run has ended and never before: pass one's PDF has
 * no blank pages, and offered next to a running pass two it was read as the finished book (#1044).
 * Pass two's when it was made; else pass one's, which the page labels as not the book; else none.
 */
export function pdfToOffer(passes: BookPasses): 1 | 2 | null {
  const made = (pass: 1 | 2) => passes.rows.find((row) => row.pass === pass)
  if (made(2)?.ok) return 2
  return made(1)?.bytes != null ? 1 : null
}

/**
 * What Copy results writes: the run, then the passes as far as they have got. `phase` is "running"
 * in a copy taken before the run ended, so one row and no pass two reads as early, not as a failure.
 */
export function bookSpikeJson(
  run: {
    build: string
    userAgent: string
    startedAt: string
    songs: number
    loadMs: number | null
    /** Which Cores were compiled (generatedFrom.lilypondDataCommit); null when the list was not fetched. */
    lilypondDataCommit: string | null
    phase: BookSpikePhase
  },
  passes: BookPasses,
): string {
  return JSON.stringify({ ...run, ...passes }, null, 1)
}
