// The browser side of the engraver parity run (render on device, #834, Task 1.6).
//
//   node frontend/scripts/lilypond-engine/fetch-engine.mjs           (once: assembles the engine)
//   node frontend/scripts/lilypond-engine/parity.mjs --oracle DIR [--cases FILE] [--out DIR]
//        [--port 5182] [--pages 1] [--all] [--limit N]
//
// For each case (parity-cases.mjs; default: the cases file the oracle's index names) that has an
// oracle PDF in --oracle (or every case with --all), builds the wrapper with the browser modules
// (concertToWritten, renderOctave with the catalog's whatkey_octave, generateWrapperContent),
// engraves it with engraveWithPageStarts (the page-start pass loop and the browser crop), and
// writes `<file_base>.pdf` + `<file_base>.json` { pages, pageStarts, crop, outcome, passes, ms,
// wrapper } into --out, or `<file_base>.json` { error: { kind, name, message, exitCode, logs (last
// 40 lines), engineStack } } and no PDF when
// the engrave threw. tools/parity_compare.py then compares --out with --oracle.
//
// Starts Vite on --port (never 5173 or 5180) and opens the engine's source-offer page so the page
// shares the engine's origin, as soak.mjs does; --pages N runs N pages (one engine each) off one
// queue. Headless Edge. Cores and Include come from the lilypond-data checkout (MF_LILYPOND_DATA,
// default the main checkout's), read-only; the page-start include from this repo's lilypond/.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from '@playwright/test'

const FRONTEND = fileURLToPath(new URL('../../', import.meta.url))
const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const DATA = process.env.MF_LILYPOND_DATA ?? '/Users/nico/src/musicforge/lilypond-data'
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1] : fallback
}
const ORACLE = arg('oracle', null)
if (!ORACLE) throw new Error('--oracle DIR is required')
const PORT = Number(arg('port', '5182'))
if (PORT === 5173 || PORT === 5180) throw new Error(`port ${PORT} belongs to another server; use 5182`)
const PAGES = Number(arg('pages', '1'))
const LIMIT = Number(arg('limit', '0'))
const OUT = arg('out', join(FRONTEND, 'node_modules', '.cache', 'lilypond-engine', 'parity-ours'))

async function casesFile() {
  const given = arg('cases', null)
  if (given) return given
  for (const name of (await readdir(ORACLE)).filter((n) => n.startsWith('oracle-index-'))) {
    const index = JSON.parse(await readFile(join(ORACLE, name), 'utf8'))
    if (index.summary?.casesFile) return index.summary.casesFile
  }
  throw new Error(`no --cases and no oracle-index-*.json naming one in ${ORACLE}`)
}

const pin = JSON.parse(await readFile(join(FRONTEND, 'engine', 'lilypond', 'engine-pin.json'), 'utf8'))
const engineDir = join(FRONTEND, 'public', 'engine', 'lilypond', pin.build)
if (!existsSync(join(engineDir, 'manifest.json'))) throw new Error(`no engine at ${engineDir}: run fetch-engine.mjs first`)

const CASES_FILE = await casesFile()
const allCases = JSON.parse(await readFile(CASES_FILE, 'utf8')).cases
let cases = process.argv.includes('--all') ? allCases : allCases.filter((c) => existsSync(join(ORACLE, `${c.file_base}.pdf`)))
if (LIMIT) cases = cases.slice(0, LIMIT)

// The shared files every compile gets: Include/* (recursive, .ily and .ly, as
// tools/spike/lilypond-wasm/sources-node.mjs) and the page-start include.
const shared = {}
for (const name of await readdir(join(DATA, 'Include'), { recursive: true })) {
  if (/\.(ily|ly)$/.test(name)) shared[`Include/${name}`] = await readFile(join(DATA, 'Include', name), 'utf8')
}
shared['lilypond/page-start-clef-key.ily'] = await readFile(join(REPO, 'lilypond', 'page-start-clef-key.ily'), 'utf8')

await mkdir(OUT, { recursive: true })
let next = 0
let finished = 0
const startedAt = Date.now()
const tally = { ok: 0, failed: 0 }

const server = await createServer({
  configFile: join(FRONTEND, 'vite.config.ts'),
  root: FRONTEND,
  clearScreen: false,
  logLevel: 'warn',
  server: { port: PORT, strictPort: true, host: '127.0.0.1' },
  optimizeDeps: { noDiscovery: true, include: [] },
})
await server.listen()
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const consoleErrors = []
let userAgent = null
try {
  const context = await browser.newContext()
  // Handed out one at a time so N pages share one queue; the Core is read here, per case.
  await context.exposeFunction('parityNext', async () => {
    if (next >= cases.length) return null
    const c = cases[next++]
    return { ...c, coreText: await readFile(join(DATA, 'Core', c.core), 'utf8') }
  })
  await context.exposeFunction('parityDone', async (fileBase, pdfBase64, meta) => {
    if (pdfBase64) await writeFile(join(OUT, `${fileBase}.pdf`), Buffer.from(pdfBase64, 'base64'))
    await writeFile(join(OUT, `${fileBase}.json`), JSON.stringify({ file_base: fileBase, ...meta }, null, 1) + '\n')
    finished += 1
    tally[meta.error ? 'failed' : 'ok'] += 1
    if (meta.error) console.log(`  engrave threw: ${fileBase} ${meta.error.kind}: ${meta.error.message.slice(0, 120)}`)
    if (finished % 25 === 0 || finished === cases.length) {
      const s = Math.round((Date.now() - startedAt) / 1000)
      console.log(`${finished}/${cases.length} engraved (${tally.failed} threw) in ${s}s`)
    }
  })

  const runPage = async () => {
    const page = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300))
    })
    page.on('pageerror', (error) => consoleErrors.push(String(error).slice(0, 300)))
    await page.goto(`http://127.0.0.1:${PORT}/engine/lilypond/${pin.build}/index.html`)
    return page.evaluate(async (shared) => {
      const { createLilyPondEngine } = await import('/src/engine/lilypond/lilypondEngineClient.ts')
      const { concertToWritten } = await import('/src/engine/lilypond/keyArithmetic.ts')
      const { generateWrapperContent, renderOctave } = await import('/src/engine/lilypond/wrapperLogic.ts')
      const { engraveWithPageStarts } = await import('/src/engine/lilypond/engraver.ts')
      const engine = createLilyPondEngine()
      const load = await engine.load()
      const toBase64 = (bytes) => {
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        return btoa(binary)
      }
      for (let c = await window.parityNext(); c; c = await window.parityNext()) {
        const wrapper = generateWrapperContent({
          coreInclude: `../Core/${c.core}`,
          writtenKey: concertToWritten(c.concertKey, c.transposition),
          clef: c.clef,
          renderOctave: renderOctave(c.octaveOffset, c.whatkeyOctave, c.clef, c.source),
          params: c.params,
        })
        const started = performance.now()
        try {
          const out = await engraveWithPageStarts(engine, { wrapper, files: { ...shared, [`Core/${c.core}`]: c.coreText } })
          await window.parityDone(c.file_base, toBase64(out.pdf), {
            pages: out.pages,
            pageStarts: out.pageStarts,
            crop: out.crop,
            outcome: out.outcome,
            passes: out.passes,
            shippedPass: out.shippedPass,
            detail: out.detail,
            ms: Math.round(performance.now() - started),
            wrapper,
          })
        } catch (error) {
          await window.parityDone(c.file_base, null, {
            error: {
              kind: error?.kind ?? null,
              name: error?.name ?? null,
              message: String(error?.message ?? error).slice(0, 500),
              exitCode: error?.exitCode ?? null,
              logs: Array.isArray(error?.logs) ? error.logs.slice(-40) : [],
              engineStack: error?.engineStack ? String(error.engineStack).slice(0, 2000) : null,
            },
            ms: Math.round(performance.now() - started),
            wrapper,
          })
        }
      }
      engine.dispose()
      return { load, userAgent: navigator.userAgent }
    }, shared)
  }

  console.log(`${cases.length} cases from ${CASES_FILE}, ${PAGES} page(s), out ${OUT}`)
  const results = await Promise.all(Array.from({ length: Math.max(1, PAGES) }, runPage))
  userAgent = results[0]?.userAgent ?? null
  const summary = {
    startedAt: new Date(startedAt).toISOString(),
    seconds: Math.round((Date.now() - startedAt) / 1000),
    build: pin.build,
    lilypond: pin.lilypond,
    userAgent,
    pages: PAGES,
    cases: cases.length,
    engraved: tally.ok,
    threw: tally.failed,
    casesFile: CASES_FILE,
    sources: DATA,
    consoleErrors: consoleErrors.slice(0, 20),
  }
  await writeFile(join(OUT, 'parity-run.json'), JSON.stringify(summary, null, 1) + '\n')
  console.log(JSON.stringify(summary, null, 1))
} finally {
  await browser.close()
  await server.close()
}
