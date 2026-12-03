// Test helpers for the book PDF reader and the blank-page rule (bookPageStarts.test.ts,
// bookSpikeLogic.test.ts). Not app code.

// The first lines of three Cores of neonscribe/lilypond-lead-sheets as they stood on main on
// 2026-11-21, after commit 25b867d9f2 gave twelve Cores the variable bookFirstPageOrientation.
// Copied as written, and cut where each excerpt ends.

/** Core/Fever - Ly Core - Am.ly, lines 1 to 17. */
export const FEVER_CORE_HEAD = `%% -*- Mode: LilyPond -*-

\\version "2.26.0"

songID = "2026-06-01T22:16:33.208646Z"

\\include "../Include/lead-sheets.ily"

bookFirstPageOrientation = "verso"

headerTitle = "Fever"
headerSubtitle = \\subtitle
headerPoet = ""
headerComposer = "Eddie Cooley, Otis Blackwell"
headerCopyright = "© 1956 Fort Knox Music Inc."

introKey = a
`

/** Core/Django - Ly Core - Fm.ly, lines 5 to 13. */
export const DJANGO_CORE_HEAD = `songID = "2026-06-01T22:16:31.451054Z"

\\include "../Include/lead-sheets.ily"

bookFirstPageOrientation = "recto"

headerTitle = "Django"
headerSubtitle = \\subtitle
headerPoet = ""
`

/** Core/Goodnight, Irene - Ly Core - E.ly, lines 1 to 11: added by the same commit, without the variable. */
export const IRENE_CORE_HEAD = `%% -*- Mode: LilyPond -*-

songID = "2026-11-19T00:29:43.572412Z"

\\include "../Include/lead-sheets.ily"

headerTitle = "Goodnight, Irene (The Weavers Arrangement)"
headerSubtitle = \\subtitle
headerPoet = ""
headerComposer = "Huddie Ledbetter and John A. Lomax"
headerCopyright = "© 1936 Ludlow Music, Inc."
`

export const pdfBytes =(text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

/** A small PDF with a plain cross-reference table: object number to its text, ASCII only. */
export function tinyPdf(objects: Record<number, string>, root = 1): Uint8Array {
  const numbers = Object.keys(objects).map(Number).sort((a, b) => a - b)
  const size = numbers[numbers.length - 1] + 1
  const offsets = new Map<number, number>()
  let body = '%PDF-1.4\n'
  for (const number of numbers) {
    offsets.set(number, body.length)
    body += `${number} 0 obj\n${objects[number]}\nendobj\n`
  }
  const xrefAt = body.length
  body += `xref\n0 ${size}\n0000000000 65535 f \n`
  for (let number = 1; number < size; number += 1) {
    const offset = offsets.get(number)
    body += offset === undefined ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer\n<< /Size ${size}\n   /Root ${root} 0 R\n>>\nstartxref\n${xrefAt}\n%%EOF\n`
  return pdfBytes(body)
}

/** A link annotation to the page held in object `page`, as Cairo writes one. */
export const linkTo = (page: number) => `<< /Type /Annot /Subtype /Link /Rect [ 0 0 1 1 ] /Dest [${page} 0 R /XYZ 0 842 0] >>`

/** A page object under the page tree in object 2. */
export const pageLeaf = (extra = '') => `<< /Type /Page % a comment, as Cairo writes one\n /Parent 2 0 R ${extra}>>`

/**
 * A book's pass one PDF by song lengths: one contents page that links twice to each song's first
 * page, then the songs' pages. bookPdf([1, 2, 1]) has starts [1, 2, 3, 5] and 5 pages.
 */
export function bookPdf(lengths: readonly number[]): Uint8Array {
  const FIRST_PAGE = 3
  const total = 1 + lengths.reduce((sum, length) => sum + length, 0)
  const firstAnnot = FIRST_PAGE + total
  const objects: Record<number, string> = { 1: '<< /Type /Catalog /Pages 2 0 R >>' }
  const kids = Array.from({ length: total }, (_, index) => `${FIRST_PAGE + index} 0 R`)
  objects[2] = `<< /Type /Pages /Kids [ ${kids.join(' ')} ] /Count ${total} >>`
  const annots: string[] = []
  let page = FIRST_PAGE + 1
  for (const length of lengths) {
    for (let twice = 0; twice < 2; twice += 1) {
      const number = firstAnnot + annots.length
      objects[number] = linkTo(page)
      annots.push(`${number} 0 R`)
    }
    page += length
  }
  objects[FIRST_PAGE] = pageLeaf(`/Annots [ ${annots.join(' ')} ] `)
  for (let index = 1; index < total; index += 1) objects[FIRST_PAGE + index] = pageLeaf()
  return tinyPdf(objects)
}
