import { describe, expect, it } from 'vitest'
import { SETTINGS_NAME, WRAPPER_NAME, PAGE_START_INCLUDE_NAME } from './engraver'
import { LilyPondEngineError } from './lilypondEngineLogic'
import {
  DEFAULT_COUNT,
  STALL_MS,
  compileInputFor,
  emptySoakState,
  heartbeatStall,
  jobAt,
  judgeOutput,
  parseCount,
  recordCompile,
  recordFailure,
  resultsJson,
  soakEvent,
  summarize,
  type SoakJob,
  type SoakJobList,
} from './soakLogic'
import { SOAK_COPY } from './soakCopy'
import jobList from './soakJobs.json'

const job = (title: string, extra: Partial<SoakJob> = {}): SoakJob => ({
  title,
  chartId: `neonscribe/${title.toLowerCase()}`,
  core: `${title} - Ly Core - C.ly`,
  key: 'c',
  baseOctave: 0,
  coreText: `% ${title}`,
  ...extra,
})

const pdf = (size: number) => {
  const bytes = new Uint8Array(size)
  bytes.set(new TextEncoder().encode('%PDF-1.5'))
  return bytes
}

const list: SoakJobList = {
  generatedFrom: { catalogPublicStandard: 3, lilypondDataCommit: 'abc', catalogBuiltAt: '2026-11-15T18:34:25', rule: 'public = 1' },
  includes: { 'lead-sheets.ily': '% lead sheets' },
  jobs: [job('A'), job('B'), job('C')],
}

describe('job rotation', () => {
  it('rotates through the job list', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => jobAt(list.jobs, i).title)).toEqual(['A', 'B', 'C', 'A', 'B', 'C', 'A'])
  })

  it('refuses an empty job list', () => {
    expect(() => jobAt([], 0)).toThrow(SOAK_COPY.noJobs)
  })
})

describe('the compile input', () => {
  it('is the engraver pass one at the Core own key: wrapper, Include, Core, page-start include and settings', () => {
    const input = compileInputFor(list, job('Avalon', { core: 'Avalon - Ly Core - F.ly', key: 'f' }), '% page start')
    expect(input.filename).toBe(WRAPPER_NAME)
    expect(input.includeSettings).toBe(SETTINGS_NAME)
    expect(input.source).toContain('whatKey = f\n')
    expect(input.source).toContain('whatClef = "treble"\n')
    expect(input.source).toContain('\\include "../Core/Avalon - Ly Core - F.ly"\n')
    expect(input.files).toMatchObject({
      'Include/lead-sheets.ily': '% lead sheets',
      'Core/Avalon - Ly Core - F.ly': '% Avalon',
      [PAGE_START_INCLUDE_NAME]: '% page start',
    })
    expect(input.files?.[SETTINGS_NAME]).toBe(
      '#(define page-start-report-file "/output/score.pagestarts")\n' +
        "#(define page-start-locations '())\n" +
        '\\include "/input/lilypond/page-start-clef-key.ily"\n',
    )
  })

  it('applies the base octave and drops a minor key to its tonic, as the app wrapper does', () => {
    const input = compileInputFor(list, job('Dark Eyes', { key: 'dm', baseOctave: 1 }), '')
    expect(input.source).toContain("whatKey = d'\n")
    expect(input.source).toContain('bassKey = d\n')
  })
})

describe('the pass rule', () => {
  it('fails a compile whose output is not a PDF', () => {
    const notPdf = new TextEncoder().encode('<html>oops</html>')
    expect(judgeOutput(notPdf, undefined)).toEqual({ ok: false, reason: SOAK_COPY.notAPdf('<html') })
  })

  it('passes the first PDF of a job, which sets the size for the rest', () => {
    expect(judgeOutput(pdf(1000), undefined)).toEqual({ ok: true })
  })

  it('flags a size outside 2% of the session\'s first', () => {
    expect(judgeOutput(pdf(1020), 1000)).toEqual({ ok: true })
    expect(judgeOutput(pdf(980), 1000)).toEqual({ ok: true })
    expect(judgeOutput(pdf(1021), 1000)).toEqual({
      ok: false,
      reason: SOAK_COPY.sizeOff(1021, '2.1', 1000),
    })
    expect(judgeOutput(pdf(979), 1000)).toEqual({
      ok: false,
      reason: SOAK_COPY.sizeOff(979, '2.1', 1000),
    })
  })
})

describe('the session', () => {
  it('records the first PDF of each job as its size and judges later compiles against it', () => {
    let state = emptySoakState()
    state = recordCompile(state, { index: 1, job: job('A'), ms: 1200, pdf: pdf(1000) })
    state = recordCompile(state, { index: 2, job: job('B'), ms: 900, pdf: pdf(5000) })
    state = recordCompile(state, { index: 3, job: job('A'), ms: 800, pdf: pdf(1100) })
    expect(state.firstBytes).toEqual({ 'neonscribe/a': 1000, 'neonscribe/b': 5000 })
    expect(state.rows).toEqual([
      { index: 1, chart: 'A', pass: 1, ms: 1200, bytes: 1000, ok: true },
      { index: 2, chart: 'B', pass: 1, ms: 900, bytes: 5000, ok: true },
      { index: 3, chart: 'A', pass: 1, ms: 800, bytes: 1100, ok: false, error: SOAK_COPY.sizeOff(1100, '10.0', 1000) },
    ])
  })

  it('a job whose first output was not a PDF takes its size from its first PDF', () => {
    let state = emptySoakState()
    state = recordCompile(state, { index: 1, job: job('A'), ms: 10, pdf: new Uint8Array([1, 2, 3]) })
    state = recordCompile(state, { index: 2, job: job('A'), ms: 10, pdf: pdf(1000) })
    expect(state.firstBytes).toEqual({ 'neonscribe/a': 1000 })
    expect(state.rows.map((row) => row.ok)).toEqual([false, true])
  })

  it('records a thrown compile as a failed row with the engine error text', () => {
    const error = new LilyPondEngineError({ kind: 'crash', name: 'RuntimeError', message: 'unreachable', logs: [] })
    const state = recordFailure(emptySoakState(), { index: 4, job: job('C'), ms: 61000, error })
    expect(state.rows).toEqual([{ index: 4, chart: 'C', pass: 1, ms: 61000, bytes: null, ok: false, error: 'crash: unreachable' }])
    expect(state.firstBytes).toEqual({})
  })

  it('summarizes done, failed and the slowest compile', () => {
    let state = emptySoakState()
    state = recordCompile(state, { index: 1, job: job('A'), ms: 1200, pdf: pdf(1000) })
    state = recordFailure(state, { index: 2, job: job('B'), ms: 3400, error: new Error('boom') })
    state = recordCompile(state, { index: 3, job: job('C'), ms: 900, pdf: pdf(10) })
    expect(summarize(state.rows)).toEqual({ done: 3, failed: 1, slowest: { index: 2, chart: 'B', ms: 3400 } })
    expect(summarize([])).toEqual({ done: 0, failed: 0, slowest: null })
  })

  it('puts the table, the summary, the run, the engine counts and the events on the clipboard as JSON', () => {
    const state = recordCompile(emptySoakState(), { index: 1, job: job('A'), ms: 1200, pdf: pdf(1000) })
    const engine = { compiles: 1, failures: 0, workersStarted: 1, loads: 1 }
    const events = [soakEvent(1500.4, 'hidden')]
    const parsed = JSON.parse(resultsJson({ build: '0.2.0-mf2', userAgent: 'UA', startedAt: '2026-11-05T00:00:00.000Z', count: 300, lilypondDataCommit: 'db6de6ff', rows: state.rows, engine, events }))
    expect(parsed).toEqual({
      build: '0.2.0-mf2',
      userAgent: 'UA',
      startedAt: '2026-11-05T00:00:00.000Z',
      count: 300,
      lilypondDataCommit: 'db6de6ff',
      summary: { done: 1, failed: 0, slowest: { index: 1, chart: 'A', ms: 1200 } },
      engine,
      events: [{ at: 1500, type: 'hidden' }],
      rows: state.rows,
    })
  })
})

describe('what a row says about the worker and the tab', () => {
  it('carries the worker count, a reload time and a hidden tab on a passed row', () => {
    const state = recordCompile(emptySoakState(), {
      index: 62, job: job('A'), ms: 2100, pdf: pdf(1000), notes: { workers: 2, loadMs: 410, hidden: true },
    })
    expect(state.rows).toEqual([
      { index: 62, chart: 'A', pass: 1, ms: 2100, bytes: 1000, ok: true, workers: 2, loadMs: 410, hidden: true },
    ])
  })

  it('leaves out what did not happen: no reload, tab in front', () => {
    const state = recordCompile(emptySoakState(), {
      index: 2, job: job('A'), ms: 1700, pdf: pdf(1000), notes: { workers: 1, loadMs: undefined, hidden: false },
    })
    expect(state.rows).toEqual([{ index: 2, chart: 'A', pass: 1, ms: 1700, bytes: 1000, ok: true, workers: 1 }])
  })

  it('says which stage a failed row stopped in', () => {
    const error = new LilyPondEngineError({ kind: 'timeout', name: 'Error', message: 'the engine did not answer load within 300000 ms', logs: [] })
    const state = recordFailure(emptySoakState(), { index: 157, job: job('B'), ms: 300400, error, notes: { workers: 3, stage: 'load' } })
    expect(state.rows).toEqual([
      {
        index: 157, chart: 'B', pass: 1, ms: 300400, bytes: null, ok: false,
        error: 'timeout: the engine did not answer load within 300000 ms', workers: 3, stage: 'load',
      },
    ])
  })
})

describe('the event log', () => {
  it('an event is a whole number of milliseconds since Start, a type and an optional detail', () => {
    expect(soakEvent(12.6, 'visible')).toEqual({ at: 13, type: 'visible' })
    expect(soakEvent(900, 'wake-lock-refused', 'NotAllowedError')).toEqual({ at: 900, type: 'wake-lock-refused', detail: 'NotAllowedError' })
  })

  it('a heartbeat that arrives late is a stall of that length; one on time is not', () => {
    expect(STALL_MS).toBe(5000)
    expect(heartbeatStall(10_000, 11_020)).toBeNull()
    expect(heartbeatStall(10_000, 15_000)).toBeNull()
    expect(heartbeatStall(10_000, 15_001)).toBe(5001)
    expect(heartbeatStall(10_000, 73_456.7)).toBe(63457)
  })
})

describe('the count field', () => {
  it('defaults to 300 and takes a positive whole number', () => {
    expect(DEFAULT_COUNT).toBe(300)
    expect(parseCount('5')).toBe(5)
    expect(parseCount(' 300 ')).toBe(300)
    for (const bad of ['', '0', '-3', '2.5', 'abc', '100001']) expect(parseCount(bad)).toBeNull()
  })
})

describe('the checked-in job list', () => {
  it('holds at most 25 public-domain jobs, each with its Core text, and the Include set', () => {
    const checkedIn = jobList as SoakJobList
    expect(checkedIn.jobs.length).toBeGreaterThan(0)
    expect(checkedIn.jobs.length).toBeLessThanOrEqual(25)
    expect(checkedIn.generatedFrom.rule).toMatch(/public = 1/)
    expect(checkedIn.generatedFrom.lilypondDataCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(checkedIn.generatedFrom.catalogBuiltAt).toMatch(/^\d{4}-\d\d-\d\dT/)
    for (const entry of checkedIn.jobs) {
      expect(entry.coreText.length).toBeGreaterThan(0)
      expect(entry.core).toMatch(/\.ly$/)
    }
    expect(Object.keys(checkedIn.includes)).toContain('lead-sheets.ily')
  })

  it('holds the two-page song with a repeat at the top of page two, from a Core that names its bar lines there (#1044)', () => {
    // The book spike needs it: the Core as it stood on 2026-09-27 lost the repeat start at the page break.
    const checkedIn = jobList as SoakJobList
    const jesusita = checkedIn.jobs.find((entry) => entry.title === 'Jesusita en Chihuahua')
    expect(jesusita).toBeDefined()
    expect(jesusita?.coreText).toMatch(/\\alwaysPageBreak "A'"/)
    expect(checkedIn.includes['utilities.ily']).toMatch(/^alwaysPageBreak =/m)
  })
})
