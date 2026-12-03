// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { addBookmarks, bookBookmarks, bookmarkTitle, keyAbbreviation, pdfTextString } from './bookOutline'
import { bookStartPages } from './bookPageStarts'
import { bookPdf, pdfBytes, tinyPdf } from './bookPdfTestHelpers'
import { pdfPageCount } from './bookSpikeLogic'

const fixture = () =>
  new Uint8Array(readFileSync(resolve(process.cwd(), 'src/engine/lilypond/__fixtures__/book-pass-one-6-songs.pdf')))

/** The bookmarks as pdf.js reads them (an independent reader), with each one's 1-based page. */
async function outlineOf(pdf: Uint8Array): Promise<{ title: string; page: number; nested: number }[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: pdf.slice() })
  const doc = await task.promise
  try {
    const items = (await doc.getOutline()) ?? []
    return await Promise.all(
      items.map(async (item) => {
        const [page] = item.dest as [{ num: number; gen: number }]
        return { title: item.title, page: (await doc.getPageIndex(page)) + 1, nested: item.items.length }
      }),
    )
  } finally {
    await task.destroy()
  }
}

describe('addBookmarks on the engine fixture', () => {
  // The fixture's start pages are [1, 2, 3, 4, 6, 7, 8] (__fixtures__/README.md).
  const TITLES = ['I Got Rhythm', "I've Found a New Baby", 'Jesusita en Chihuahua', 'Look for the Silver Lining', "Makin' Whoopee!", 'More Than You Know']
  const entries = () => bookBookmarks(fixture(), 'Table of Contents', TITLES)

  it('starts from an outline whose titles are all empty, as LilyPond writes it', async () => {
    expect((await outlineOf(fixture())).map((item) => item.title)).toEqual(['', '', '', '', '', ''])
  })

  it('gives the contents page and each song a titled bookmark on its start page', async () => {
    expect(await outlineOf(addBookmarks(fixture(), entries()))).toEqual([
      { title: 'Table of Contents', page: 1, nested: 0 },
      { title: 'I Got Rhythm', page: 2, nested: 0 },
      { title: "I've Found a New Baby", page: 3, nested: 0 },
      { title: 'Jesusita en Chihuahua', page: 4, nested: 0 },
      { title: 'Look for the Silver Lining', page: 6, nested: 0 },
      { title: "Makin' Whoopee!", page: 7, nested: 0 },
      { title: 'More Than You Know', page: 8, nested: 0 },
    ])
  })

  it('keeps titles with parentheses, backslashes, accents and characters past U+FFFF', async () => {
    const titles = ["Liza (All the Clouds'll Roll Away)", 'a) lone (( parens', 'back\\slash \\( and \\n', 'Les Yeux Noirs, Очи чёрные', 'Café 𝄞', 'מיין יאסעל']
    const pdf = addBookmarks(fixture(), bookBookmarks(fixture(), 'Table of Contents', titles))
    expect((await outlineOf(pdf)).slice(1).map((item) => item.title)).toEqual(titles)
  })

  it('appends to the file and changes none of its bytes', () => {
    const before = fixture()
    const after = addBookmarks(before, entries())
    expect(after.length).toBeGreaterThan(before.length)
    expect(Buffer.compare(after.subarray(0, before.length), before)).toBe(0)
    expect(Buffer.compare(before, fixture())).toBe(0)
  })

  it('leaves the start pages and the page count as they were', () => {
    const after = addBookmarks(fixture(), entries())
    expect(bookStartPages(after)).toEqual(bookStartPages(fixture()))
    expect(pdfPageCount(after)).toBe(pdfPageCount(fixture()))
  })

  it('can be applied twice: the second set of bookmarks replaces the first', async () => {
    const once = addBookmarks(fixture(), entries())
    const twice = addBookmarks(once, [{ title: 'Only', page: 9 }])
    expect(await outlineOf(twice)).toEqual([{ title: 'Only', page: 9, nested: 0 }])
  })
})

describe('addBookmarks on other PDFs', () => {
  const withOutline = (trailerless: Record<number, string> = {}) =>
    tinyPdf({
      1: '<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>',
      2: '<< /Type /Pages /Kids [ 3 0 R 4 0 R ] /Count 2 >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
      4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
      5: '<< /Type /Outlines >>',
      ...trailerless,
    })

  it('writes one bookmark, with no neighbours', async () => {
    expect(await outlineOf(addBookmarks(withOutline(), [{ title: 'One', page: 2 }]))).toEqual([{ title: 'One', page: 2, nested: 0 }])
  })

  it('starts the update on a new line when the file does not end with one', async () => {
    const pdf = withOutline()
    const cut = pdf.subarray(0, pdf.length - 1)
    expect((await outlineOf(addBookmarks(cut, [{ title: 'One', page: 1 }])))[0].title).toBe('One')
  })

  it('refuses a PDF with no outline of its own, a page it does not have, and no entries', () => {
    expect(() => addBookmarks(bookPdf([1]), [{ title: 'x', page: 1 }])).toThrow(/no outline/)
    expect(() => addBookmarks(withOutline(), [{ title: 'x', page: 3 }])).toThrow(/page 3/)
    expect(() => addBookmarks(withOutline(), [{ title: 'x', page: 0 }])).toThrow(/page 0/)
    expect(() => addBookmarks(withOutline(), [])).toThrow(/no bookmarks/)
    expect(() => addBookmarks(pdfBytes('nothing here'), [{ title: 'x', page: 1 }])).toThrow(/not a PDF/i)
  })

  it('refuses an encrypted PDF, whose strings would have to be encrypted', () => {
    const text = String.fromCharCode(...withOutline()).replace('/Root 1 0 R', '/Root 1 0 R /Encrypt 9 0 R')
    expect(() => addBookmarks(pdfBytes(text), [{ title: 'x', page: 1 }])).toThrow(/encrypted/)
  })
})

describe('bookBookmarks', () => {
  it('reads each song\'s page from the PDF it is given: the book with its blank pages in', () => {
    expect(bookBookmarks(bookPdf([1, 2, 1]), 'Contents', ['A', 'B', 'C'])).toEqual([
      { title: 'Contents', page: 1 },
      { title: 'A', page: 2 },
      { title: 'B', page: 3 },
      { title: 'C', page: 5 },
    ])
  })

  it('throws when the contents page does not link to one start per song', () => {
    expect(() => bookBookmarks(bookPdf([1, 1]), 'Contents', ['A', 'B', 'C'])).toThrow(/2 song starts.*3 songs/)
  })
})

// Eric's own bookmarks end "- F", "- Dm", "- Eb", "- Fs", "- Csm" (the toc lines of lilypond-data/TeX/*.book).
describe('keyAbbreviation', () => {
  it('writes a major key as its note name, in capitals', () => {
    expect(keyAbbreviation('c')).toBe('C')
    expect(keyAbbreviation('f')).toBe('F')
    expect(keyAbbreviation('g')).toBe('G')
  })

  it('writes a minor key with a lower-case m', () => {
    expect(keyAbbreviation('dm')).toBe('Dm')
    expect(keyAbbreviation('am')).toBe('Am')
  })

  it('writes flats with b and sharps with s, as his book files do', () => {
    expect(keyAbbreviation('ef')).toBe('Eb')
    expect(keyAbbreviation('bf')).toBe('Bb')
    expect(keyAbbreviation('df')).toBe('Db')
    expect(keyAbbreviation('fs')).toBe('Fs')
    expect(keyAbbreviation('bfm')).toBe('Bbm')
    expect(keyAbbreviation('csm')).toBe('Csm')
  })

  it('gives nothing for a key it does not know', () => {
    for (const key of ['', ' ', 'h', 'ef major', 'D♭', 'Dm', 'x', 'dmm', 'efs']) expect(keyAbbreviation(key)).toBeNull()
    expect(keyAbbreviation(undefined)).toBeNull()
    expect(keyAbbreviation(null)).toBeNull()
  })
})

describe('bookmarkTitle', () => {
  it('ends the title with space, hyphen, space and the key', () => {
    expect(bookmarkTitle('All of Me', 'f')).toBe('All of Me - F')
    expect(bookmarkTitle('Some Song', 'dm')).toBe('Some Song - Dm')
    expect(bookmarkTitle("Ain't Misbehavin'", 'ef')).toBe("Ain't Misbehavin' - Eb")
  })

  it('keeps the plain title when the key is not known', () => {
    expect(bookmarkTitle('All of Me', undefined)).toBe('All of Me')
    expect(bookmarkTitle('All of Me', '')).toBe('All of Me')
    expect(bookmarkTitle('All of Me', 'unknown')).toBe('All of Me')
  })
})

describe('pdfTextString', () => {
  it('writes UTF-16BE with its byte order mark, in hex', () => {
    expect(pdfTextString('A(é')).toBe('<FEFF0041002800E9>')
    expect(pdfTextString('𝄞')).toBe('<FEFFD834DD1E>')
    expect(pdfTextString('')).toBe('<FEFF>')
  })
})
