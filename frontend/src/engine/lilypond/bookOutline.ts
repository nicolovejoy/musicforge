// The book PDF's bookmarks (#1014, #1044): what lilypond-data/Scripts/book_to_ly.py does at its end
// with pypdf (writer.add_outline_item for "Table of Contents" and then each song).
//
// LilyPond 2.26.0's Cairo backend already writes one bookmark per \tocItem, on the right page and with
// an empty title ("/Title ()"), whatever the item's markup is: a plain \markup "text" comes out empty
// too, in the native program as in the engine. So the titles cannot be mended from the source, and
// the bookmarks are written here, as an incremental update: new objects, a cross-reference table for
// them and a trailer, appended to the file. Not one byte of the compiled PDF is changed.
//
// The update gives the outline object (the catalog's /Outlines) a new version under its own number,
// so the catalog needs no rewriting; LilyPond's own bookmarks stay in the file with nothing pointing
// at them. A PDF this cannot do safely (no /Outlines object, or encrypted) is refused with an error.
// The reader, and what it does not handle, is bookPageStarts.ts. As there, every generation number is
// taken to be 0; and a trailer's /ID is not carried into the new one (Cairo writes none).
import { PdfObjects, bookStartPages, isRef, pageNumbers } from './bookPageStarts'

export interface Bookmark {
  title: string
  /** 1-based. */
  page: number
}

/** A PDF text string in UTF-16BE with its byte order mark, in hex, so no character needs escaping. */
export function pdfTextString(text: string): string {
  let hex = ''
  for (let at = 0; at < text.length; at += 1) hex += text.charCodeAt(at).toString(16).toUpperCase().padStart(4, '0')
  return `<FEFF${hex}>`
}

/**
 * A key as Eric writes it at the end of a bookmark: the note name in capitals, "b" for a flat, "s" for a
 * sharp, "m" for minor ("F", "Dm", "Eb", "Fs", "Csm": the toc lines of his lilypond-data/TeX/*.book
 * files; book_to_ly.py itself takes each bookmark verbatim from its book file). `lilypondKey` is the
 * concert key as the catalog and the soak jobs give it ("ef", "dm"). Null when it is not one of those.
 */
export function keyAbbreviation(lilypondKey: string | null | undefined): string | null {
  const match = /^([a-g])([fs])?(m)?$/.exec(lilypondKey ?? '')
  if (!match) return null
  const [, note, accidental, minor] = match
  return `${note.toUpperCase()}${accidental === 'f' ? 'b' : accidental === 's' ? 's' : ''}${minor ? 'm' : ''}`
}

/** A song's bookmark title: its title, then " - " and its key; the plain title when the key is not known. */
export function bookmarkTitle(title: string, lilypondKey: string | null | undefined): string {
  const key = keyAbbreviation(lilypondKey)
  return key ? `${title} - ${key}` : title
}

/**
 * The book's bookmarks: the contents page, then each song on the page it starts on in this PDF, read
 * from the links of its contents page. Throws when those do not give one start per song.
 */
export function bookBookmarks(pdf: Uint8Array, contentsTitle: string, songTitles: readonly string[]): Bookmark[] {
  const { starts } = bookStartPages(pdf)
  if (starts.length !== songTitles.length + 1) {
    throw new Error(`The contents page links to ${starts.length - 1} song starts, and the book has ${songTitles.length} songs.`)
  }
  return [contentsTitle, ...songTitles].map((title, index) => ({ title, page: starts[index] }))
}

/** The PDF with these bookmarks in place of its own, in one level. Each goes to its whole page, as the script's do. */
export function addBookmarks(pdf: Uint8Array, bookmarks: readonly Bookmark[]): Uint8Array {
  if (bookmarks.length === 0) throw new Error('There are no bookmarks to add.')
  const objects = new PdfObjects(pdf)
  const { trailer } = objects
  if (trailer.has('Encrypt')) throw new Error('This PDF is encrypted.')
  const root = trailer.get('Root')
  const outline = objects.catalog().get('Outlines')
  const size = trailer.get('Size')
  if (!isRef(root) || typeof size !== 'number') throw new Error('The PDF is damaged: its trailer is incomplete.')
  if (!isRef(outline)) throw new Error('This PDF has no outline to put the bookmarks in.')
  const { numbers: pages } = pageNumbers(objects)
  const pageRef = ({ page }: Bookmark): string => {
    const number = pages[page - 1]
    if (number === undefined) throw new Error(`The PDF has no page ${page}.`)
    return `${number} 0 R`
  }

  const last = bookmarks.length - 1
  const items = bookmarks.map((bookmark, index) => {
    const prev = index > 0 ? `/Prev ${size + index - 1} 0 R ` : ''
    const next = index < last ? `/Next ${size + index + 1} 0 R ` : ''
    return `<< /Title ${pdfTextString(bookmark.title)} /Parent ${outline.ref} 0 R ${prev}${next}/Dest [${pageRef(bookmark)} /Fit] >>`
  })
  let update = '\n'
  /** Adds an object to the update; gives its cross-reference entry, 20 bytes as the format asks. */
  const add = (number: number, text: string): string => {
    const offset = pdf.length + update.length
    update += `${number} 0 obj\n${text}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  const outlineEntry = add(
    outline.ref,
    `<< /Type /Outlines /First ${size} 0 R /Last ${size + last} 0 R /Count ${bookmarks.length} >>`,
  )
  const itemEntries = items.map((text, index) => add(size + index, text)).join('')
  const tableAt = pdf.length + update.length
  const info = trailer.get('Info')
  update +=
    // Object 0's entry comes first, as in the PDF standard's own examples; pypdf warns without it.
    `xref\n0 1\n0000000000 65535 f \n${outline.ref} 1\n${outlineEntry}${size} ${items.length}\n${itemEntries}` +
    `trailer\n<< /Size ${size + items.length} /Root ${root.ref} 0 R ${isRef(info) ? `/Info ${info.ref} 0 R ` : ''}/Prev ${objects.tableAt} >>\n` +
    `startxref\n${tableAt}\n%%EOF\n`

  const out = new Uint8Array(pdf.length + update.length)
  out.set(pdf)
  for (let at = 0; at < update.length; at += 1) out[pdf.length + at] = update.charCodeAt(at) // ASCII only
  return out
}
