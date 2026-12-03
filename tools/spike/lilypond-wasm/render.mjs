// The page-start pass loop, as compile_lilypond_with_page_starts runs it in /app.py,
// against an injected compiler ({ compile(source, options) }) so Node and the browser share it.
import { wrapperContent } from './charts.mjs'
import { parsePageStarts, renderSettings, nextAction, RECOMPILE, PRUNE, REVERT } from './passes.mjs'

export const WRAPPER_NAME = 'Generated/score.ly'
export const SETTINGS_NAME = 'Generated/pagestart-settings.ly'
export const REPORT_FILE = '/output/score.pagestarts'
export const PAGE_START_INCLUDE = '/input/lilypond/page-start-clef-key.ily'

const decoder = new TextDecoder()

/** Everything one chart needs: the Include tree, the page-start include, and its own Core file. */
export function filesFor(chart, sources) {
  const files = {}
  for (const [path, text] of Object.entries(sources)) {
    if (path.startsWith('Include/') || path.startsWith('lilypond/') || path === `Core/${chart.core}`)
      files[path] = text
  }
  return files
}

export async function renderChart(compiler, chart, sources, now = () => performance.now()) {
  const base = filesFor(chart, sources)
  const source = wrapperContent(chart)
  const passes = []
  const pdfs = {}
  let locations = []
  let passNumber = 1
  let pruning = false
  let finalAction
  let shippedPass

  for (;;) {
    const files = { ...base, [SETTINGS_NAME]: renderSettings(REPORT_FILE, locations, PAGE_START_INCLUDE) }
    const info = { passNumber, exitCode: 0, locationsIn: locations }
    const started = now()
    let result
    try {
      result = await compiler.compile(source, {
        format: 'pdf', filename: WRAPPER_NAME, files, includeSettings: SETTINGS_NAME,
      })
    } catch (error) {
      info.ms = Math.round(now() - started)
      info.exitCode = typeof error.exitCode === 'number' ? error.exitCode : -1
      // Name, message and stack are kept apart: on WebKit the stack does not contain the message.
      const message = String(error.message ?? error)
      info.errorName = String(error.name ?? '')
      info.errorHead = message.slice(0, 300)
      info.error = message.slice(-4000)
      info.errorStack = String(error.stack ?? '').slice(0, 2000)
      info.pdfBytes = 0
      passes.push(info)
      finalAction = passNumber === 1 ? 'failed' : 'fell-back'
      shippedPass = 1
      break
    }
    info.ms = Math.round(now() - started)
    const pdf = result.files['score.pdf']
    pdfs[passNumber] = pdf
    info.pdfBytes = pdf ? pdf.length : 0

    let starts
    const sidecar = result.files['score.pagestarts']
    if (!sidecar) info.sidecarProblem = 'missing'
    else {
      try {
        starts = parsePageStarts(decoder.decode(sidecar))
        info.sidecarPages = starts.pages
        info.sidecarStarts = starts.starts
      } catch (error) {
        info.sidecarProblem = error.message
      }
    }
    passes.push(info)

    if (!starts) {
      finalAction = 'fell-back'
      shippedPass = 1
      break
    }
    const action = nextAction(passNumber, locations, starts, pruning)
    if (action.kind === RECOMPILE || action.kind === PRUNE) {
      pruning = action.kind === PRUNE
      locations = action.locations
      passNumber += 1
      continue
    }
    finalAction = action.kind
    shippedPass = action.kind === REVERT ? passNumber - 1 : passNumber
    break
  }
  return { id: chart.id, passes, finalAction, shippedPass, pdf: pdfs[shippedPass] }
}
