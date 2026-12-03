// The page-start pass loop in the browser: the twin of compile_lilypond_with_page_starts in
// /app.py (the source of truth). Pass one keeps the server's contract (a compile error is retried
// once without the include; any other pass-one failure propagates); every later pass degrades to
// the best earlier PDF instead of failing. Not wired into any component yet (render on device, #834).
import type { CropBounds } from '@/types/pdf'
import type { LilyPondEngine } from './lilypondEngineClient'
import { LilyPondEngineError, type CompileInput, type CompileOutput } from './lilypondEngineLogic'
import { nextAction, parsePageStarts, renderSettings, type Action, type Location, type PageStarts } from './pageStartPasses'

export const WRAPPER_NAME = 'Generated/score.ly'
export const SETTINGS_NAME = 'Generated/pagestart-settings.ly'
export const REPORT_FILE = '/output/score.pagestarts'
export const PAGE_START_INCLUDE_NAME = 'lilypond/page-start-clef-key.ily'

/** Where REPORT_FILE lands in CompileOutput.files. */
const SIDECAR_KEY = 'score.pagestarts'
/** readPageStarts' reason for a missing sidecar, app.py _SIDECAR_MISSING: the one transient reason. */
const SIDECAR_MISSING = 'wrote no sidecar'
const INCLUDE_PATH = `/input/${PAGE_START_INCLUDE_NAME}`

// app.py PAGE_START_TOTAL_BUDGET_S and PAGE_START_MIN_PASS_S. The budget runs from the start of
// pass one, as on the server. Pass one's own limit (60 s) is the engine's compile timeout.
const TOTAL_BUDGET_MS = 90_000
const MIN_PASS_MS = 5_000

export type PageStartOutcome = 'converged' | 'converged-with-extras' | 'capped' | 'single-page' | 'fell-back' | 'without-include'

export interface EngraveJob {
  wrapper: string
  /** Include/*, Core/<x>.ly and lilypond/page-start-clef-key.ily, as the engine's files map. */
  files: Readonly<Record<string, string | Uint8Array>>
}

export interface EngraveResult {
  pdf: Uint8Array
  pages: number | null
  pageStarts: readonly Location[]
  outcome: PageStartOutcome
  passes: number
  shippedPass: number
  crop: CropBounds | null
  /**
   * The fallback came from the environment, not the score, so a later engrave may do better: the
   * server's PageStartCompile.transient (app.py:2405-2504). True only for outcome 'fell-back'
   * (app.py:2504), and only when the cause was a pass-one sidecar that was missing (app.py:2411), a
   * later pass skipped for lack of budget (app.py:2428), a later pass that timed out or raised
   * (app.py:2435, 2439; here any engine error but 'compile'), or a later pass whose sidecar was
   * missing (app.py:2462). A later pass with no PDF (a 'compile' error here, app.py:2445) or a
   * malformed sidecar is deterministic; a converged, single-page, capped or pruned result never is
   * (app.py:2489, 2504); without-include is not (its one transient case, an unwritable settings
   * file at app.py:2395, has no browser twin).
   */
  transient: boolean
  elapsedMs: number
  detail: string
  logs: readonly string[]
}

export interface EngraveOptions {
  totalBudgetMs?: number
  minPassMs?: number
  now?: () => number
  measureCrop?: (pdf: Uint8Array) => Promise<CropBounds | null>
}

interface Pass {
  passNumber: number
  pdf: Uint8Array
  logs: readonly string[]
  locations: readonly Location[]
  pages: number | null
}

/** The sidecar parsed, or why it could not be (missing or malformed), as app.py _read_page_starts. */
function readPageStarts(out: CompileOutput): PageStarts | string {
  const sidecar = out.files[SIDECAR_KEY]
  if (!sidecar) return SIDECAR_MISSING
  try {
    return parsePageStarts(new TextDecoder().decode(sidecar))
  } catch (error) {
    return `sidecar unreadable (${error instanceof Error ? error.message : String(error)})`
  }
}

const reason = (error: unknown) =>
  error instanceof LilyPondEngineError ? `${error.kind}: ${error.message}` : error instanceof Error ? error.message : String(error)

async function defaultMeasureCrop(pdf: Uint8Array): Promise<CropBounds | null> {
  // Loaded on first use so pdf.js stays out of the engraver's static graph.
  const { measureCrop } = await import('./measureCrop')
  return measureCrop(pdf)
}

export async function engraveWithPageStarts(
  engine: Pick<LilyPondEngine, 'compile'>,
  job: EngraveJob,
  opts: EngraveOptions = {},
): Promise<EngraveResult> {
  const now = opts.now ?? (() => performance.now())
  const totalBudgetMs = opts.totalBudgetMs ?? TOTAL_BUDGET_MS
  const minPassMs = opts.minPassMs ?? MIN_PASS_MS
  const measure = opts.measureCrop ?? defaultMeasureCrop
  const t0 = now()

  const compileInput = (locations: readonly Location[]): CompileInput => ({
    source: job.wrapper,
    files: { ...job.files, [SETTINGS_NAME]: renderSettings(REPORT_FILE, locations, INCLUDE_PATH) },
    filename: WRAPPER_NAME,
    includeSettings: SETTINGS_NAME,
  })

  async function finish(
    shipped: Pass,
    passes: number,
    outcome: PageStartOutcome,
    detail: string,
    transient = false,
  ): Promise<EngraveResult> {
    // Fail-soft, as app.py's crop detection (`except Exception` around detect_bounds): neither a
    // failed import of pdf.js nor a throwing measure may lose a PDF the engine already wrote.
    let crop: CropBounds | null = null
    try {
      crop = await measure(shipped.pdf)
    } catch {
      crop = null
    }
    return {
      pdf: shipped.pdf,
      pages: shipped.pages,
      pageStarts: shipped.locations,
      outcome,
      passes,
      shippedPass: shipped.passNumber,
      crop,
      transient: outcome === 'fell-back' && transient,
      elapsedMs: now() - t0,
      detail,
      logs: shipped.logs,
    }
  }

  // Pass one. Only a compile error (the score, or the include, failed) earns the retry without
  // the include; a timeout, crash or dead worker propagates, as TimeoutExpired does on the server.
  let first: CompileOutput
  try {
    first = await engine.compile(compileInput([]))
  } catch (error) {
    if (!(error instanceof LilyPondEngineError) || error.kind !== 'compile') throw error
    const why = `pass 1 with the page-start include wrote no PDF (${error.message})`
    const plain = await engine.compile({ source: job.wrapper, files: job.files, filename: WRAPPER_NAME })
    return finish({ passNumber: 1, pdf: plain.pdf, logs: plain.logs, locations: [], pages: null }, 1, 'without-include', why)
  }

  let shipped: Pass = { passNumber: 1, pdf: first.pdf, logs: first.logs, locations: [], pages: null }
  let passes = 1
  let detail = ''
  let transient = false

  const firstStarts = readPageStarts(first)
  if (typeof firstStarts === 'string') {
    return finish(shipped, 1, 'fell-back', `pass 1 ${firstStarts}; shipping pass 1`, firstStarts === SIDECAR_MISSING)
  }
  shipped.pages = firstStarts.pages
  const multiPage = firstStarts.pages > 1
  let action: Action = nextAction(1, [], firstStarts)
  let outcome: PageStartOutcome | null = null
  // Set by a prune: the pass that asked for it covers every page start and ships if the pruned
  // pass cannot be trusted (#650 item 3).
  let covered: Pass | null = null

  for (;;) {
    if (action.kind !== 'recompile' && action.kind !== 'prune') {
      if (action.kind === 'capped') outcome = 'capped'
      else if (action.kind === 'revert') {
        shipped = covered ?? shipped
        outcome = 'converged-with-extras'
      } else if (action.kind === 'covered') outcome = 'converged-with-extras'
      else outcome = multiPage ? 'converged' : 'single-page'
      break
    }
    if (action.kind === 'prune') covered = shipped
    const passNumber = passes + 1
    const remaining = totalBudgetMs - (now() - t0)
    if (remaining < minPassMs) {
      detail = `only ${(remaining / 1000).toFixed(1)}s of the ${totalBudgetMs / 1000}s budget left for pass ${passNumber}`
      transient = true
      break
    }
    passes = passNumber
    let out: CompileOutput
    try {
      out = await engine.compile(compileInput(action.locations))
    } catch (error) {
      // Never let a later pass fail the engrave.
      detail = `pass ${passNumber} failed (${reason(error)})`
      // A compile error is the twin of the server's "no PDF" (not transient); a timeout, crash or
      // dead worker is its TimeoutExpired or raised exception (transient).
      transient = !(error instanceof LilyPondEngineError && error.kind === 'compile')
      break
    }
    const starts = readPageStarts(out)
    const thisPass: Pass = {
      passNumber,
      pdf: out.pdf,
      logs: out.logs,
      locations: action.locations,
      pages: typeof starts === 'string' ? null : starts.pages,
    }
    if (typeof starts === 'string') {
      // This pass wrote a PDF, so it is the best so far, unless an earlier pass covers every page start.
      if (covered === null) shipped = thisPass
      detail = `pass ${passNumber} ${starts}`
      transient = starts === SIDECAR_MISSING
      break
    }
    shipped = thisPass
    action = nextAction(passNumber, action.locations, starts, covered !== null)
  }

  if (outcome === null && covered !== null) {
    // The optional pruning pass failed; the pass that asked for it is final, not a fallback.
    shipped = covered
    outcome = 'converged-with-extras'
    detail = `pruning pass ${shipped.passNumber + 1} unusable (${detail}); shipping pass ${shipped.passNumber}`
    transient = false
  } else if (outcome === null) {
    outcome = 'fell-back'
    detail = `${detail}; shipping pass ${shipped.passNumber}`
  }
  return finish(shipped, passes, outcome, detail, transient)
}
