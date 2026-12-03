// Shell of the Gate C soak page (frontend/engine/soak.html). Never runs on its own: Start begins
// a session of N compiles through the typed client, each row lands in the table as it finishes,
// and Copy results puts the table on the clipboard as JSON. The decisions are in soakLogic.ts,
// the strings in soakCopy.ts. body[data-soak] is idle, running, finished or failed.
import jobsUrl from './soakJobs.json?url'
import { createLilyPondEngine, type LilyPondEngine } from './lilypondEngineClient'
import { ENGINE_BUILD, pageStartIncludeUrl } from './lilypondEngineLogic'
import { SOAK_COPY } from './soakCopy'
import {
  DEFAULT_COUNT,
  compileInputFor,
  emptySoakState,
  errorText,
  heartbeatStall,
  jobAt,
  parseCount,
  recordCompile,
  recordFailure,
  resultsJson,
  soakEvent,
  summarize,
  type SoakEngineCounts,
  type SoakEvent,
  type SoakJobList,
  type SoakRow,
  type SoakState,
} from './soakLogic'

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const countInput = byId<HTMLInputElement>('soak-count')
const startButton = byId<HTMLButtonElement>('soak-start')
const copyButton = byId<HTMLButtonElement>('soak-copy')
const statusLine = byId<HTMLParagraphElement>('soak-status')
const summaryLine = byId<HTMLParagraphElement>('soak-summary')
const fallback = byId<HTMLTextAreaElement>('soak-fallback')
const rowsBody = byId<HTMLTableSectionElement>('soak-rows')

let state: SoakState = emptySoakState()
let events: readonly SoakEvent[] = []
let engineCounts: SoakEngineCounts | null = null
let run = { startedAt: '', count: DEFAULT_COUNT, lilypondDataCommit: null as string | null }
let jobList: Promise<SoakJobList> | undefined

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response
}

function loadJobList(): Promise<SoakJobList> {
  if (jobList) return jobList
  const attempt = fetchOk(jobsUrl).then((response) => response.json() as Promise<SoakJobList>)
  jobList = attempt
  attempt.catch(() => {
    if (jobList === attempt) jobList = undefined // a failed fetch is tried again on Start
  })
  return attempt
}

function setPhase(phase: 'idle' | 'running' | 'finished' | 'failed') {
  document.body.dataset.soak = phase
  const running = phase === 'running'
  startButton.disabled = running
  countInput.disabled = running
}

function appendRow(row: SoakRow) {
  const tr = document.createElement('tr')
  if (!row.ok) tr.className = 'fail'
  const cells: [string, boolean][] = [
    [String(row.index), true],
    [row.chart, false],
    [String(row.pass), true],
    [SOAK_COPY.milliseconds(row.ms), true],
    [SOAK_COPY.bytes(row.bytes), true],
    [row.ok ? SOAK_COPY.ok : SOAK_COPY.fail(row.error ?? ''), false],
  ]
  for (const [text, numeric] of cells) {
    const td = document.createElement('td')
    td.textContent = text
    if (numeric) td.className = 'num'
    tr.append(td)
  }
  rowsBody.append(tr)
}

/**
 * Watches the tab for the length of a run and writes what it sees to `events`: the tab hidden or
 * shown, the page frozen or put away, the screen wake lock taken, lost or refused, and any gap in
 * a one-second heartbeat (the tab's own timers were held). The wake lock is taken again each time
 * the tab comes back, since the browser drops it when the tab is hidden. Returns the stop function.
 */
function watchTab(startedMs: number, onHidden: () => void): () => Promise<void> {
  const note = (type: string, detail?: string) => {
    events = [...events, soakEvent(performance.now() - startedMs, type, detail)]
  }
  let wakeLock: WakeLockSentinel | undefined
  let stopped = false
  const onRelease = () => note('wake-lock-released')
  async function keepScreenOn() {
    if (!navigator.wakeLock) return note('wake-lock-unavailable')
    try {
      const lock = await navigator.wakeLock.request('screen')
      if (stopped) return void lock.release().catch(() => undefined)
      wakeLock = lock
      lock.addEventListener('release', onRelease)
      note('wake-lock-held')
    } catch (error) {
      note('wake-lock-refused', errorText(error))
    }
  }
  const onVisibility = () => {
    note(document.hidden ? 'hidden' : 'visible')
    if (document.hidden) onHidden()
    else void keepScreenOn()
  }
  const pageEvents = ['pagehide', 'pageshow'] as const
  const documentEvents = ['freeze', 'resume'] as const
  const onPageEvent = (event: Event) => note(event.type)
  let lastBeat = performance.now()
  const heartbeat = setInterval(() => {
    const now = performance.now()
    const stall = heartbeatStall(lastBeat, now)
    if (stall !== null) note('stall', `${stall} ms without a timer tick`)
    lastBeat = now
  }, 1000)
  document.addEventListener('visibilitychange', onVisibility)
  for (const type of pageEvents) window.addEventListener(type, onPageEvent)
  for (const type of documentEvents) document.addEventListener(type, onPageEvent)
  if (document.hidden) onVisibility()
  else void keepScreenOn()
  return async () => {
    stopped = true
    clearInterval(heartbeat)
    document.removeEventListener('visibilitychange', onVisibility)
    for (const type of pageEvents) window.removeEventListener(type, onPageEvent)
    for (const type of documentEvents) document.removeEventListener(type, onPageEvent)
    wakeLock?.removeEventListener('release', onRelease)
    await wakeLock?.release().catch(() => undefined)
  }
}

async function start() {
  const count = parseCount(countInput.value)
  if (count === null) {
    statusLine.textContent = SOAK_COPY.badCount
    return
  }
  state = emptySoakState()
  events = []
  engineCounts = null
  run = { startedAt: new Date().toISOString(), count, lilypondDataCommit: null }
  rowsBody.replaceChildren()
  fallback.hidden = true
  copyButton.disabled = true
  summaryLine.textContent = SOAK_COPY.summary(summarize(state.rows), count)
  setPhase('running')
  let hiddenThisRow = false
  const stopWatching = watchTab(performance.now(), () => (hiddenThisRow = true))
  let engine: LilyPondEngine | undefined
  try {
    statusLine.textContent = SOAK_COPY.loadingJobs
    const [list, pageStart] = await Promise.all([loadJobList(), fetchOk(pageStartIncludeUrl()).then((r) => r.text())])
    run.lilypondDataCommit = list.generatedFrom.lilypondDataCommit
    statusLine.textContent = SOAK_COPY.loadingEngine
    engine = createLilyPondEngine()
    await engine.load()
    for (let i = 0; i < count; i += 1) {
      const job = jobAt(list.jobs, i)
      statusLine.textContent = SOAK_COPY.running(i + 1, count, job.title)
      hiddenThisRow = document.hidden
      const started = performance.now()
      const elapsed = () => Math.round(performance.now() - started)
      let stage: 'load' | 'compile' = 'load'
      let loadMs: number | undefined
      try {
        // A no-op while the worker is loaded. After a timeout or a crash the client has replaced the
        // worker, and this is where the new one loads the engine: timed apart from the compile.
        const loadsBefore = engine.stats().loads
        await engine.load()
        if (engine.stats().loads > loadsBefore) loadMs = elapsed()
        stage = 'compile'
        const out = await engine.compile(compileInputFor(list, job, pageStart))
        const notes = { workers: engine.stats().workersStarted, loadMs, hidden: hiddenThisRow }
        state = recordCompile(state, { index: i + 1, job, ms: elapsed(), pdf: out.pdf, notes })
      } catch (error) {
        const notes = { workers: engine.stats().workersStarted, loadMs, hidden: hiddenThisRow, stage }
        state = recordFailure(state, { index: i + 1, job, ms: elapsed(), error, notes })
      }
      engineCounts = engine.stats()
      appendRow(state.rows[state.rows.length - 1])
      summaryLine.textContent = SOAK_COPY.summary(summarize(state.rows), count)
      copyButton.disabled = false
    }
    statusLine.textContent = SOAK_COPY.finished(summarize(state.rows).failed)
    setPhase('finished')
  } catch (error) {
    statusLine.textContent = SOAK_COPY.setupFailed(errorText(error))
    setPhase('failed')
  } finally {
    engine?.dispose()
    await stopWatching()
  }
}

async function copyResults() {
  const json = resultsJson({
    build: ENGINE_BUILD, userAgent: navigator.userAgent, ...run, rows: state.rows, engine: engineCounts, events,
  })
  try {
    await navigator.clipboard.writeText(json)
    fallback.hidden = true
    statusLine.textContent = SOAK_COPY.copied
  } catch {
    fallback.value = json
    fallback.hidden = false
    fallback.select()
    statusLine.textContent = SOAK_COPY.copyFailed
  }
}

document.title = SOAK_COPY.title
byId('soak-title').textContent = SOAK_COPY.title
byId('soak-intro').textContent = SOAK_COPY.introLoading
byId('soak-keep-awake').textContent = SOAK_COPY.keepAwake
byId('soak-count-label').textContent = SOAK_COPY.countLabel
countInput.value = String(DEFAULT_COUNT)
startButton.textContent = SOAK_COPY.start
copyButton.textContent = SOAK_COPY.copy
const head = byId('soak-head')
for (const label of SOAK_COPY.columns) {
  const th = document.createElement('th')
  th.scope = 'col'
  th.textContent = label
  head.append(th)
}
statusLine.textContent = SOAK_COPY.notStarted
startButton.addEventListener('click', () => void start())
copyButton.addEventListener('click', () => void copyResults())
loadJobList().then(
  (list) => (byId('soak-intro').textContent = SOAK_COPY.intro(list.jobs.length, ENGINE_BUILD)),
  () => undefined, // Start fetches it again and says why if it still fails
)
