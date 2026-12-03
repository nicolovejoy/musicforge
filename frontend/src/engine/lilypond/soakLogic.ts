// Pure parts of the Gate C soak page (render on device, #834, Task 3.6; the page is
// frontend/engine/soak.html, its shell soakPage.ts). Job rotation, the compile input (the
// engraver's pass one at the Core's own key), the pass rule, the session's rows and the summary.
// The Node twin is scripts/lilypond-engine/soak.mjs, which judges size against a native Cairo
// baseline; a browser tab has none, so here a job's size is judged against its first PDF this session.
import { PAGE_START_INCLUDE_NAME, REPORT_FILE, SETTINGS_NAME, WRAPPER_NAME } from './engraver'
import { concertToWritten } from './keyArithmetic'
import { LilyPondEngineError, type CompileInput } from './lilypondEngineLogic'
import { renderSettings } from './pageStartPasses'
import { SOAK_COPY } from './soakCopy'
import { generateWrapperContent, renderOctave } from './wrapperLogic'

/** Gate C's done-test (plan Task 4.1): 300 compiles in one Safari tab session, 0 failures. */
export const DEFAULT_COUNT = 300
const MAX_COUNT = 100_000
/** A compile's size may differ from the first compile of the same job by at most this percent. */
export const SIZE_TOLERANCE_PERCENT = 2
/** Every soak compile is pass one; the column is there so a row reads like soak.mjs's. */
const FIRST_PASS = 1
const PDF_MAGIC = '%PDF-'

/** One public-domain Core at its catalog default key (scripts/lilypond-engine/soak-jobs.mjs). */
export interface SoakJob {
  title: string
  chartId: string
  /** The Core's file name under Core/. */
  core: string
  /** The catalog's default key, concert, LilyPond name ('ef', 'dm'). */
  key: string
  /** The catalog's whatkey_octave. */
  baseOctave: number
  coreText: string
}

/** soakJobs.json: the jobs plus every Include/ file, keyed by its path under Include/. */
export interface SoakJobList {
  generatedFrom: { catalogPublicStandard: number; catalogBuiltAt: string; lilypondDataCommit: string; rule: string }
  includes: Readonly<Record<string, string>>
  jobs: readonly SoakJob[]
}

/**
 * What the page saw around one compile, so a failed run says whether the engine or the tab gave
 * out (the oldest iPad's first run, 2026-11-13, could not: 34 timeouts in a row and no cause).
 */
export interface SoakRowNotes {
  /** Workers started so far this session; it goes up by one after a timeout or a crash. */
  workers?: number
  /** Time a replacement worker took to load the engine before this compile. Counted in `ms`. */
  loadMs?: number
  /** The tab was hidden at some point during this row. */
  hidden?: boolean
  /** Where a failed row stopped: loading the engine into a new worker, or the compile itself. */
  stage?: 'load' | 'compile'
}

export interface SoakRow extends SoakRowNotes {
  index: number
  chart: string
  pass: number
  ms: number
  bytes: number | null
  ok: boolean
  error?: string
}

/** Something that happened to the tab during the run, in milliseconds since Start. */
export interface SoakEvent {
  at: number
  type: string
  detail?: string
}

/** The engine client's counts at copy time (EngineStats). */
export interface SoakEngineCounts {
  compiles: number
  failures: number
  workersStarted: number
  loads: number
}

export interface SoakState {
  rows: readonly SoakRow[]
  /** Bytes of the first PDF each job produced this session, by chart id. */
  firstBytes: Readonly<Record<string, number>>
}

export interface SoakSummary {
  done: number
  failed: number
  slowest: { index: number; chart: string; ms: number } | null
}

export type Verdict = { ok: true } | { ok: false; reason: string }

/** The job for compile `index` (0-based): the list in rotation. */
export function jobAt(jobs: readonly SoakJob[], index: number): SoakJob {
  if (jobs.length === 0) throw new Error(SOAK_COPY.noJobs)
  return jobs[index % jobs.length]
}

/**
 * The engraver's pass one (engraveWithPageStarts) for a job: the app's wrapper for a concert-pitch
 * treble rendition at the Core's own key, and the files map renderChart builds (Include/*, the
 * Core, the page-start include, and the page-start settings with no locations).
 */
export function compileInputFor(list: SoakJobList, job: SoakJob, pageStartInclude: string): CompileInput {
  const clef = 'treble'
  const source = generateWrapperContent({
    coreInclude: `../Core/${job.core}`,
    writtenKey: concertToWritten(job.key, 'C'),
    clef,
    renderOctave: renderOctave(0, job.baseOctave, clef, 'standard'),
  })
  const files: Record<string, string> = {}
  for (const [name, text] of Object.entries(list.includes)) files[`Include/${name}`] = text
  files[`Core/${job.core}`] = job.coreText
  files[PAGE_START_INCLUDE_NAME] = pageStartInclude
  files[SETTINGS_NAME] = renderSettings(REPORT_FILE, [], `/input/${PAGE_START_INCLUDE_NAME}`)
  return { source, files, filename: WRAPPER_NAME, includeSettings: SETTINGS_NAME }
}

/** The pass rule: a PDF, and within 2% of the size of the job's first PDF this session (if any). */
export function judgeOutput(pdf: Uint8Array, firstBytes: number | undefined): Verdict {
  const head = String.fromCharCode(...pdf.subarray(0, PDF_MAGIC.length))
  if (head !== PDF_MAGIC) return { ok: false, reason: SOAK_COPY.notAPdf(head) }
  if (firstBytes === undefined) return { ok: true }
  // In whole numbers, so exactly 2% passes (1020 / 1000 - 1 is a hair over 0.02 in floats).
  const diff = Math.abs(pdf.length - firstBytes)
  if (diff * 100 <= firstBytes * SIZE_TOLERANCE_PERCENT) return { ok: true }
  const off = (diff / firstBytes) * 100
  return { ok: false, reason: SOAK_COPY.sizeOff(pdf.length, off.toFixed(1), firstBytes) }
}

export function emptySoakState(): SoakState {
  return { rows: [], firstBytes: {} }
}

/** Only what happened goes on the row: no reload, a tab in front and no stage leave no key. */
function rowNotes(notes: SoakRowNotes | undefined): SoakRowNotes {
  if (!notes) return {}
  return {
    ...(notes.workers === undefined ? {} : { workers: notes.workers }),
    ...(notes.loadMs === undefined ? {} : { loadMs: notes.loadMs }),
    ...(notes.hidden ? { hidden: true } : {}),
    ...(notes.stage === undefined ? {} : { stage: notes.stage }),
  }
}

export function soakEvent(at: number, type: string, detail?: string): SoakEvent {
  return { at: Math.round(at), type, ...(detail === undefined ? {} : { detail }) }
}

/** The page ticks once a second; a tick this late means the tab's own timers were held. */
export const STALL_MS = 5000

/** The length of the gap when a heartbeat arrives more than STALL_MS after the last, else null. */
export function heartbeatStall(lastBeat: number, now: number): number | null {
  const gap = now - lastBeat
  return gap > STALL_MS ? Math.round(gap) : null
}

export function recordCompile(
  state: SoakState,
  result: { index: number; job: SoakJob; ms: number; pdf: Uint8Array; notes?: SoakRowNotes },
): SoakState {
  const { index, job, ms, pdf } = result
  const first = state.firstBytes[job.chartId]
  const verdict = judgeOutput(pdf, first)
  const row: SoakRow = {
    index, chart: job.title, pass: FIRST_PASS, ms, bytes: pdf.length, ok: verdict.ok,
    ...(verdict.ok ? {} : { error: verdict.reason }),
    ...rowNotes(result.notes),
  }
  // With no size yet, a pass means the output is a PDF: that PDF sets the job's size.
  return {
    rows: [...state.rows, row],
    firstBytes: first === undefined && verdict.ok ? { ...state.firstBytes, [job.chartId]: pdf.length } : state.firstBytes,
  }
}

/** The error text a failed row shows: the engine error's kind and message. */
export function errorText(error: unknown): string {
  if (error instanceof LilyPondEngineError) return `${error.kind}: ${error.message}`
  return error instanceof Error ? error.message : String(error)
}

export function recordFailure(
  state: SoakState,
  result: { index: number; job: SoakJob; ms: number; error: unknown; notes?: SoakRowNotes },
): SoakState {
  const { index, job, ms, error } = result
  const row: SoakRow = {
    index, chart: job.title, pass: FIRST_PASS, ms, bytes: null, ok: false, error: errorText(error),
    ...rowNotes(result.notes),
  }
  return { rows: [...state.rows, row], firstBytes: state.firstBytes }
}

export function summarize(rows: readonly SoakRow[]): SoakSummary {
  let slowest: SoakRow | null = null
  for (const row of rows) if (!slowest || row.ms > slowest.ms) slowest = row
  return {
    done: rows.length,
    failed: rows.filter((row) => !row.ok).length,
    slowest: slowest ? { index: slowest.index, chart: slowest.chart, ms: slowest.ms } : null,
  }
}

/** What "Copy results" puts on the clipboard. */
export function resultsJson(run: {
  build: string
  userAgent: string
  startedAt: string
  count: number
  /** Which Cores were compiled (generatedFrom.lilypondDataCommit); null when the list was not fetched. */
  lilypondDataCommit: string | null
  rows: readonly SoakRow[]
  engine: SoakEngineCounts | null
  events: readonly SoakEvent[]
}): string {
  const { build, userAgent, startedAt, count, lilypondDataCommit, rows, engine, events } = run
  return JSON.stringify({ build, userAgent, startedAt, count, lilypondDataCommit, summary: summarize(rows), engine, events, rows }, null, 1)
}

/** The count field: a whole number from 1 up, else null. */
export function parseCount(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const count = Number(trimmed)
  return count >= 1 && count <= MAX_COUNT ? count : null
}
