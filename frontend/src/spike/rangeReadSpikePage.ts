// Shell of the range-read spike page (frontend/engine/range-read-spike.html; the chart import
// spec's "spike of range reads from Drive"). Start opens one PDF in the chosen way, draws page 1,
// reads the outline, draws page N, and puts what it cost in the table and, as JSON, in the box and
// on window.__rangeReadSpike. The decisions are in rangeReadSpikeLogic.ts, the strings in
// rangeReadSpikeCopy.ts. body[data-spike] is idle, running, finished or failed.
//
// The bearer token lives in the password field and in the closure of one run. It goes into the
// Authorization header and nowhere else: not the address, not storage, not the results, not the console.
import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { RANGE_READ_SPIKE_COPY as COPY } from './rangeReadSpikeCopy'
import {
  DEFAULT_CHUNK_BYTES,
  SPIKE_MODES,
  parseContentRange,
  parseWholeNumber,
  rangeVerdict,
  sizeUrlFor,
  totals,
  type RangeVerdict,
  type RequestRecord,
  type RequestTotals,
  type SpikeMode,
} from './rangeReadSpikeLogic'

if (!pdfjs.GlobalWorkerOptions.workerSrc) {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
}

type SizeSource = keyof typeof COPY.sizeSources
type Phase = 'idle' | 'running' | 'finished' | 'failed'

interface SpikeResult {
  startedAt: string
  userAgent: string
  pdfjsVersion: string
  crossOriginIsolated: boolean
  mode: SpikeMode
  url: string
  chunkBytes: number
  sentAuthorization: boolean
  sizeBytes: number | null
  sizeSource: SizeSource | null
  numPages: number | null
  ranges: RangeVerdict | null
  firstResponse: Pick<RequestRecord, 'status' | 'acceptRanges' | 'contentRange' | 'contentLength'> | null
  openMs: number | null
  firstPageMs: number | null
  beforeFirstPage: RequestTotals | null
  outline: { ms: number; topLevelItems: number; fetched: RequestTotals } | null
  pageN: { page: number; ms: number; fetched: RequestTotals } | null
  total: RequestTotals | null
  jsHeap: { peakBytes: number; endBytes: number } | null
  tabMemoryBytes: number | null
  requests: RequestRecord[]
  error: string | null
}

declare global {
  interface Window { __rangeReadSpike?: SpikeResult }
}

interface ChromeMemory { usedJSHeapSize: number }
const heapNow = (): number | null =>
  (performance as Performance & { memory?: ChromeMemory }).memory?.usedJSHeapSize ?? null
type MeasureMemory = () => Promise<{ bytes: number }>
const measureTab = (performance as Performance & { measureUserAgentSpecificMemory?: MeasureMemory })
  .measureUserAgentSpecificMemory?.bind(performance)

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const urlInput = byId<HTMLInputElement>('spike-url')
const tokenInput = byId<HTMLInputElement>('spike-token')
const sizeInput = byId<HTMLInputElement>('spike-size')
const modeSelect = byId<HTMLSelectElement>('spike-mode')
const pageInput = byId<HTMLInputElement>('spike-page')
const chunkInput = byId<HTMLInputElement>('spike-chunk')
const memoryCheck = byId<HTMLInputElement>('spike-memory')
const startButton = byId<HTMLButtonElement>('spike-start')
const copyButton = byId<HTMLButtonElement>('spike-copy')
const statusLine = byId<HTMLParagraphElement>('spike-status')
const rowsBody = byId<HTMLTableSectionElement>('spike-rows')
const jsonBox = byId<HTMLTextAreaElement>('spike-json')
const canvas = byId<HTMLCanvasElement>('spike-canvas')

// --- Counting the requests -------------------------------------------------------------------
// pdf.js's own network stream runs on this thread and calls fetch, so one wrapper sees every
// request of every mode. Only requests for the PDF (or its size) are recorded; the Authorization
// header is never read.
let watch: { url: string; sizeUrl: string | null; startedAt: number; records: RequestRecord[]; countBody: boolean } | null = null
const realFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await realFetch(input, init)
  const w = watch
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  if (!w || (url !== w.url && url !== w.sizeUrl)) return res
  const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const record: RequestRecord = {
    kind: url === w.url ? 'bytes' : 'size',
    range: sent.get('Range'),
    status: res.status,
    bytes: 0,
    contentRange: res.headers.get('Content-Range'),
    acceptRanges: res.headers.get('Accept-Ranges'),
    contentLength: res.headers.get('Content-Length'),
    atMs: Math.round(performance.now() - w.startedAt),
  }
  w.records.push(record)
  if (w.countBody && res.body) {
    const counted = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        record.bytes += chunk.byteLength
        controller.enqueue(chunk)
      },
    }))
    // Readers must take `res.body` from here on: the original stream is locked.
    Object.defineProperty(res, 'body', { value: counted })
  }
  return res
}
const bodyBytes = async (res: Response) => new Uint8Array(await new Response(res.body).arrayBuffer())

// --- Our own transport -----------------------------------------------------------------------
/** pdf.js asks for a byte range; we fetch it with `Range` and the caller's headers and hand it back. */
class FetchRangeTransport extends pdfjs.PDFDataRangeTransport {
  private readonly controller = new AbortController()
  private readonly url: string
  private readonly headers: Record<string, string>
  private readonly onError: (error: unknown) => void
  constructor(length: number, initialData: Uint8Array, url: string, headers: Record<string, string>, onError: (error: unknown) => void) {
    super(length, initialData)
    this.url = url
    this.headers = headers
    this.onError = onError
  }
  requestDataRange(begin: number, end: number) {
    void (async () => {
      const res = await fetch(this.url, {
        headers: { ...this.headers, Range: `bytes=${begin}-${end - 1}` },
        signal: this.controller.signal,
      })
      if (res.status !== 206) {
        void res.body?.cancel()
        throw new Error(res.status === 200 ? COPY.errors.rangeIgnored : COPY.errors.badRangeStatus(res.status))
      }
      const chunk = await bodyBytes(res)
      if (chunk.byteLength !== end - begin) throw new Error(COPY.errors.shortRange(chunk.byteLength, end - begin))
      this.onDataRange(begin, chunk)
    })().catch((error: unknown) => {
      if (!this.controller.signal.aborted) this.onError(error)
    })
  }
  abort() {
    this.controller.abort()
  }
}

// --- One run ---------------------------------------------------------------------------------
interface RunInput { url: string; token: string; typedSize: number | null; mode: SpikeMode; page: number; chunk: number; tabMemory: boolean }

let openTask: PDFDocumentLoadingTask | null = null

async function openPdf(
  input: RunInput, headers: Record<string, string>, result: SpikeResult, fail: (error: unknown) => void,
): Promise<PDFDocumentLoadingTask> {
  const { url, chunk, mode } = input
  if (mode === 'builtin') {
    return pdfjs.getDocument({ url, httpHeaders: headers, disableAutoFetch: true, disableStream: true, rangeChunkSize: chunk })
  }
  if (mode === 'whole-stream') {
    return pdfjs.getDocument({ url, httpHeaders: headers, disableRange: true })
  }
  if (mode === 'whole-data') {
    // As driveClient.getBlob and pdfFacts.ts do today: the whole file as a blob, then as bytes.
    const res = await fetch(url, { headers })
    if (!res.ok) throw new Error(COPY.errors.status(res.status))
    const blob = await res.blob()
    const record = watch?.records.at(-1)
    if (record) record.bytes = blob.size
    result.sizeBytes = blob.size
    result.sizeSource = 'blob'
    return pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
  }
  // transport: the first range tells us whether ranges work and how long the file is.
  const first = await fetch(url, { headers: { ...headers, Range: `bytes=0-${chunk - 1}` } })
  if (first.status === 200) {
    void first.body?.cancel()
    throw new Error(COPY.errors.rangeIgnored)
  }
  if (first.status !== 206) throw new Error(COPY.errors.badRangeStatus(first.status))
  const initial = await bodyBytes(first)
  let length = parseContentRange(first.headers.get('Content-Range'))?.total ?? null
  if (length !== null) {
    result.sizeSource = 'content-range'
  } else {
    const sizeUrl = sizeUrlFor(url)
    if (sizeUrl) {
      const res = await fetch(sizeUrl, { headers })
      if (!res.ok) throw new Error(COPY.errors.status(res.status))
      const body = JSON.parse(new TextDecoder().decode(await bodyBytes(res))) as { size?: string }
      length = parseWholeNumber(body.size ?? '')
      if (length !== null) result.sizeSource = 'size-request'
    }
    if (length === null && input.typedSize !== null) {
      length = input.typedSize
      result.sizeSource = 'typed'
    }
  }
  if (length === null) throw new Error(COPY.errors.noLength)
  result.sizeBytes = length
  const transport = new FetchRangeTransport(length, initial, url, headers, fail)
  return pdfjs.getDocument({ range: transport, disableAutoFetch: true, disableStream: true, rangeChunkSize: chunk })
}

async function drawPage(doc: PDFDocumentProxy, pageNumber: number) {
  const page = await doc.getPage(pageNumber)
  try {
    const viewport = page.getViewport({ scale: 1.5 })
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    await page.render({ canvas, viewport }).promise
  } finally {
    page.cleanup()
  }
}

async function runSpike(input: RunInput): Promise<SpikeResult> {
  const result: SpikeResult = {
    startedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    pdfjsVersion: pdfjs.version,
    crossOriginIsolated: window.crossOriginIsolated,
    mode: input.mode,
    url: input.url,
    chunkBytes: input.chunk,
    sentAuthorization: input.token !== '',
    sizeBytes: null, sizeSource: null, numPages: null, ranges: null, firstResponse: null,
    openMs: null, firstPageMs: null, beforeFirstPage: null, outline: null, pageN: null, total: null,
    jsHeap: null, tabMemoryBytes: null, requests: [], error: null,
  }
  const headers: Record<string, string> = input.token ? { Authorization: `Bearer ${input.token}` } : {}
  const records: RequestRecord[] = []
  const t0 = performance.now()
  watch = { url: input.url, sizeUrl: sizeUrlFor(input.url), startedAt: t0, records, countBody: input.mode !== 'whole-data' }
  let peakHeap = heapNow()
  const sampler = window.setInterval(() => {
    const now = heapNow()
    if (now !== null && (peakHeap === null || now > peakHeap)) peakHeap = now
  }, 100)
  // A failed range request has no way back through pdf.js: it ends the run from outside.
  let failRun: (error: unknown) => void = () => {}
  const transportFailed = new Promise<never>((_, reject) => { failRun = reject })
  transportFailed.catch(() => {})
  const step = <T,>(work: Promise<T>) => Promise.race([work, transportFailed])
  const since = (from: number) => Math.round(performance.now() - from)
  const delta = (fromCount: number): RequestTotals => totals(records.slice(fromCount))

  try {
    await openTask?.destroy()
    openTask = null
    setStatus(COPY.opening)
    openTask = await step(openPdf(input, headers, result, failRun))
    const doc = await step(openTask.promise)
    result.openMs = since(t0)
    result.numPages = doc.numPages

    setStatus(COPY.drawing(1))
    await step(drawPage(doc, 1))
    result.firstPageMs = since(t0)
    result.beforeFirstPage = totals(records)

    let mark = records.length
    let from = performance.now()
    const outline = await step(doc.getOutline())
    result.outline = { ms: since(from), topLevelItems: outline?.length ?? 0, fetched: delta(mark) }

    if (input.page > doc.numPages) throw new Error(COPY.errors.pageTooHigh(input.page, doc.numPages))
    setStatus(COPY.drawing(input.page))
    mark = records.length
    from = performance.now()
    await step(drawPage(doc, input.page))
    result.pageN = { page: input.page, ms: since(from), fetched: delta(mark) }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }

  window.clearInterval(sampler)
  watch = null
  result.requests = records
  result.total = totals(records)
  result.ranges = rangeVerdict(records)
  const first = records.find((r) => r.kind === 'bytes')
  if (first) {
    result.firstResponse = { status: first.status, acceptRanges: first.acceptRanges, contentRange: first.contentRange, contentLength: first.contentLength }
    if (result.sizeBytes === null) {
      const length = parseWholeNumber(first.contentLength ?? '')
      if (length !== null) {
        result.sizeBytes = length
        result.sizeSource = 'content-length'
      }
    }
  }
  const endHeap = heapNow()
  if (peakHeap !== null && endHeap !== null) result.jsHeap = { peakBytes: Math.max(peakHeap, endHeap), endBytes: endHeap }
  if (input.tabMemory && measureTab && window.crossOriginIsolated && !result.error) {
    setStatus(COPY.measuring)
    const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 30_000))
    const measured = await Promise.race([measureTab().catch(() => null), timeout])
    result.tabMemoryBytes = measured?.bytes ?? null
  }
  return result
}

// --- The page --------------------------------------------------------------------------------
function setStatus(text: string) {
  statusLine.textContent = text
}

function setPhase(phase: Phase) {
  document.body.dataset.spike = phase
  startButton.disabled = phase === 'running'
}

function showResult(result: SpikeResult) {
  const V = COPY.values
  const rows: [string, string][] = [[COPY.rows.mode, COPY.modes[result.mode]]]
  if (result.numPages !== null) rows.push([COPY.rows.pages, V.number(result.numPages)])
  if (result.sizeBytes !== null && result.sizeSource) rows.push([COPY.rows.size, V.size(result.sizeBytes, COPY.sizeSources[result.sizeSource])])
  if (result.ranges) rows.push([COPY.rows.ranges, V.verdict[result.ranges]])
  if (result.firstResponse) {
    const f = result.firstResponse
    rows.push([COPY.rows.firstResponse, V.firstResponse(f.status, f.acceptRanges, f.contentRange, f.contentLength)])
  }
  if (result.openMs !== null) rows.push([COPY.rows.open, V.milliseconds(result.openMs)])
  if (result.firstPageMs !== null) rows.push([COPY.rows.firstPage, V.milliseconds(result.firstPageMs)])
  if (result.beforeFirstPage) rows.push([COPY.rows.beforeFirstPage, V.fetched(result.beforeFirstPage)])
  if (result.outline) rows.push([COPY.rows.outline, V.outline(result.outline.ms, result.outline.topLevelItems, result.outline.fetched)])
  if (result.pageN) rows.push([COPY.rows.pageN(result.pageN.page), V.timedFetch(result.pageN.ms, result.pageN.fetched)])
  if (result.total) rows.push([COPY.rows.total, V.fetched(result.total)])
  rows.push([COPY.rows.heap, result.jsHeap ? V.heap(result.jsHeap.peakBytes, result.jsHeap.endBytes) : V.noHeap])
  rows.push([COPY.rows.tab, result.tabMemoryBytes !== null ? V.megabytes(result.tabMemoryBytes) : V.noTab])
  rowsBody.replaceChildren(...rows.map(([label, value]) => {
    const tr = document.createElement('tr')
    const th = document.createElement('th')
    th.scope = 'row'
    th.textContent = label
    const td = document.createElement('td')
    td.textContent = value
    tr.append(th, td)
    return tr
  }))
  jsonBox.value = JSON.stringify(result, null, 2)
  jsonBox.hidden = false
  copyButton.disabled = false
}

function readInput(): RunInput | string {
  const url = urlInput.value.trim()
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return COPY.badUrl
  const page = parseWholeNumber(pageInput.value)
  if (page === null) return COPY.badPage
  const chunk = parseWholeNumber(chunkInput.value, 1024)
  if (chunk === null) return COPY.badChunk
  const typedSize = sizeInput.value.trim() === '' ? null : parseWholeNumber(sizeInput.value)
  if (sizeInput.value.trim() !== '' && typedSize === null) return COPY.badSize
  const mode = SPIKE_MODES.find((m) => m === modeSelect.value) ?? 'transport'
  return { url, token: tokenInput.value.trim(), typedSize, mode, page, chunk, tabMemory: memoryCheck.checked }
}

async function start() {
  const input = readInput()
  if (typeof input === 'string') {
    setStatus(input)
    return
  }
  setPhase('running')
  rowsBody.replaceChildren()
  const result = await runSpike(input)
  window.__rangeReadSpike = result
  showResult(result)
  setStatus(result.error ? COPY.failed(result.error) : COPY.finished)
  setPhase(result.error ? 'failed' : 'finished')
}

async function copyResults() {
  try {
    await navigator.clipboard.writeText(jsonBox.value)
    setStatus(COPY.copied)
  } catch {
    setStatus(COPY.copyFailed)
    jsonBox.select()
  }
}

function fillPage() {
  document.title = COPY.title
  byId('spike-title').textContent = COPY.title
  byId('spike-intro').textContent = COPY.intro(pdfjs.version)
  byId('spike-privacy').textContent = COPY.privacy
  byId('spike-url-label').textContent = COPY.urlLabel
  byId('spike-url-hint').textContent = COPY.urlHint
  byId('spike-token-label').textContent = COPY.tokenLabel
  byId('spike-size-label').textContent = COPY.sizeLabel
  byId('spike-size-hint').textContent = COPY.sizeHint
  byId('spike-mode-label').textContent = COPY.modeLabel
  byId('spike-page-label').textContent = COPY.pageLabel
  byId('spike-chunk-label').textContent = COPY.chunkLabel
  byId('spike-memory-label').textContent = COPY.memoryLabel
  startButton.textContent = COPY.start
  copyButton.textContent = COPY.copy
  for (const mode of SPIKE_MODES) modeSelect.add(new Option(COPY.modes[mode], mode))
  pageInput.value = '200'
  chunkInput.value = String(DEFAULT_CHUNK_BYTES)
  setStatus(COPY.notStarted)

  // The address may carry every field but the token: ?url=&mode=&page=&chunk=&size=&memory=1&run=1
  const query = new URLSearchParams(location.search)
  const set = (field: HTMLInputElement | HTMLSelectElement, key: string) => {
    const value = query.get(key)
    if (value !== null) field.value = value
  }
  set(urlInput, 'url')
  set(modeSelect, 'mode')
  set(pageInput, 'page')
  set(chunkInput, 'chunk')
  set(sizeInput, 'size')
  memoryCheck.checked = query.get('memory') === '1'
  startButton.addEventListener('click', () => void start())
  copyButton.addEventListener('click', () => void copyResults())
  if (query.get('run') === '1') void start()
}

fillPage()
