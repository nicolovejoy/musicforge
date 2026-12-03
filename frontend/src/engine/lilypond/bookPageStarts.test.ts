import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { blankPagesBefore, bookFirstPageOrientation, bookStartPages, type FirstPageOrientation } from './bookPageStarts'
import {
  DJANGO_CORE_HEAD,
  FEVER_CORE_HEAD,
  IRENE_CORE_HEAD,
  bookPdf,
  linkTo as link,
  pageLeaf as leaf,
  pdfBytes as bytes,
  tinyPdf,
} from './bookPdfTestHelpers'
import { pdfPageCount } from './bookSpikeLogic'

/** The engine's own pass one PDF of a six-song book; __fixtures__/README.md says how it was made. */
const FIXTURE_SONGS = 6
const fixture = () =>
  new Uint8Array(readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/book-pass-one-6-songs.pdf')))

describe('bookStartPages on the engine fixture', () => {
  const { starts, pageCount } = bookStartPages(fixture())

  it('finds the contents page and one start per song, strictly rising', () => {
    expect(starts).toHaveLength(FIXTURE_SONGS + 1)
    expect(starts[0]).toBe(1)
    for (let index = 1; index < starts.length; index += 1) expect(starts[index]).toBeGreaterThan(starts[index - 1])
  })

  it('counts the pages as pdfPageCount does', () => {
    expect(pageCount).toBe(pdfPageCount(fixture()))
  })

  it('reads what pypdf reads from the same bytes (the script\'s extract_start_pages, run 2026-11-21)', () => {
    // Songs 3 and 6 (Jesusita en Chihuahua, More Than You Know) are two pages long.
    expect(starts).toEqual([1, 2, 3, 4, 6, 7, 8])
    expect(pageCount).toBe(9)
  })
})

describe('bookStartPages on hand-built PDFs', () => {
  it('gives [1] for a PDF with no links', () => {
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R ] /Count 2 >>',
      3: leaf(),
      4: leaf(),
    })
    expect(bookStartPages(pdf)).toEqual({ starts: [1], pageCount: 2 })
  })

  it('throws an error that says so when the bytes are not a PDF', () => {
    expect(() => bookStartPages(bytes('nothing here'))).toThrow(/not a PDF/i)
    expect(() => bookStartPages(new Uint8Array())).toThrow(/not a PDF/i)
  })

  it('appends a page each time the destination differs from the last one seen', () => {
    // Cairo writes two links per contents line (the title and the page number): the pair counts once.
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R 5 0 R 6 0 R ] /Count 4 >>',
      3: leaf('/Annots [ 10 0 R 11 0 R 12 0 R 13 0 R ] '),
      4: leaf(),
      5: leaf(),
      6: leaf(),
      10: link(4),
      11: link(4),
      12: link(6),
      13: link(6),
    })
    expect(bookStartPages(pdf)).toEqual({ starts: [1, 2, 4], pageCount: 4 })
  })

  it('reads the helper book the spike logic tests use', () => {
    expect(bookStartPages(bookPdf([1, 2, 1]))).toEqual({ starts: [1, 2, 3, 5], pageCount: 5 })
  })

  it('reads the links of every page of a contents that runs to two pages', () => {
    // Pages 1 and 2 are the contents; the first links to page 3, the second to page 4.
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R 5 0 R 6 0 R ] /Count 4 >>',
      3: leaf('/Annots [ 10 0 R ] '),
      4: leaf('/Annots [ 11 0 R ] '),
      5: leaf(),
      6: leaf(),
      10: link(5),
      11: link(6),
    })
    expect(bookStartPages(pdf)).toEqual({ starts: [1, 3, 4], pageCount: 4 })
  })

  it('walks a nested page tree in order and follows /Annots held as its own object', () => {
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 7 0 R ] /Count 3 >>',
      3: '<< /Type /Pages /Parent 2 0 R /Kids [ 4 0 R 5 0 R ] /Count 2 >>',
      4: leaf('/Annots 9 0 R '),
      5: leaf(),
      7: leaf(),
      9: '[ 10 0 R 11 0 R ]',
      10: link(5),
      11: link(7),
    })
    expect(bookStartPages(pdf)).toEqual({ starts: [1, 2, 3], pageCount: 3 })
  })

  it('skips annotations that are not links, and links with no /Dest, as the script does', () => {
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R 5 0 R ] /Count 3 >>',
      3: leaf('/Annots [ 10 0 R 11 0 R 12 0 R ] '),
      4: leaf(),
      5: leaf(),
      10: '<< /Type /Annot /Subtype /Text /Contents (a note \\) with (parens)) /Dest [4 0 R /Fit] >>',
      11: '<< /Type /Annot /Subtype /Link /A << /S /URI /URI (https://example.org/a>>b) >> >>',
      12: link(5),
    })
    expect(bookStartPages(pdf)).toEqual({ starts: [1, 3], pageCount: 3 })
  })

  it('does not count a link back to the first page before any other link, as the script does not', () => {
    // pg_num starts at 0 in extract_start_pages, so a first link to page 1 adds nothing.
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R ] /Count 2 >>',
      3: leaf('/Annots [ 10 0 R 11 0 R ] '),
      4: leaf(),
      10: link(3),
      11: link(4),
    })
    expect(bookStartPages(pdf).starts).toEqual([1, 2])
  })

  it('throws when a link points at something that is not a page of the document', () => {
    const pdf = tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R ] /Count 1 >>',
      3: leaf('/Annots [ 10 0 R ] '),
      10: link(1),
    })
    expect(() => bookStartPages(pdf)).toThrow(/not a page/i)
  })

  it('throws, and says why, when the cross-reference table is a stream', () => {
    const text = '%PDF-1.5\n1 0 obj\n<< /Type /XRef /Size 2 /Root 2 0 R /Length 0 >>\nstream\n\nendstream\nendobj\nstartxref\n9\n%%EOF\n'
    expect(() => bookStartPages(bytes(text))).toThrow(/cross-reference/i)
  })
})

describe('bookFirstPageOrientation', () => {
  it('reads "verso" and "recto" from a real Core', () => {
    expect(bookFirstPageOrientation(FEVER_CORE_HEAD)).toBe('verso')
    expect(bookFirstPageOrientation(DJANGO_CORE_HEAD)).toBe('recto')
  })

  it('gives null for a Core that does not set the variable', () => {
    expect(bookFirstPageOrientation(IRENE_CORE_HEAD)).toBeNull()
    expect(bookFirstPageOrientation('')).toBeNull()
  })

  it('reads the line whatever its white space and line ends', () => {
    expect(bookFirstPageOrientation('a = 1\n  bookFirstPageOrientation="recto"\n')).toBe('recto')
    expect(bookFirstPageOrientation('a = 1\r\n\tbookFirstPageOrientation  =\t"verso"  \r\nb = 2\r\n')).toBe('verso')
    expect(bookFirstPageOrientation('bookFirstPageOrientation = "verso" % ends on a lyrics page')).toBe('verso')
  })

  it('does not read a line that is commented out', () => {
    expect(bookFirstPageOrientation('% bookFirstPageOrientation = "verso"\n')).toBeNull()
    expect(bookFirstPageOrientation('  %% bookFirstPageOrientation = "recto"\n')).toBeNull()
    expect(bookFirstPageOrientation('%{\nbookFirstPageOrientation = "recto"\n%}\nheaderTitle = "x"\n')).toBeNull()
    // The comment ends, and a live line follows it.
    expect(bookFirstPageOrientation('%{ old\nbookFirstPageOrientation = "recto"\n%}\nbookFirstPageOrientation = "verso"\n')).toBe('verso')
  })

  it('gives null for any other value, and for another variable that ends in the name', () => {
    expect(bookFirstPageOrientation('bookFirstPageOrientation = "either"\n')).toBeNull()
    expect(bookFirstPageOrientation('bookFirstPageOrientation = ##f\n')).toBeNull()
    expect(bookFirstPageOrientation('bookFirstPageOrientation = "Verso"\n')).toBeNull()
    expect(bookFirstPageOrientation('myBookFirstPageOrientation = "verso"\n')).toBeNull()
    expect(bookFirstPageOrientation('headerTitle = "bookFirstPageOrientation = "verso""\n')).toBeNull()
  })

  it('takes the last assignment, as LilyPond does', () => {
    expect(bookFirstPageOrientation('bookFirstPageOrientation = "recto"\nbookFirstPageOrientation = "verso"\n')).toBe('verso')
    expect(bookFirstPageOrientation('bookFirstPageOrientation = "recto"\nbookFirstPageOrientation = "either"\n')).toBeNull()
  })
})

describe('blankPagesBefore', () => {
  // In every case starts[0] is the contents page; song i starts on starts[i + 1]. A song's length is
  // the next start minus its own, the last song's (pageCount + 1) minus its own. mod2 is
  // (start + blank pages placed so far) % 2; the adjusted start counts the song's own blank page.
  // The third argument is each song's orientation as its Core gives it, null when it gives none.
  const plain = (count: number): null[] => Array.from({ length: count }, () => null)
  const verso: FirstPageOrientation = 'verso'
  const recto: FirstPageOrientation = 'recto'

  it('places none when every song is one page long', () => {
    // lengths 3-2=1, 4-3=1, 5-4=1: no rule applies. Adjusted = starts.
    expect(blankPagesBefore([1, 2, 3, 4], 4, plain(3))).toEqual({ blankBefore: [], adjustedStarts: [2, 3, 4] })
  })

  it('places one before a two-page song on an odd page, and every later start moves by one', () => {
    // song 0: start 2, length 1.  song 1: start 3, length 5-3=2, mod2 (3+0)%2=1: blank, adjusted 3+1=4.
    // song 2: start 5, length 6-5=1, adjusted 5+1=6.  song 3: start 6, length 7-6=1, adjusted 7.
    expect(blankPagesBefore([1, 2, 3, 5, 6], 6, plain(4))).toEqual({ blankBefore: [1], adjustedStarts: [2, 4, 6, 7] })
  })

  it('places none before a two-page song on an even page', () => {
    // song 0: start 2, length 4-2=2, mod2 (2+0)%2=0: none.  song 1: start 4, length 5-4=1.
    expect(blankPagesBefore([1, 2, 4], 4, plain(2))).toEqual({ blankBefore: [], adjustedStarts: [2, 4] })
  })

  it('handles two two-page songs in a row: the first blank page puts the second on an even page', () => {
    // song 0: start 2, length 1.  song 1: start 3, length 2, mod2 (3+0)%2=1: blank, adjusted 4.
    // song 2: start 5, length 7-5=2, mod2 (5+1)%2=0: none, adjusted 6.  song 3: start 7, length 8-7=1, adjusted 8.
    expect(blankPagesBefore([1, 2, 3, 5, 7], 7, plain(4))).toEqual({ blankBefore: [1], adjustedStarts: [2, 4, 6, 8] })
  })

  it('counts every blank page so far in the parity of a later song', () => {
    // song 0: start 2, length 1.  song 1: start 3, length 2, mod2 1: blank (1 so far), adjusted 4.
    // song 2: start 5, length 1, adjusted 6.  song 3: start 6, length 8-6=2, mod2 (6+1)%2=1: blank (2), adjusted 8.
    // song 4: start 8, length 9-8=1, adjusted 8+2=10.
    expect(blankPagesBefore([1, 2, 3, 5, 6, 8], 8, plain(5))).toEqual({
      blankBefore: [1, 3],
      adjustedStarts: [2, 4, 6, 8, 10],
    })
  })

  it('places one before a three-page "verso" song on an odd start, none on an even start', () => {
    // song 1: start 3, length 6-3=3, verso, mod2 (3+0)%2=1: blank, adjusted 4.
    expect(blankPagesBefore([1, 2, 3], 5, [null, verso])).toEqual({ blankBefore: [1], adjustedStarts: [2, 4] })
    // song 0: start 2, length 5-2=3, verso, mod2 0: none.
    expect(blankPagesBefore([1, 2], 4, [verso])).toEqual({ blankBefore: [], adjustedStarts: [2] })
  })

  it('places one before a three-page "recto" song on an even start, none on an odd start', () => {
    // song 0: start 2, length 5-2=3, recto, mod2 (2+0)%2=0: blank, adjusted 3.
    expect(blankPagesBefore([1, 2], 4, [recto])).toEqual({ blankBefore: [0], adjustedStarts: [3] })
    // song 1: start 3, length 6-3=3, recto, mod2 1: none.
    expect(blankPagesBefore([1, 2, 3], 5, [null, recto])).toEqual({ blankBefore: [], adjustedStarts: [2, 3] })
  })

  it('counts an earlier blank page in a three-page song\'s parity', () => {
    // song 0: start 2, length 1.  song 1: start 3, length 2, mod2 1: blank (1), adjusted 4.
    // song 2: start 5, length 8-5=3, recto, mod2 (5+1)%2=0: blank (2), adjusted 7.
    expect(blankPagesBefore([1, 2, 3, 5], 7, [null, null, recto])).toEqual({
      blankBefore: [1, 2],
      adjustedStarts: [2, 4, 7],
    })
  })

  it('places none before a three-page song whose Core gives no orientation, whatever the page', () => {
    // start 2, length 5-2=3, mod2 0.
    expect(blankPagesBefore([1, 2], 4, [null]).blankBefore).toEqual([])
    // start 3 (a two-page contents), length 6-3=3, mod2 1.
    expect(blankPagesBefore([1, 3], 5, [null]).blankBefore).toEqual([])
  })

  it('does not read the orientation of a song that is not three pages long', () => {
    // song 0: start 3, length 7-3=4, mod2 1: no rule for four pages.
    expect(blankPagesBefore([1, 3], 6, [verso])).toEqual({ blankBefore: [], adjustedStarts: [3] })
    // song 0: start 2, length 3-2=1, recto, mod2 0: no rule for one page.
    expect(blankPagesBefore([1, 2], 2, [recto])).toEqual({ blankBefore: [], adjustedStarts: [2] })
    // song 0: start 2, length 4-2=2, recto, mod2 0: the two-page rule alone decides, and it says none.
    expect(blankPagesBefore([1, 2], 3, [recto])).toEqual({ blankBefore: [], adjustedStarts: [2] })
    // song 0: start 3, length 5-3=2, recto, mod2 1: the two-page rule says blank.
    expect(blankPagesBefore([1, 3], 4, [recto])).toEqual({ blankBefore: [0], adjustedStarts: [4] })
  })

  it('takes the last song\'s length from the page count', () => {
    // song 1: start 3, length (4+1)-3=2, mod2 1: blank.
    expect(blankPagesBefore([1, 2, 3], 4, plain(2))).toEqual({ blankBefore: [1], adjustedStarts: [2, 4] })
    // The same starts in a three-page PDF: length (3+1)-3=1: none.
    expect(blankPagesBefore([1, 2, 3], 3, plain(2))).toEqual({ blankBefore: [], adjustedStarts: [2, 3] })
  })

  it('gives nothing for a book with no songs', () => {
    expect(blankPagesBefore([1], 1, [])).toEqual({ blankBefore: [], adjustedStarts: [] })
  })

  it('throws when the starts do not hold one page per song', () => {
    expect(() => blankPagesBefore([1, 2], 3, plain(2))).toThrow(/2 songs/)
  })
})
