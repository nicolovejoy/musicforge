// Writes a large PDF that looks, to a reader, like a scanned book: every page is one grayscale
// image (noise, so nothing compresses it away) with "Page N" over it, and there is an outline with
// an entry every fourth page. The file is written by hand, with a classic cross-reference table at
// the end: not linearized. For the range-read spike (frontend/engine/range-read-spike.html).
//
// Usage: node gen-pdf.mjs OUT.pdf PAGES BYTES_PER_PAGE [interleaved|grouped|nested]
//   interleaved (default): page object, content, image, page object, …; every page a kid of the root
//   grouped: every image first, then the page objects together near the end
//   nested: as interleaved, with a page-tree node per 20 pages between the root and the pages
// 60 MB: 300 pages of 200000 bytes.  100 MB: 400 pages of 250000 bytes.
import { randomFillSync } from 'node:crypto'
import { closeSync, openSync, writeSync } from 'node:fs'

const [out, pagesArg, bytesArg, layout = 'interleaved'] = process.argv.slice(2)
const pages = Number(pagesArg)
const pageBytes = Number(bytesArg)
if (!out || !Number.isInteger(pages) || pages < 1 || !Number.isInteger(pageBytes) || !['interleaved', 'grouped', 'nested'].includes(layout)) {
  console.error('usage: node gen-pdf.mjs OUT.pdf PAGES BYTES_PER_PAGE [interleaved|grouped|nested]')
  process.exit(2)
}
const WIDTH = 500
const height = Math.max(1, Math.round(pageBytes / WIDTH))

// Object numbers: 1 catalog, 2 page tree, 3 font, 4 outline root, then three per page, then the outline entries.
const pageObj = (i) => 5 + 3 * i
const contentObj = (i) => 6 + 3 * i
const imageObj = (i) => 7 + 3 * i
const outlinePages = []
for (let i = 0; i < pages; i += 4) outlinePages.push(i)
const outlineObj = (k) => 5 + 3 * pages + k
// nested: the page tree has one node per 20 pages between the root and the pages.
const NODE_PAGES = 20
const nodeCount = layout === 'nested' ? Math.ceil(pages / NODE_PAGES) : 0
const nodeObj = (j) => 5 + 3 * pages + outlinePages.length + j
const parentOf = (i) => (layout === 'nested' ? nodeObj(Math.floor(i / NODE_PAGES)) : 2)
const objectCount = 5 + 3 * pages + outlinePages.length + nodeCount

const fd = openSync(out, 'w')
let offset = 0
const offsets = new Array(objectCount).fill(0)
const write = (data) => {
  const buffer = typeof data === 'string' ? Buffer.from(data, 'latin1') : data
  writeSync(fd, buffer)
  offset += buffer.length
}
const object = (number, body) => {
  offsets[number] = offset
  write(`${number} 0 obj\n${body}\nendobj\n`)
}
const stream = (number, dict, data) => {
  offsets[number] = offset
  write(`${number} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`)
  write(data)
  write('\nendstream\nendobj\n')
}

const writePageObject = (i) => object(pageObj(i),
  `<< /Type /Page /Parent ${parentOf(i)} 0 R /MediaBox [0 0 612 792] /Contents ${contentObj(i)} 0 R ` +
  `/Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${imageObj(i)} 0 R >> >> >>`)
const noise = Buffer.alloc(WIDTH * height)
const writePageBody = (i) => {
  stream(contentObj(i), '', Buffer.from(
    `q 572 0 0 732 20 30 cm /Im0 Do Q\nBT /F1 48 Tf 0.8 0 0 rg 60 690 Td (Page ${i + 1}) Tj ET\n`, 'latin1'))
  randomFillSync(noise)
  stream(imageObj(i), `/Type /XObject /Subtype /Image /Width ${WIDTH} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8`, noise)
}
const writeHead = () => {
  object(1, '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>')
  const refs = (count, ref) => Array.from({ length: count }, (_, i) => `${ref(i)} 0 R`).join(' ')
  object(2, `<< /Type /Pages /Count ${pages} /Kids [${nodeCount ? refs(nodeCount, nodeObj) : refs(pages, pageObj)}] >>`)
  for (let j = 0; j < nodeCount; j++) {
    const count = Math.min(NODE_PAGES, pages - j * NODE_PAGES)
    object(nodeObj(j), `<< /Type /Pages /Parent 2 0 R /Count ${count} /Kids [${refs(count, (i) => pageObj(j * NODE_PAGES + i))}] >>`)
  }
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  object(4, `<< /Type /Outlines /First ${outlineObj(0)} 0 R /Last ${outlineObj(outlinePages.length - 1)} 0 R /Count ${outlinePages.length} >>`)
}

write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
if (layout !== 'grouped') {
  writeHead()
  for (let i = 0; i < pages; i++) {
    writePageObject(i)
    writePageBody(i)
  }
} else {
  for (let i = 0; i < pages; i++) writePageBody(i)
  writeHead()
  for (let i = 0; i < pages; i++) writePageObject(i)
}
outlinePages.forEach((page, k) => {
  const prev = k > 0 ? ` /Prev ${outlineObj(k - 1)} 0 R` : ''
  const next = k < outlinePages.length - 1 ? ` /Next ${outlineObj(k + 1)} 0 R` : ''
  object(outlineObj(k), `<< /Title (Song ${k + 1}) /Parent 4 0 R${prev}${next} /Dest [${pageObj(page)} 0 R /Fit] >>`)
})

const xrefAt = offset
write(`xref\n0 ${objectCount}\n0000000000 65535 f \n`)
for (let n = 1; n < objectCount; n++) write(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
write(`trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`)
closeSync(fd)
console.log(`${out}: ${pages} pages, ${offset} bytes (${(offset / 1048576).toFixed(1)} MB), ${layout}, image ${WIDTH}x${height}`)
