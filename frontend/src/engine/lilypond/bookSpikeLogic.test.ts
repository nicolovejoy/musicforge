import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { DJANGO_CORE_HEAD, FEVER_CORE_HEAD, IRENE_CORE_HEAD, bookPdf, pdfBytes } from './bookPdfTestHelpers'
import { addBookmarks, bookBookmarks } from './bookOutline'
import { BOOK_SPIKE_COPY } from './bookSpikeCopy'
import {
  BOOK_FILE,
  bookCompileInput,
  bookSource,
  bookSpikeJson,
  parseSongCount,
  pdfPageCount,
  pdfToOffer,
  runBookPasses,
  songVariable,
  type BookPasses,
} from './bookSpikeLogic'
import type { CompileInput } from './lilypondEngineLogic'
import type { SoakJob, SoakJobList } from './soakLogic'

const job = (n: number): SoakJob => ({
  title: `Song ${n}`, chartId: `neonscribe/song-${n}`, core: `song-${n}.ly`, key: 'ef', baseOctave: 0, coreText: `% core ${n}`,
})
const list: SoakJobList = {
  generatedFrom: { catalogPublicStandard: 2, lilypondDataCommit: 'abc', catalogBuiltAt: '2026-11-15T18:34:25', rule: 'test' },
  includes: { 'refrainonly.ily': '% shape', 'blank-page.ily': '% blank' },
  jobs: [job(1), job(2)],
}

describe('songVariable', () => {
  it('writes the index as six letters, as the script does', () => {
    expect(songVariable(0)).toBe('songaaaaaa')
    expect(songVariable(12)).toBe('songaaaabc')
  })
})

describe('bookSource', () => {
  const source = bookSource('My "Book"', [job(1), job(2)], new Set([1]))

  it('turns book mode on before any Core is included', () => {
    expect(source.indexOf('inBook = ##t')).toBeGreaterThan(-1)
    expect(source.indexOf('inBook = ##t')).toBeLessThan(source.indexOf('\\include "../Core/song-1.ly"'))
  })

  it('gives each song its variables, its Core and its own bookpart name', () => {
    expect(source).toContain('whatKey = ef\nbassKey = ef\nwhatClef = "treble"\n\n\\include "../Core/song-1.ly"\n\nsongaaaaaa = \\bookpart { \\thisPart }')
    expect(source).toContain('songaaaaab = \\bookpart { \\thisPart }')
  })

  it("leaves out the wrapper's single-chart page-number line: a book numbers by inBook alone (#1020)", () => {
    expect(source).not.toContain('printPageNumbers')
    expect(source.match(/inBook = ##t/g)).toHaveLength(1)
  })

  it('prints the contents, then the songs in order, with a blank page where asked', () => {
    const toc = source.indexOf('\\markuplist \\table-of-contents')
    const first = source.indexOf('\\bookpart { \\songaaaaaa }')
    const blank = source.indexOf('\\include "../Include/blank-page.ily"')
    const second = source.indexOf('\\bookpart { \\songaaaaab }')
    expect(toc).toBeGreaterThan(-1)
    expect([toc, first, blank, second]).toEqual([toc, first, blank, second].slice().sort((a, b) => a - b))
  })

  it('keeps quotes out of the title string', () => {
    expect(source).toContain('\\fill-line { \\null "My Book" \\null }')
  })
})

describe('bookCompileInput', () => {
  it('rotates the jobs and carries each Core once, with every include', () => {
    const input = bookCompileInput(list, 'Book', 3, new Set())
    expect(input.filename).toBe(BOOK_FILE)
    expect(Object.keys(input.files ?? {}).sort()).toEqual(
      ['Core/song-1.ly', 'Core/song-2.ly', 'Include/blank-page.ily', 'Include/refrainonly.ily'],
    )
    expect(input.source).toContain('songaaaaac = \\bookpart { \\thisPart }')
    expect(input.source).not.toContain('blank-page.ily')
  })

  it('puts a blank page before the songs it is given', () => {
    const { source } = bookCompileInput(list, 'Book', 3, new Set([2]))
    expect(source.match(/blank-page\.ily/g)).toHaveLength(1)
    expect(source.indexOf('blank-page.ily')).toBeGreaterThan(source.indexOf('\\bookpart { \\songaaaaab }'))
    expect(source.indexOf('blank-page.ily')).toBeLessThan(source.indexOf('\\bookpart { \\songaaaaac }'))
  })
})

describe('runBookPasses', () => {
  const blankCount = (input: CompileInput) => (input.source.match(/blank-page\.ily/g) ?? []).length
  /** A clock that moves 10 ms each time it is read. */
  const clock = () => {
    let at = 0
    return () => (at += 10)
  }

  it('places pass two\'s blank pages by the rule, from the starts read out of the pass one PDF', async () => {
    // Songs of 1, 2, 1 and 2 pages: starts [1, 2, 3, 5, 6], 7 pages. Song 1 starts on page 3 (odd): a
    // blank page. Song 3 starts on 6, and 6 + 1 blank page is odd: a second one.
    const passOne = bookPdf([1, 2, 1, 2])
    const passTwo = bookPdf([1, 3, 1, 3])
    const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>()
    compile.mockResolvedValueOnce(passOne).mockResolvedValueOnce(passTwo)
    const seen: [number, boolean][] = []
    const result = await runBookPasses({
      list, title: 'Book', contentsTitle: 'Contents', count: 4, compile, now: clock(),
      onRow: (row, pdf) => seen.push([row.pass, pdf !== null]),
    })
    expect(compile).toHaveBeenCalledTimes(2)
    expect(blankCount(compile.mock.calls[0][0])).toBe(0)
    const second = compile.mock.calls[1][0].source
    expect(blankCount(compile.mock.calls[1][0])).toBe(2)
    for (const variable of ['songaaaaab', 'songaaaaad']) {
      expect(second).toContain(`\\include "../Include/blank-page.ily"\n  \\bookpart { \\${variable} }`)
    }
    expect(result.starts).toEqual([1, 2, 3, 5, 6])
    expect(result.blankBefore).toEqual([1, 3])
    expect(result.rows).toEqual([
      { pass: 1, ms: 10, bytes: passOne.length, pages: 7, ok: true },
      { pass: 2, ms: 10, bytes: passTwo.length, pages: 9, ok: true },
    ])
    expect(seen).toEqual([[1, true], [2, true]])
  })

  describe('a three-page song', () => {
    const song = (title: string, coreText: string, n: number): SoakJob => ({ ...job(n), title, coreText })
    const run = async (jobs: SoakJob[], lengths: number[]) => {
      const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>(async () => bookPdf(lengths))
      const result = await runBookPasses({ list: { ...list, jobs }, title: 'Book', contentsTitle: 'Contents', count: jobs.length, compile, now: clock() })
      return { result, passTwo: compile.mock.calls[1] }
    }

    it('gets a blank page on an odd start when its Core says verso, whatever its title', async () => {
      // Songs of 1 and 3 pages: starts [1, 2, 3], 5 pages. Song 1 starts on page 3 (odd), verso: blank.
      const { result, passTwo } = await run([song('Plain', IRENE_CORE_HEAD, 1), song('On No List', FEVER_CORE_HEAD, 2)], [1, 3])
      expect(result.starts).toEqual([1, 2, 3])
      expect(result.blankBefore).toEqual([1])
      expect(passTwo[0].source).toContain('\\include "../Include/blank-page.ily"\n  \\bookpart { \\songaaaaab }')
    })

    it('gets none on an even start when its Core says verso', async () => {
      // One song of 3 pages: starts [1, 2], 4 pages. It starts on page 2 (even), verso: none.
      const { result } = await run([song('On No List', FEVER_CORE_HEAD, 1)], [3])
      expect(result.blankBefore).toEqual([])
    })

    it('gets a blank page on an even start when its Core says recto, whatever its title', async () => {
      // One song of 3 pages: starts [1, 2], 4 pages. It starts on page 2 (even), recto: blank.
      const { result, passTwo } = await run([song('On No List', DJANGO_CORE_HEAD, 1)], [3])
      expect(result.starts).toEqual([1, 2])
      expect(result.blankBefore).toEqual([0])
      expect(blankCount(passTwo[0])).toBe(1)
    })

    it('gets none on an odd start when its Core says recto', async () => {
      // Songs of 1 and 3 pages: song 1 starts on page 3 (odd), recto: none.
      const { result } = await run([song('Plain', IRENE_CORE_HEAD, 1), song('On No List', DJANGO_CORE_HEAD, 2)], [1, 3])
      expect(result.blankBefore).toEqual([])
    })

    it('gets none when its Core gives no orientation, even under a title the old lists held', async () => {
      // "Django" was on the recto list and "Fever" on the verso list. Songs of 3 and 3 pages: starts
      // [1, 2, 5], 7 pages. Django starts on 2 (even) and Fever on 5 (odd): each got a blank page by
      // its title. Neither Core here sets the variable, so neither gets one.
      const { result, passTwo } = await run([song('Django', IRENE_CORE_HEAD, 1), song('Fever', IRENE_CORE_HEAD, 2)], [3, 3])
      expect(result.starts).toEqual([1, 2, 5])
      expect(result.blankBefore).toEqual([])
      expect(blankCount(passTwo[0])).toBe(0)
    })

    it('reads each song\'s own Core when the jobs repeat in rotation', async () => {
      // Two jobs, four songs: verso, recto, verso, recto, each 3 pages: starts [1, 2, 5, 8, 11], 13 pages.
      // Song 0: start 2, verso, even: none.  Song 1: start 5, recto, odd: none.
      // Song 2: start 8, verso, even: none.  Song 3: start 11, recto, odd: none.
      const jobs = [song('A', FEVER_CORE_HEAD, 1), song('B', DJANGO_CORE_HEAD, 2)]
      const compile = vi.fn(async () => bookPdf([3, 3, 3, 3]))
      const none = await runBookPasses({ list: { ...list, jobs }, title: 'Book', contentsTitle: 'Contents', count: 4, compile, now: clock() })
      expect(none.blankBefore).toEqual([])
      // The same book with the jobs the other way round: recto, verso, recto, verso.
      // Song 0: start 2, recto, even: blank (1).  Song 1: start 5, 5+1 even, verso: none.
      // Song 2: start 8, 8+1 odd, recto: none.  Song 3: start 11, 11+1 even, verso: none.
      const turned = await runBookPasses({ list: { ...list, jobs: [jobs[1], jobs[0]] }, title: 'Book', contentsTitle: 'Contents', count: 4, compile, now: clock() })
      expect(turned.blankBefore).toEqual([0])
    })
  })

  it('reads the engine\'s own pass one PDF', async () => {
    const fixture = new Uint8Array(
      readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/book-pass-one-6-songs.pdf')),
    )
    const compile = vi.fn(async () => fixture)
    const result = await runBookPasses({ list, title: 'Book', contentsTitle: 'Contents', count: 6, compile, now: clock() })
    // Its two-page songs start on pages 4 and 8, both left-hand pages: no blank page.
    expect(result.starts).toEqual([1, 2, 3, 4, 6, 7, 8])
    expect(result.blankBefore).toEqual([])
    expect(compile).toHaveBeenCalledTimes(2)
  })

  describe('the bookmarks', () => {
    const fixture = () =>
      new Uint8Array(readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/book-pass-one-6-songs.pdf')))
    /** The PDF each pass handed to onRow: what the page offers. */
    const run = async (compiled: Uint8Array[], count: number) => {
      const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>()
      for (const pdf of compiled) compile.mockResolvedValueOnce(pdf)
      const handed: (Uint8Array | null)[] = []
      const result = await runBookPasses({
        list, title: 'Book', contentsTitle: 'Contents', count, compile, now: clock(),
        onRow: (_row, pdf) => handed.push(pdf),
      })
      return { result, handed }
    }

    it('go into pass two\'s PDF only, one for the contents and one per song in order', async () => {
      const { result, handed } = await run([fixture(), fixture()], 6)
      expect(handed[0]?.length).toBe(fixture().length)
      // Each title ends with the key the song is engraved in ('ef' for these jobs); the contents has none.
      const titles = ['Song 1 - Eb', 'Song 2 - Eb', 'Song 1 - Eb', 'Song 2 - Eb', 'Song 1 - Eb', 'Song 2 - Eb']
      const expected = addBookmarks(fixture(), bookBookmarks(fixture(), 'Contents', titles))
      expect(Buffer.compare(handed[1] ?? new Uint8Array(), expected)).toBe(0)
      expect(result.bookmarks).toEqual({ added: 7 })
      // The row is the compile: its size is the PDF as compiled.
      expect(result.rows[1]).toMatchObject({ ok: true, bytes: fixture().length })
    })

    it('keep the plain title of a song whose key is not known, and give the contents none', async () => {
      const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>(async () => fixture())
      const jobs = [{ ...job(1), key: 'dm' }, { ...job(2), key: '' }]
      const handed: (Uint8Array | null)[] = []
      await runBookPasses({ list: { ...list, jobs }, title: 'Book', contentsTitle: 'Contents', count: 6, compile, now: clock(), onRow: (_row, pdf) => handed.push(pdf) })
      const titles = ['Song 1 - Dm', 'Song 2', 'Song 1 - Dm', 'Song 2', 'Song 1 - Dm', 'Song 2']
      const expected = addBookmarks(fixture(), bookBookmarks(fixture(), 'Contents', titles))
      expect(Buffer.compare(handed[1] ?? new Uint8Array(), expected)).toBe(0)
    })

    it('go on the pages the songs start on in pass two, not in pass one', async () => {
      // Pass two here has no outline to write to, so the pages are checked in bookOutline.test.ts; this
      // holds that the PDF read is pass two's: pass one has 2 song starts and pass two has 1.
      const { result } = await run([bookPdf([1, 1]), bookPdf([2])], 2)
      expect(result.bookmarks).toEqual({ added: 0, error: expect.stringMatching(/links to 1 song starts/) })
    })

    it('leave pass two passed, and its PDF as compiled, when they cannot be added', async () => {
      const compiled = bookPdf([1, 1]) // no outline
      const { result, handed } = await run([bookPdf([1, 1]), compiled], 2)
      expect(handed[1]).toBe(compiled)
      expect(result.rows[1].ok).toBe(true)
      expect(pdfToOffer(result)).toBe(2)
      expect(result.bookmarks).toEqual({ added: 0, error: expect.stringMatching(/no outline/) })
    })

    it('are not tried when pass two makes no PDF', async () => {
      const { result } = await run([bookPdf([1, 1])], 2) // the second compile gives undefined: a throw
      expect(result.rows[1].ok).toBe(false)
      expect(result.bookmarks).toBeNull()
    })
  })

  it('does not run pass two when pass one fails', async () => {
    const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>().mockRejectedValue(new Error('boom'))
    const starting: number[] = []
    const result = await runBookPasses({ list, title: 'Book', contentsTitle: 'Contents', count: 3, compile, now: clock(), onPass: (pass) => starting.push(pass) })
    expect(compile).toHaveBeenCalledTimes(1)
    expect(starting).toEqual([1])
    expect(result.rows).toEqual([{ pass: 1, ms: 10, bytes: null, pages: null, ok: false, error: 'boom' }])
    expect(result.starts).toBeNull()
    expect(result.blankBefore).toBeNull()
  })

  it('fails pass one, keeps its PDF and does not run pass two when the starts cannot be read', async () => {
    const notPdf = pdfBytes('nothing here')
    const compile = vi.fn(async () => notPdf)
    const kept: (Uint8Array | null)[] = []
    const result = await runBookPasses({ list, title: 'Book', contentsTitle: 'Contents', count: 3, compile, now: clock(), onRow: (_, pdf) => kept.push(pdf) })
    expect(compile).toHaveBeenCalledTimes(1)
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ pass: 1, ok: false, bytes: notPdf.length })
    expect(result.rows[0].error).toMatch(/not a PDF/i)
    expect(kept).toEqual([notPdf])
    expect(result.starts).toBeNull()
  })

  it('fails pass one when the contents page does not link to one start per song', async () => {
    const compile = vi.fn(async () => bookPdf([1, 1]))
    const result = await runBookPasses({ list, title: 'Book', contentsTitle: 'Contents', count: 3, compile, now: clock() })
    expect(compile).toHaveBeenCalledTimes(1)
    expect(result.rows[0].ok).toBe(false)
    expect(result.rows[0].error).toMatch(/3 songs/)
    // The starts were read, so the copied JSON still shows them.
    expect(result.starts).toEqual([1, 2, 3])
    expect(result.blankBefore).toBeNull()
  })
})

describe('the finished line', () => {
  it('says when pass two was not run', () => {
    expect(BOOK_SPIKE_COPY.finished(0, 2)).toBe('Finished. Both passes made a PDF.')
    expect(BOOK_SPIKE_COPY.finished(1, 2)).toBe('Finished with 1 failed.')
    expect(BOOK_SPIKE_COPY.finished(1, 1)).toBe('Finished with 1 failed. Pass two was not run.')
  })

  it('says when the bookmarks could not be added, and that the PDF is still the book', () => {
    const line = BOOK_SPIKE_COPY.noBookmarks('why')
    expect(line).toBe('The bookmarks could not be added (why). The PDF is the book as compiled.')
  })
})

describe('what Copy results writes', () => {
  const meta = { build: 'b', userAgent: 'ua', startedAt: 't', songs: 6, loadMs: 1, lilypondDataCommit: 'db6de6ff', phase: 'finished' as const }

  it('carries the run with the Cores\' commit, the rows, the starts, the blank-page indexes and what came of the bookmarks', () => {
    const passes = { rows: [], starts: [1, 2, 3], blankBefore: [1], bookmarks: { added: 0, error: 'why' } }
    const json = JSON.parse(bookSpikeJson(meta, passes))
    expect(json).toEqual({ ...meta, ...passes })
    expect(json.lilypondDataCommit).toBe('db6de6ff')
  })

  it('holds pass one\'s row and starts while pass two is still compiling', async () => {
    const fixture = new Uint8Array(
      readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/book-pass-one-6-songs.pdf')),
    )
    const compile = vi.fn<(input: CompileInput) => Promise<Uint8Array>>()
    compile.mockResolvedValueOnce(fixture).mockReturnValueOnce(new Promise(() => {})) // pass two never ends
    // What the page shell does: it keeps the running passes each row hands it, and Copy writes them.
    let held: BookPasses = { rows: [], starts: null, blankBefore: null, bookmarks: null }
    const firstRow = new Promise<void>((done) => {
      void runBookPasses({
        list, title: 'Book', contentsTitle: 'Contents', count: 6, compile, now: () => 0,
        onRow: (_row, _pdf, running) => {
          held = running
          done()
        },
      })
    })
    await firstRow
    const json = JSON.parse(bookSpikeJson({ ...meta, phase: 'running' }, held))
    expect(json.phase).toBe('running') // one row and no pass two reads as early, not as a failure (#1044)
    expect(pdfToOffer(held)).toBe(1) // which is why the page asks only once the run has ended
    expect(json.rows).toHaveLength(1)
    expect(json.rows[0]).toMatchObject({ pass: 1, ok: true, pages: 9 })
    expect(json.starts).toEqual([1, 2, 3, 4, 6, 7, 8])
    expect(json.blankBefore).toEqual([])
  })
})

describe('the PDF the page offers when the run has ended', () => {
  const row = (pass: 1 | 2, ok: boolean, bytes: number | null = 10) => ({ pass, ms: 1, bytes, pages: 3, ok })
  const passes = (...rows: BookPasses['rows']): BookPasses => ({ rows, starts: null, blankBefore: null, bookmarks: null })

  it('is pass two\'s, the book, when both passes made one', () => {
    expect(pdfToOffer(passes(row(1, true), row(2, true)))).toBe(2)
  })

  it('is pass one\'s when pass two failed', () => {
    expect(pdfToOffer(passes(row(1, true), row(2, false, null)))).toBe(1)
  })

  it('is pass one\'s when pass one made a PDF whose starts could not be read', () => {
    expect(pdfToOffer(passes(row(1, false)))).toBe(1)
  })

  it('is none when pass one made no PDF, and none before any row', () => {
    expect(pdfToOffer(passes(row(1, false, null)))).toBeNull()
    expect(pdfToOffer(passes())).toBeNull()
  })

  it('labels pass one\'s PDF as not the book', () => {
    expect(BOOK_SPIKE_COPY.openBook).toBe('Open the book PDF')
    expect(BOOK_SPIKE_COPY.openPassOne).toContain('not the finished book')
  })
})

describe('parseSongCount', () => {
  it('takes a whole number from 1 to 200', () => {
    expect(parseSongCount(' 30 ')).toBe(30)
    expect(parseSongCount('0')).toBeNull()
    expect(parseSongCount('201')).toBeNull()
    expect(parseSongCount('3.5')).toBeNull()
  })
})

describe('pdfPageCount', () => {
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))
  it('counts page objects and not the page tree', () => {
    expect(pdfPageCount(bytes('<< /Type /Pages /Count 2 >> << /Type /Page >> <</Type/Page/Parent 1 0 R>>'))).toBe(2)
    expect(pdfPageCount(bytes('nothing here'))).toBeNull()
  })
})
