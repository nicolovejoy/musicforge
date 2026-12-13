// Every string the range-read spike page shows (frontend/engine/range-read-spike.html, rangeReadSpikePage.ts).
import type { RangeVerdict, RequestTotals, SpikeMode } from './rangeReadSpikeLogic'

const n = (value: number) => value.toLocaleString('en-US')
const ms = (value: number) => `${n(Math.round(value))} ms`
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`

export const RANGE_READ_SPIKE_COPY = {
  title: 'PDF range-read spike',
  intro: (version: string) =>
    `Opens one large PDF with pdf.js ${version} by HTTP range requests and reports what it cost: ` +
    'whether the server honoured ranges, the requests and bytes before page 1 drew, the time to page 1 ' +
    'and to a page of your choice, and memory. It answers whether the 20 MB import limit can rise.',
  privacy:
    'The token is held in this tab only while a run lasts: it is not stored, not put in the address and not ' +
    'written to the results. Nothing runs until you press Start.',
  urlLabel: 'PDF address',
  urlHint: 'For Drive: https://www.googleapis.com/drive/v3/files/FILE_ID?alt=media',
  tokenLabel: 'Bearer token (optional)',
  sizeLabel: 'File size in bytes (optional)',
  sizeHint: 'Only read when the server does not let the page see Content-Range and the address is not a Drive one.',
  modeLabel: 'How to open',
  modes: {
    transport: 'Ranges, our own requests (PDFDataRangeTransport)',
    builtin: 'Ranges, pdf.js fetches by itself (url + httpHeaders)',
    'whole-stream': 'Control: whole file, pdf.js fetches it (disableRange)',
    'whole-data': 'Control: whole file as the app does today (blob, then bytes)',
  } satisfies Record<SpikeMode, string>,
  pageLabel: 'Then draw page',
  chunkLabel: 'Range size in bytes',
  memoryLabel: 'Measure memory of the whole tab at the end (slow; needs a cross-origin isolated page)',
  start: 'Start',
  copy: 'Copy results',
  notStarted: 'Not started.',
  badUrl: 'Enter the http or https address of a PDF.',
  badPage: 'Enter a page number, 1 or more.',
  badChunk: 'Enter a range size in bytes, 1024 or more.',
  badSize: 'The file size must be a whole number of bytes, or empty.',
  opening: 'Opening the PDF…',
  drawing: (page: number) => `Drawing page ${n(page)}…`,
  measuring: 'Measuring memory (up to 30 s)…',
  finished: 'Finished.',
  failed: (error: string) => `Failed: ${error}`,
  copied: 'Copied the results to the clipboard as JSON.',
  copyFailed: 'The clipboard refused. The results are in the box below: select all and copy.',
  errors: {
    rangeIgnored: 'The server answered 200 to a request with Range: it does not honour ranges here.',
    noLength:
      'The file size is not known: Content-Range cannot be read (not sent, or not exposed by CORS) and no size was found. ' +
      'Type the size in bytes and start again.',
    badRangeStatus: (status: number) => `A range request came back ${status}, not 206.`,
    shortRange: (got: number, wanted: number) => `A range came back ${n(got)} bytes long, not ${n(wanted)}.`,
    status: (status: number) => `The server answered ${status}.`,
    pageTooHigh: (page: number, pages: number) => `Page ${n(page)} was asked for and the PDF has ${n(pages)}.`,
  },
  rows: {
    mode: 'Opened by',
    pages: 'Pages',
    size: 'File size',
    ranges: 'Ranges',
    firstResponse: 'First response, as the page may read it',
    open: 'Document open',
    firstPage: 'Page 1 drawn (from Start)',
    beforeFirstPage: 'Fetched before page 1 drew',
    outline: 'Outline read',
    pageN: (page: number) => `Page ${n(page)} drawn (after page 1)`,
    total: 'Fetched in all',
    heap: 'JS heap of the page, peak and at the end (not the pdf.js worker)',
    tab: 'Memory of the whole tab at the end',
  },
  values: {
    milliseconds: ms,
    megabytes: mb,
    number: n,
    size: (bytes: number, source: string) => `${n(bytes)} bytes (${mb(bytes)}), from ${source}`,
    fetched: (t: RequestTotals) =>
      `${n(t.requests)} requests, ${n(t.bytes)} bytes (${mb(t.bytes)}); ${n(t.partial)} partial, ${n(t.whole)} whole`,
    timedFetch: (elapsed: number, t: RequestTotals) => `${ms(elapsed)}; ${n(t.requests)} requests, ${n(t.bytes)} bytes (${mb(t.bytes)})`,
    outline: (elapsed: number, items: number, t: RequestTotals) =>
      `${ms(elapsed)}, ${n(items)} top-level entries; ${n(t.requests)} requests, ${n(t.bytes)} bytes`,
    firstResponse: (status: number, acceptRanges: string | null, contentRange: string | null, contentLength: string | null) =>
      `${status}; Accept-Ranges ${acceptRanges ?? 'not readable'}; Content-Range ${contentRange ?? 'not readable'}; ` +
      `Content-Length ${contentLength ?? 'not readable'}`,
    heap: (peak: number, end: number) => `${mb(peak)} peak, ${mb(end)} at the end`,
    noHeap: 'not offered by this browser',
    noTab: 'not measured',
    verdict: {
      honoured: 'honoured (206 to a request with Range)',
      ignored: 'ignored (200 to a request with Range)',
      'not-asked': 'not asked for (no request carried Range)',
    } satisfies Record<RangeVerdict, string>,
  },
  sizeSources: {
    'content-range': 'Content-Range',
    'size-request': 'the size request',
    typed: 'the size field',
    'content-length': 'Content-Length',
    blob: 'the downloaded file',
  },
} as const
