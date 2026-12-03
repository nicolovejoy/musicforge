// The book PDF's second pass (#1014): where each song starts in the pass one PDF, and where a blank
// page must go so that a two-page song opens on a left-hand page. A port of two parts of
// lilypond-data/Scripts/lilybook.py at submodule commit 41fd25c51fefb44b170bcf277bb24410ab7d9016:
// extract_start_pages (lines 180 to 198) and the blank-page rule (lines 201 to 231). Upstream
// renamed the script to Scripts/book_to_ly.py on 2026-11-21; both parts are unchanged in it.
//
// One part is not the script's: which three-page songs must start on a left or a right page. That
// comes from each Core's own variable (bookFirstPageOrientation, below), not from a list of titles.
//
// The PDF is read by a small reader written for what the engine writes (LilyPond 2.26.0 on Cairo,
// build 0.2.0-mf2): PDF 1.4 with a plain cross-reference table, and the catalog, the page tree, the
// pages and the link annotations all as uncompressed objects. Only content, font and image streams
// are Flate-compressed, and this never opens one. A PDF whose cross-reference table is a stream
// (PDF 1.5 object streams) is refused with an error and not guessed at.
//
// What the reader does not handle, on PDFs the engine does not write. None of these throws; each
// can give a wrong or short answer without a word:
// - An incremental update that frees an object: the older in-use entry for that number still wins.
// - A hybrid file (/XRefStm in the trailer): objects listed only in the stream read as missing.
// - Generation numbers: "12 0 R" and "12 1 R" are the same object here.
// - Names with #xx escapes ("/Li#6Ek") are compared as written, not decoded.
// - A link that jumps by action (/A << /S /GoTo /D … >>) with no /Dest is skipped, as the script
//   skips it, so its page is not a start.

/** Where a song's first page must fall in a book: "recto" a right-hand page, "verso" a left-hand page. */
export type FirstPageOrientation = 'recto' | 'verso'

/**
 * What a Core says about its first page in a book: its top-level line
 * `bookFirstPageOrientation = "recto"` or `= "verso"`, or null when it has none. Eric gave twelve
 * Cores the variable on 2026-11-21 (neonscribe/lilypond-lead-sheets commit 25b867d9f2); it replaces
 * the title lists the script holds. A recto song usually starts with a verse or intro; a verso song
 * usually ends with a coda or a lyrics page. Only a three-page song's value is used (blankPagesBefore).
 *
 * The script itself does not read the variable yet: Scripts/book_to_ly.py still asks
 * Scripts/threepagers.py, which matches titles against wrapper file paths. So a book made here and
 * one made by the script can differ on a three-page song until the script follows the Cores.
 *
 * The line is read as text, not by LilyPond: the name at the start of a line, white space allowed
 * around it. Comments are taken out first (`%` to the end of the line, `%{` to `%}`), so a line that
 * is commented out is not read. The last assignment wins, as in LilyPond, and any value other than
 * the two is null. Not handled: a `%` inside a string earlier in the file that opens a `%{`.
 */
export function bookFirstPageOrientation(coreText: string): FirstPageOrientation | null {
  const live = coreText.replace(/%\{[\s\S]*?(?:%\}|$)|%[^\r\n]*/g, '')
  let orientation: FirstPageOrientation | null = null
  for (const [, value] of live.matchAll(/^[ \t]*bookFirstPageOrientation[ \t]*=[ \t]*(\S*)/gm)) {
    orientation = value === '"recto"' ? 'recto' : value === '"verso"' ? 'verso' : null
  }
  return orientation
}

export interface BlankPagePlan {
  /** The indexes of the songs that get a blank page before them, rising. */
  blankBefore: number[]
  /** Song i's start page in pass two, 1-based: its pass one start plus the blank pages up to and including its own. */
  adjustedStarts: number[]
}

/**
 * The script's blank-page rule. `starts` is what bookStartPages returns: starts[0] is the contents
 * page and song i starts on starts[i + 1]. `orientations[i]` is what song i's Core says
 * (bookFirstPageOrientation), null when it says nothing. By a song's length in pass one:
 * one page, never a blank page; two pages, one when it would start on an odd page; three pages, one
 * when a verso song would start on an odd page or a recto song on an even page, and none when the
 * Core gives no orientation; four or more, never. "Would start" counts the blank pages placed so far.
 */
export function blankPagesBefore(
  starts: readonly number[],
  pageCount: number,
  orientations: readonly (FirstPageOrientation | null)[],
): BlankPagePlan {
  if (starts.length !== orientations.length + 1) {
    throw new Error(`The contents page links to ${starts.length - 1} song starts, and the book has ${orientations.length} songs.`)
  }
  const blankBefore: number[] = []
  const adjustedStarts: number[] = []
  let inserts = 0
  orientations.forEach((orientation, index) => {
    const start = starts[index + 1]
    const next = index + 2 < starts.length ? starts[index + 2] : pageCount + 1
    const length = next - start
    const mod2 = (start + inserts) % 2
    const type = length === 3 ? orientation : null
    if ((length === 2 && mod2 === 1) || (type === 'verso' && mod2 === 1) || (type === 'recto' && mod2 === 0)) {
      inserts += 1
      blankBefore.push(index)
    }
    adjustedStarts.push(start + inserts)
  })
  return { blankBefore, adjustedStarts }
}

// ---- The PDF reader (bookOutline.ts uses it too) ----

interface PdfRef { ref: number }
interface PdfName { name: string }
type PdfDict = Map<string, PdfValue>
/** A string's text is never needed here, so a string is kept only as a marker. */
type PdfValue = number | boolean | null | PdfRef | PdfName | PdfDict | PdfValue[] | 'string'

export const isRef = (value: PdfValue | undefined): value is PdfRef =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Map) && 'ref' in value
const isName = (value: PdfValue | undefined, name: string): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Map) && 'name' in value && value.name === name

const SPACE = new Set([0, 9, 10, 12, 13, 32])
const DELIMITERS = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)))

/** Reads PDF objects out of the bytes, one value at a time from a position. */
class PdfBytes {
  private at = 0
  private readonly bytes: Uint8Array

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  seek(offset: number) {
    if (!Number.isInteger(offset) || offset < 0 || offset >= this.bytes.length) throw new Error('The PDF is damaged: an offset points outside the file.')
    this.at = offset
  }

  startsWith(text: string, at = this.at): boolean {
    if (at + text.length > this.bytes.length) return false
    for (let index = 0; index < text.length; index += 1) if (this.bytes[at + index] !== text.charCodeAt(index)) return false
    return true
  }

  /** The offset of the last `text` in the file, or -1. */
  lastIndexOf(text: string): number {
    for (let at = this.bytes.length - text.length; at >= 0; at -= 1) if (this.startsWith(text, at)) return at
    return -1
  }

  /** Past white space and comments (Cairo writes "/Type /Page % 3"). */
  skipSpace() {
    while (this.at < this.bytes.length) {
      const byte = this.bytes[this.at]
      if (SPACE.has(byte)) this.at += 1
      else if (byte === 37) while (this.at < this.bytes.length && this.bytes[this.at] !== 10 && this.bytes[this.at] !== 13) this.at += 1
      else break
    }
  }

  /** A run of bytes up to white space or a delimiter: a number, a name's text or a keyword. */
  private word(): string {
    const from = this.at
    while (this.at < this.bytes.length && !SPACE.has(this.bytes[this.at]) && !DELIMITERS.has(this.bytes[this.at])) this.at += 1
    return String.fromCharCode(...this.bytes.subarray(from, this.at))
  }

  keyword(text: string): boolean {
    this.skipSpace()
    if (!this.startsWith(text)) return false
    this.at += text.length
    return true
  }

  /** A whole number, or null with the position unchanged. */
  integer(): number | null {
    this.skipSpace()
    const from = this.at
    const text = this.word()
    if (/^\d+$/.test(text)) return Number(text)
    this.at = from
    return null
  }

  value(): PdfValue {
    this.skipSpace()
    const byte = this.bytes[this.at]
    if (byte === undefined) throw new Error('The PDF is damaged: an object ends early.')
    if (byte === 60 && this.bytes[this.at + 1] === 60) return this.dict()
    if (byte === 60) {
      while (this.at < this.bytes.length && this.bytes[this.at] !== 62) this.at += 1
      this.at += 1
      return 'string'
    }
    if (byte === 40) return this.literalString()
    if (byte === 91) {
      this.at += 1
      const items: PdfValue[] = []
      for (;;) {
        this.skipSpace()
        if (this.at >= this.bytes.length) throw new Error('The PDF is damaged: an array does not end.')
        if (this.bytes[this.at] === 93) break
        items.push(this.value())
      }
      this.at += 1
      return items
    }
    if (byte === 47) {
      this.at += 1
      return { name: this.word() }
    }
    const text = this.word()
    if (text === 'true') return true
    if (text === 'false') return false
    if (text === 'null') return null
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) throw new Error(`The PDF is damaged: "${text.slice(0, 20)}" is not a value.`)
    if (/^\d+$/.test(text)) {
      // "12 0 R" is a reference to object 12; anything else after the number is the next value.
      const after = this.at
      if (this.integer() !== null) {
        this.skipSpace()
        const next = this.bytes[this.at + 1]
        if (this.bytes[this.at] === 82 && (next === undefined || SPACE.has(next) || DELIMITERS.has(next))) {
          this.at += 1
          return { ref: Number(text) }
        }
      }
      this.at = after
    }
    return Number(text)
  }

  private dict(): PdfDict {
    this.at += 2
    const dict: PdfDict = new Map()
    for (;;) {
      this.skipSpace()
      if (this.at >= this.bytes.length) throw new Error('The PDF is damaged: a dictionary does not end.')
      if (this.bytes[this.at] === 62 && this.bytes[this.at + 1] === 62) break
      if (this.bytes[this.at] !== 47) throw new Error('The PDF is damaged: a dictionary key is not a name.')
      this.at += 1
      const key = this.word()
      dict.set(key, this.value())
    }
    this.at += 2
    return dict
  }

  /** "(…)": parentheses nest, and a backslash takes the next byte with it. */
  private literalString(): 'string' {
    let depth = 0
    for (; this.at < this.bytes.length; this.at += 1) {
      const byte = this.bytes[this.at]
      if (byte === 92) this.at += 1
      else if (byte === 40) depth += 1
      else if (byte === 41 && (depth -= 1) === 0) {
        this.at += 1
        return 'string'
      }
    }
    throw new Error('The PDF is damaged: a string does not end.')
  }
}

/** The objects of a PDF with a plain cross-reference table, read on demand by number. */
export class PdfObjects {
  private readonly offsets = new Map<number, number>()
  private readonly cache = new Map<number, PdfValue>()
  private readonly reader: PdfBytes
  readonly trailer: PdfDict
  /** The offset of the newest cross-reference table: what an appended update names as /Prev. */
  readonly tableAt: number

  constructor(bytes: Uint8Array) {
    this.reader = new PdfBytes(bytes)
    const reader = this.reader
    if (!reader.startsWith('%PDF-', 0)) throw new Error('Not a PDF: the bytes do not start with %PDF-.')
    const startxref = reader.lastIndexOf('startxref')
    if (startxref < 0) throw new Error('The PDF is damaged: it has no startxref.')
    reader.seek(startxref + 'startxref'.length)
    const newest = reader.integer()
    let tableAt = newest
    let trailer: PdfDict | undefined
    const seen = new Set<number>()
    // The newest table is read first and wins; /Prev leads to the older ones (Cairo writes one table).
    while (tableAt !== null && !seen.has(tableAt)) {
      seen.add(tableAt)
      reader.seek(tableAt)
      if (!reader.keyword('xref')) {
        throw new Error('This PDF keeps its cross-reference table in a stream, which this reader does not read.')
      }
      for (;;) {
        const first = reader.integer()
        if (first === null) break
        const count = reader.integer()
        if (count === null) throw new Error('The PDF is damaged: its cross-reference table is cut short.')
        for (let number = first; number < first + count; number += 1) {
          const offset = reader.integer()
          reader.integer() // the generation
          const inUse = reader.keyword('n')
          if (!inUse && !reader.keyword('f')) throw new Error('The PDF is damaged: its cross-reference table is cut short.')
          if (inUse && offset !== null && !this.offsets.has(number)) this.offsets.set(number, offset)
        }
      }
      if (!reader.keyword('trailer')) throw new Error('The PDF is damaged: its cross-reference table has no trailer.')
      const dict = reader.value()
      if (!(dict instanceof Map)) throw new Error('The PDF is damaged: its trailer is not a dictionary.')
      trailer ??= dict
      const prev = dict.get('Prev')
      tableAt = typeof prev === 'number' ? prev : null
    }
    if (!trailer || newest === null) throw new Error('The PDF is damaged: it has no trailer.')
    this.trailer = trailer
    this.tableAt = newest
  }

  /** The value itself, or the object a reference names. A reference to a missing object is null, as in the PDF spec. */
  resolve(value: PdfValue | undefined): PdfValue {
    let current = value ?? null
    for (let hops = 0; isRef(current); hops += 1) {
      if (hops > 20) throw new Error('The PDF is damaged: its references run in a circle.')
      current = this.object(current.ref)
    }
    return current
  }

  /** The document catalog, the trailer's /Root. */
  catalog(): PdfDict {
    const root = this.resolve(this.trailer.get('Root'))
    if (!(root instanceof Map)) throw new Error('The PDF is damaged: it has no catalog.')
    return root
  }

  private object(number: number): PdfValue {
    const cached = this.cache.get(number)
    if (cached !== undefined) return cached
    const offset = this.offsets.get(number)
    if (offset === undefined) return null
    const reader = this.reader
    reader.seek(offset)
    if (reader.integer() !== number || reader.integer() === null || !reader.keyword('obj')) {
      throw new Error(`The PDF is damaged: object ${number} is not where its table says.`)
    }
    const value = reader.value()
    this.cache.set(number, value)
    return value
  }
}

/** The object numbers of the document's pages, in page order: the page tree's leaves. */
export function pageNumbers(objects: PdfObjects): { numbers: number[]; pages: PdfDict[] } {
  const root = objects.catalog()
  const numbers: number[] = []
  const pages: PdfDict[] = []
  const seen = new Set<number>()
  const walk = (node: PdfValue | undefined) => {
    if (!isRef(node)) throw new Error('The PDF is damaged: its page tree holds something that is not an object.')
    if (seen.has(node.ref)) throw new Error('The PDF is damaged: its page tree runs in a circle.')
    seen.add(node.ref)
    const dict = objects.resolve(node)
    if (!(dict instanceof Map)) throw new Error('The PDF is damaged: a page is missing.')
    if (isName(dict.get('Type'), 'Pages') || dict.has('Kids')) {
      const kids = objects.resolve(dict.get('Kids'))
      if (!Array.isArray(kids)) throw new Error('The PDF is damaged: a page tree node has no pages.')
      kids.forEach(walk)
    } else {
      numbers.push(node.ref)
      pages.push(dict)
    }
  }
  walk(root.get('Pages'))
  return { numbers, pages }
}

/**
 * The page each song starts on, read from the links of the book's contents page, with the page
 * count. 1-based; starts[0] is 1, the contents page. As extract_start_pages does: pages in order,
 * each page's /Annots in order, every /Link with a /Dest, and a page is appended each time the
 * destination page differs from the last one seen (Cairo writes two links per contents line).
 * Throws when the bytes are not a PDF, or not one this reader can read.
 */
export function bookStartPages(pdf: Uint8Array): { starts: number[]; pageCount: number } {
  const objects = new PdfObjects(pdf)
  const { numbers, pages } = pageNumbers(objects)
  const indexOf = new Map(numbers.map((number, index) => [number, index]))
  const starts = [1]
  let last = 0
  for (const page of pages) {
    const annots = objects.resolve(page.get('Annots'))
    if (!Array.isArray(annots)) continue
    for (const entry of annots) {
      const annot = objects.resolve(entry)
      if (!(annot instanceof Map) || !isName(annot.get('Subtype'), 'Link') || !annot.has('Dest')) continue
      const dest = objects.resolve(annot.get('Dest'))
      const target = Array.isArray(dest) ? dest[0] : undefined
      const index = isRef(target) ? indexOf.get(target.ref) : undefined
      if (index === undefined) throw new Error("A link's destination is not a page of this PDF.")
      if (index !== last) {
        starts.push(index + 1)
        last = index
      }
    }
  }
  return { starts, pageCount: numbers.length }
}
