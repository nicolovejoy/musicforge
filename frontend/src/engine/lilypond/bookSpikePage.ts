// Shell of the book spike page (#1014, frontend/engine/book-spike.html). Start loads the engine and
// compiles one book of N songs twice; each pass lands in the table with its time, size and page
// count. One link to a PDF goes up when the run has ended: pass two's, the book (pdfToOffer).
// Pass two's blank pages come from pass one's PDF, and pass two is not
// run when pass one fails (runBookPasses). The decisions are in bookSpikeLogic.ts, the strings in
// bookSpikeCopy.ts. body[data-spike] is idle, running, finished or failed.
import jobsUrl from './soakJobs.json?url'
import { createLilyPondEngine, type LilyPondEngine } from './lilypondEngineClient'
import { ENGINE_BUILD } from './lilypondEngineLogic'
import { BOOK_SPIKE_COPY as COPY } from './bookSpikeCopy'
import {
  DEFAULT_SONGS,
  bookSpikeJson,
  parseSongCount,
  pdfToOffer,
  runBookPasses,
  type BookPasses,
  type BookSpikePhase,
  type BookSpikeRow,
} from './bookSpikeLogic'
import { errorText, type SoakJobList } from './soakLogic'

/** One book of 30 songs is far past the client's 60 s default for one chart. */
const BOOK_COMPILE_TIMEOUT_MS = 20 * 60 * 1000

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const countInput = byId<HTMLInputElement>('spike-count')
const startButton = byId<HTMLButtonElement>('spike-start')
const copyButton = byId<HTMLButtonElement>('spike-copy')
const statusLine = byId<HTMLParagraphElement>('spike-status')
const fallback = byId<HTMLTextAreaElement>('spike-fallback')
const rowsBody = byId<HTMLTableSectionElement>('spike-rows')
const links = byId<HTMLParagraphElement>('spike-links')

const NO_PASSES: BookPasses = { rows: [], starts: null, blankBefore: null, bookmarks: null }
let passes: BookPasses = NO_PASSES
let run = { startedAt: '', songs: DEFAULT_SONGS, loadMs: null as number | null, lilypondDataCommit: null as string | null }
let pdfUrls: string[] = []

function setPhase(phase: 'idle' | 'running' | 'finished' | 'failed') {
  document.body.dataset.spike = phase
  startButton.disabled = phase === 'running'
  countInput.disabled = phase === 'running'
}

function appendRow(row: BookSpikeRow) {
  const tr = document.createElement('tr')
  if (!row.ok) tr.className = 'fail'
  const cells: [string, boolean][] = [
    [String(row.pass), true],
    [COPY.milliseconds(row.ms), true],
    [COPY.number(row.bytes), true],
    [COPY.number(row.pages), true],
    [row.ok ? COPY.ok : COPY.fail(row.error ?? ''), false],
  ]
  for (const [text, numeric] of cells) {
    const td = document.createElement('td')
    td.textContent = text
    if (numeric) td.className = 'num'
    tr.append(td)
  }
  rowsBody.append(tr)
}

/** The one link, put up when the run has ended (pdfToOffer): never pass one's PDF beside a running pass two. */
function showPdfLink(pass: 1 | 2, pdf: Uint8Array) {
  const url = URL.createObjectURL(new Blob([pdf.slice()], { type: 'application/pdf' }))
  pdfUrls.push(url)
  const a = document.createElement('a')
  a.href = url
  a.target = '_blank'
  a.rel = 'noopener'
  a.textContent = pass === 2 ? COPY.openBook : COPY.openPassOne
  links.append(a)
}

async function start() {
  const songs = parseSongCount(countInput.value)
  if (songs === null) {
    statusLine.textContent = COPY.badCount
    return
  }
  passes = NO_PASSES
  run = { startedAt: new Date().toISOString(), songs, loadMs: null, lilypondDataCommit: null }
  rowsBody.replaceChildren()
  links.replaceChildren()
  for (const url of pdfUrls) URL.revokeObjectURL(url)
  pdfUrls = []
  fallback.hidden = true
  copyButton.disabled = true
  setPhase('running')
  let engine: LilyPondEngine | undefined
  let wakeLock: WakeLockSentinel | undefined
  try {
    wakeLock = await navigator.wakeLock?.request('screen').catch(() => undefined)
    statusLine.textContent = COPY.loading
    const response = await fetch(jobsUrl)
    if (!response.ok) throw new Error(`${jobsUrl}: HTTP ${response.status}`)
    const list = (await response.json()) as SoakJobList
    run.lilypondDataCommit = list.generatedFrom.lilypondDataCommit
    engine = createLilyPondEngine({ compileTimeoutMs: BOOK_COMPILE_TIMEOUT_MS })
    const loadStarted = performance.now()
    await engine.load()
    run.loadMs = Math.round(performance.now() - loadStarted)
    const loaded = engine
    const loadMs = run.loadMs
    const pdfs = new Map<number, Uint8Array>()
    passes = await runBookPasses({
      list,
      title: COPY.bookTitle,
      contentsTitle: COPY.contentsBookmark,
      count: songs,
      now: () => performance.now(),
      compile: async (input) => {
        await loaded.load() // a no-op unless the worker was replaced after a failure
        return (await loaded.compile(input)).pdf
      },
      onPass: (pass) => {
        statusLine.textContent = `${COPY.loaded(loadMs)} ${COPY.running(pass, songs)}`
      },
      onRow: (row, pdf, running) => {
        passes = running // so Copy holds pass one's row and starts while pass two compiles
        if (pdf) pdfs.set(row.pass, pdf)
        appendRow(row)
        copyButton.disabled = false
      },
    })
    const offered = pdfToOffer(passes)
    const offeredPdf = offered === null ? undefined : pdfs.get(offered)
    if (offered !== null && offeredPdf) showPdfLink(offered, offeredPdf)
    const finished = COPY.finished(passes.rows.filter((row) => !row.ok).length, passes.rows.length)
    const bookmarkError = passes.bookmarks?.error
    statusLine.textContent = bookmarkError === undefined ? finished : `${finished} ${COPY.noBookmarks(bookmarkError)}`
    setPhase('finished')
  } catch (error) {
    statusLine.textContent = COPY.setupFailed(errorText(error))
    setPhase('failed')
  } finally {
    engine?.dispose()
    await wakeLock?.release().catch(() => undefined)
  }
}

async function copyResults() {
  const phase = (document.body.dataset.spike ?? 'idle') as BookSpikePhase
  const json = bookSpikeJson({ build: ENGINE_BUILD, userAgent: navigator.userAgent, ...run, phase }, passes)
  try {
    await navigator.clipboard.writeText(json)
    fallback.hidden = true
    statusLine.textContent = phase === 'running' ? COPY.copiedEarly : COPY.copied
  } catch {
    fallback.value = json
    fallback.hidden = false
    fallback.select()
    statusLine.textContent = COPY.copyFailed
  }
}

document.title = COPY.title
byId('spike-title').textContent = COPY.title
byId('spike-intro').textContent = COPY.intro(ENGINE_BUILD)
byId('spike-keep-awake').textContent = COPY.keepAwake
byId('spike-count-label').textContent = COPY.countLabel
countInput.value = String(DEFAULT_SONGS)
startButton.textContent = COPY.start
copyButton.textContent = COPY.copy
const head = byId('spike-head')
for (const label of COPY.columns) {
  const th = document.createElement('th')
  th.scope = 'col'
  th.textContent = label
  head.append(th)
}
statusLine.textContent = COPY.notStarted
startButton.addEventListener('click', () => void start())
copyButton.addEventListener('click', () => void copyResults())
