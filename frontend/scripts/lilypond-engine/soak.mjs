// Soak for the LilyPond engine worker: N sequential compiles of real charts through the typed
// client (src/engine/lilypond/lilypondEngineClient.ts), in headless Edge, one page session.
//
//   node frontend/scripts/lilypond-engine/fetch-engine.mjs        (once: assembles the engine)
//   node frontend/scripts/lilypond-engine/soak.mjs [--count 320] [--port 5182] [--out FILE]
//
// Starts Vite on the given port (never 5173 or 5180), opens the engine's source-offer page so
// the page shares the engine's origin, imports the client, loads the engine once and compiles
// the 25 spike renders' first passes in rotation until --count compiles have run. Each PDF must
// start with %PDF- and its size must be within 2% of the native Cairo first pass recorded in
// tools/spike/lilypond-wasm/baseline.json (the spike's "matches native" rule). The chart sources
// come from the lilypond-data checkout (MF_LILYPOND_DATA, default the main checkout's), read-only.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from '@playwright/test'
import { wrapperContent } from '../../../tools/spike/lilypond-wasm/charts.mjs'
import { renderSettings } from '../../../tools/spike/lilypond-wasm/passes.mjs'
import { loadSources } from '../../../tools/spike/lilypond-wasm/sources-node.mjs'

const FRONTEND = fileURLToPath(new URL('../../', import.meta.url))
const SPIKE = fileURLToPath(new URL('../../../tools/spike/lilypond-wasm/', import.meta.url))
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1] : fallback
}
const COUNT = Number(arg('count', '320'))
const PORT = Number(arg('port', '5182'))
if (PORT === 5173 || PORT === 5180) throw new Error(`port ${PORT} belongs to another server; use 5182`)
const OUT = arg('out', join(FRONTEND, 'node_modules', '.cache', 'lilypond-engine', `soak-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))

const pin = JSON.parse(await readFile(join(FRONTEND, 'engine', 'lilypond', 'engine-pin.json'), 'utf8'))
const engineDir = join(FRONTEND, 'public', 'engine', 'lilypond', pin.build)
if (!existsSync(join(engineDir, 'manifest.json'))) throw new Error(`no engine at ${engineDir}: run fetch-engine.mjs first`)

// The chart jobs: the first pass of each spike render, laid out as render.mjs lays it out.
const charts = JSON.parse(await readFile(join(SPIKE, 'charts.json'), 'utf8'))
const baseline = new Map(JSON.parse(await readFile(join(SPIKE, 'baseline.json'), 'utf8')).map((row) => [row.id, row]))
const sources = await loadSources(charts.map((chart) => chart.core))
const shared = Object.fromEntries(Object.entries(sources).filter(([path]) => !path.startsWith('Core/')))
const cores = Object.fromEntries(Object.entries(sources).filter(([path]) => path.startsWith('Core/')))
const settings = renderSettings('/output/score.pagestarts', [], '/input/lilypond/page-start-clef-key.ily')
const jobs = charts.map((chart) => ({
  id: chart.id,
  core: `Core/${chart.core}`,
  source: wrapperContent(chart),
  nativeBytes: baseline.get(chart.id)?.passes[0]?.pdfBytes ?? null,
}))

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
try {
  const context = await browser.newContext()
  const requests = {}
  context.on('request', (request) => {
    const name = new URL(request.url()).pathname.split('/').pop()
    if (['lilypond.wasm', 'runtime.data.bin', 'lilypond.mjs', 'worker.mjs'].includes(name)) requests[name] = (requests[name] ?? 0) + 1
  })
  const page = await context.newPage()
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300))
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error).slice(0, 300)))
  await page.exposeFunction('soakProgress', (line) => console.log(line))
  await page.goto(`http://127.0.0.1:${PORT}/engine/lilypond/${pin.build}/index.html`)

  const startedAt = new Date().toISOString()
  const result = await page.evaluate(
    async ({ count, jobs, shared, cores, settings }) => {
      const { createLilyPondEngine } = await import('/src/engine/lilypond/lilypondEngineClient.ts')
      const engine = createLilyPondEngine()
      const loadStarted = performance.now()
      const load = await engine.load()
      const loadMs = Math.round(performance.now() - loadStarted)
      const rows = []
      for (let i = 0; i < count; i += 1) {
        const job = jobs[i % jobs.length]
        const files = { ...shared, [job.core]: cores[job.core], 'Generated/pagestart-settings.ly': settings }
        const started = performance.now()
        try {
          const out = await engine.compile({
            source: job.source, files, filename: 'Generated/score.ly', includeSettings: 'Generated/pagestart-settings.ly',
          })
          const head = String.fromCharCode(...out.pdf.subarray(0, 5))
          const ratio = job.nativeBytes ? out.pdf.length / job.nativeBytes : null
          rows.push({
            i: i + 1, id: job.id, ms: Math.round(performance.now() - started), workerMs: out.ms, pdfBytes: out.pdf.length,
            isPdf: head === '%PDF-', sidecar: Boolean(out.files['score.pagestarts']), matchesNative: ratio !== null && Math.abs(ratio - 1) <= 0.02,
          })
        } catch (error) {
          rows.push({ i: i + 1, id: job.id, ms: Math.round(performance.now() - started), error: { kind: error.kind, name: error.name, message: String(error.message).slice(0, 300) } })
        }
        if ((i + 1) % 25 === 0 || i + 1 === count) {
          const recent = rows.slice(-25).map((row) => row.ms).sort((a, b) => a - b)
          await window.soakProgress(`${i + 1}/${count} compiles, failures so far ${rows.filter((r) => r.error).length}, median of last 25: ${recent[Math.floor(recent.length / 2)]} ms`)
        }
      }
      const stats = engine.stats()
      engine.dispose()
      return { load, loadMs, rows, stats, userAgent: navigator.userAgent }
    },
    { count: COUNT, jobs, shared, cores, settings },
  )

  const ok = result.rows.filter((row) => !row.error)
  const bad = result.rows.filter((row) => row.error || !row.isPdf || !row.sidecar || !row.matchesNative)
  const sorted = (values) => [...values].sort((a, b) => a - b)
  const median = (values) => {
    const s = sorted(values)
    return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : null
  }
  const rounds = []
  for (let start = 0; start < result.rows.length; start += 25) rounds.push(median(result.rows.slice(start, start + 25).filter((r) => !r.error).map((r) => r.ms)))
  const summary = {
    startedAt,
    build: pin.build,
    userAgent: result.userAgent,
    compiles: result.rows.length,
    failures: result.rows.filter((row) => row.error).length,
    notMatchingNative: bad.length,
    medianMs: median(ok.map((row) => row.ms)),
    p95Ms: sorted(ok.map((row) => row.ms))[Math.floor(ok.length * 0.95)] ?? null,
    maxMs: Math.max(...ok.map((row) => row.ms)),
    medianWorkerMs: median(ok.map((row) => row.workerMs)),
    medianByRoundOf25: rounds,
    engineLoad: { ...result.load, pageMs: result.loadMs },
    clientStats: result.stats,
    requests,
    consoleErrors,
  }
  await mkdir(join(OUT, '..'), { recursive: true })
  await writeFile(OUT, JSON.stringify({ summary, rows: result.rows }, null, 1) + '\n')
  console.log(JSON.stringify(summary, null, 1))
  console.log(`rows written to ${OUT}`)
  process.exitCode = bad.length ? 1 : 0
} finally {
  await browser.close()
  await server.close()
}
