// The measuring run of the range-read spike: starts the local range server (serve.mjs, port 5186)
// and the Vite dev server (port 5185), opens frontend/engine/range-read-spike.html in headless Edge
// once per case, each in a fresh browser, and writes what the page reported plus what the server
// counted and the peak memory of the browser's processes (resident set size, sampled with ps).
// No account, no Drive, no network beyond localhost. Both servers are stopped at the end.
//
// Usage: node measure.mjs FOLDER_WITH_PDFS OUT.json [CASE_NAME_FILTER]
// The PDFs are made by gen-pdf.mjs; the names expected are in CASES below.
import { execFile, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const here = path.dirname(fileURLToPath(import.meta.url))
const frontend = path.resolve(here, '../../../frontend')
const { chromium } = createRequire(path.join(frontend, 'package.json'))('@playwright/test')
const run = promisify(execFile)

const [folder, outFile, filter = ''] = process.argv.slice(2)
if (!folder || !outFile) {
  console.error('usage: node measure.mjs FOLDER_WITH_PDFS OUT.json [CASE_NAME_FILTER]')
  process.exit(2)
}
const PAGE_PORT = 5185
const FILE_PORT = 5186
const PAGE = `http://localhost:${PAGE_PORT}/engine/range-read-spike.html`
const file = (name, extra = '') => `http://localhost:${FILE_PORT}/drive/v3/files/${name}?alt=media${extra}`
const TOKEN = 'spike-token-not-a-secret'

const CASES = [
  // The four ways, both sizes. Page N is the last page.
  ...['transport', 'builtin', 'whole-stream', 'whole-data'].flatMap((mode) => [
    { name: `60mb ${mode}`, url: file('book-60mb.pdf'), mode, page: 300, memory: true },
    { name: `100mb ${mode}`, url: file('book-100mb.pdf'), mode, page: 400, memory: true },
  ]),
  // Where the page objects sit in the file, and a linearized file.
  { name: '100mb-grouped transport', url: file('book-100mb-grouped.pdf'), mode: 'transport', page: 400 },
  { name: '100mb-nested transport', url: file('book-100mb-nested.pdf'), mode: 'transport', page: 400 },
  { name: 'slow nested transport 64k p400', url: file('book-100mb-nested.pdf', '&delay=150'), mode: 'transport', page: 400 },
  { name: '60mb-linearized transport', url: file('book-60mb-linearized.pdf'), mode: 'transport', page: 300 },
  { name: '60mb-linearized builtin', url: file('book-60mb-linearized.pdf'), mode: 'builtin', page: 300 },
  // What Drive may do. expose=0: the page cannot read Content-Range or Accept-Ranges.
  { name: 'unexposed builtin', url: file('book-100mb.pdf', '&expose=0'), mode: 'builtin', page: 400 },
  { name: 'unexposed transport', url: file('book-100mb.pdf', '&expose=0'), mode: 'transport', page: 400 },
  { name: 'auth transport', url: file('book-100mb.pdf', '&auth=1'), mode: 'transport', page: 400, token: TOKEN },
  { name: 'auth builtin', url: file('book-100mb.pdf', '&auth=1'), mode: 'builtin', page: 400, token: TOKEN },
  { name: 'auth transport no token', url: file('book-100mb.pdf', '&auth=1'), mode: 'transport', page: 400 },
  { name: 'ranges-ignored transport', url: file('book-100mb.pdf', '&ranges=0'), mode: 'transport', page: 400 },
  { name: 'ranges-ignored builtin', url: file('book-100mb.pdf', '&ranges=0'), mode: 'builtin', page: 400 },
  // A far-away server: 150 ms before every answer, two range sizes, a middle page and the last one.
  { name: 'slow transport 64k p200', url: file('book-100mb.pdf', '&delay=150'), mode: 'transport', page: 200 },
  { name: 'slow transport 64k p400', url: file('book-100mb.pdf', '&delay=150'), mode: 'transport', page: 400 },
  { name: 'slow transport 1m p400', url: file('book-100mb.pdf', '&delay=150'), mode: 'transport', page: 400, chunk: 1048576 },
  { name: 'slow grouped transport 64k p400', url: file('book-100mb-grouped.pdf', '&delay=150'), mode: 'transport', page: 400 },
  { name: 'slow whole-data', url: file('book-100mb.pdf', '&delay=150'), mode: 'whole-data', page: 400 },
].filter((c) => c.name.includes(filter))

const children = []
function start(command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  child.stderr.on('data', (d) => process.stderr.write(d))
  children.push(child)
  return child
}
const stopAll = () => children.forEach((c) => c.kill('SIGTERM'))
process.on('exit', stopAll)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))

async function waitFor(url) {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(url)).ok) return
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`no answer from ${url}`)
}

const mb = (bytes) => (bytes === null || bytes === undefined ? '—' : `${(bytes / 1048576).toFixed(1)} MB`)

/** Resident set size, in bytes, of each process id (0 for one that has gone). */
async function rss(pids) {
  try {
    const { stdout } = await run('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')])
    return Object.fromEntries(stdout.trim().split('\n').map((line) => {
      const [pid, kb] = line.trim().split(/\s+/).map(Number)
      return [pid, kb * 1024]
    }))
  } catch {
    return {}
  }
}

async function measure(c) {
  await fetch(`http://localhost:${FILE_PORT}/__reset`)
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    // The page's document is fulfilled by the route below, which Edge no longer counts as loopback:
    // without the last switch its requests to localhost are refused (local network access checks).
    args: ['--enable-precise-memory-info', '--enable-blink-features=ForceEagerMeasureMemory', '--disable-features=LocalNetworkAccessChecks'],
  })
  try {
    const page = await browser.newPage()
    page.on('console', (m) => { if (m.type() === 'error') console.error(`  [page] ${m.text()}`) })
    page.on('requestfailed', (r) => console.error(`  [failed] ${r.url()} ${r.failure()?.errorText}`))
    // Cross-origin isolation, so the page may call performance.measureUserAgentSpecificMemory.
    // Only for the cases that ask for it: with any route in place Playwright answers CORS
    // preflights itself, so the server never sees one.
    if (c.memory) await page.route(`http://localhost:${PAGE_PORT}/**`, async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
      })
    })
    const query = new URLSearchParams({ url: c.url, mode: c.mode, page: String(c.page), chunk: String(c.chunk ?? 65536), memory: c.memory ? '1' : '0' })
    await page.goto(`${PAGE}?${query}`)
    await page.waitForSelector('#spike-start:not(:empty)')
    if (c.token) await page.fill('#spike-token', c.token)

    const cdp = await browser.newBrowserCDPSession()
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
    const renderers = new Set(processInfo.filter((p) => p.type === 'renderer').map((p) => p.id))
    const pids = processInfo.map((p) => p.id)
    const sumOf = (sample) => Object.values(sample).reduce((a, b) => a + b, 0)
    const rendererOf = (sample) => Math.max(0, ...Object.entries(sample).filter(([pid]) => renderers.has(Number(pid))).map(([, v]) => v))
    const before = await rss(pids)
    const peak = { renderer: rendererOf(before), all: sumOf(before) }
    let sampling = true
    const sampler = (async () => {
      while (sampling) {
        const sample = await rss(pids)
        peak.renderer = Math.max(peak.renderer, rendererOf(sample))
        peak.all = Math.max(peak.all, sumOf(sample))
        await new Promise((r) => setTimeout(r, 50))
      }
    })()

    await page.click('#spike-start')
    await page.waitForSelector('body[data-spike="finished"], body[data-spike="failed"]', { timeout: 240_000 })
    sampling = false
    await sampler
    const result = await page.evaluate(() => window.__rangeReadSpike)
    await page.screenshot({ path: outFile.replace(/\.json$/, '') + `-${c.name.replace(/\W+/g, '-')}.png`, fullPage: true })
    const after = await rss(pids)
    const server = await (await fetch(`http://localhost:${FILE_PORT}/__stats`)).json()
    const { requests, ...summary } = result
    return {
      name: c.name,
      ...summary,
      requestCount: requests.length,
      server,
      rss: {
        rendererBefore: rendererOf(before), rendererPeak: peak.renderer, rendererAfter: rendererOf(after),
        allBefore: sumOf(before), allPeak: peak.all, allAfter: sumOf(after),
      },
    }
  } finally {
    await browser.close()
  }
}

start(process.execPath, [path.join(here, 'serve.mjs'), folder, String(FILE_PORT)])
start(process.execPath, [path.join(frontend, 'node_modules/vite/bin/vite.js'), '--port', String(PAGE_PORT), '--strictPort'], { cwd: frontend })
const results = []
try {
  await waitFor(`http://localhost:${FILE_PORT}/__stats`)
  await waitFor(PAGE)
  for (const c of CASES) {
    let r
    try {
      r = await measure(c)
    } catch (error) {
      r = { name: c.name, harnessError: String(error) }
    }
    results.push(r)
    writeFileSync(outFile, JSON.stringify(results, null, 2))
    if (r.harnessError) {
      console.log(`${c.name}: HARNESS ${r.harnessError}`)
      continue
    }
    console.log([
      c.name,
      r.error ? `FAILED ${r.error}` : 'ok',
      `ranges ${r.ranges}`,
      `open ${r.openMs} ms`,
      `page1 ${r.firstPageMs} ms (${r.beforeFirstPage?.requests} req, ${r.beforeFirstPage?.bytes} B)`,
      `outline ${r.outline?.ms} ms (${r.outline?.fetched.requests} req)`,
      `page${r.pageN?.page} ${r.pageN?.ms} ms (${r.pageN?.fetched.requests} req, ${r.pageN?.fetched.bytes} B)`,
      `total ${r.total?.requests} req ${mb(r.total?.bytes)}`,
      `server sent ${mb(r.server.bytesSent)} in ${r.server.requests} req, ${r.server.preflights} preflights`,
      `renderer RSS ${mb(r.rss.rendererBefore)} -> peak ${mb(r.rss.rendererPeak)}`,
      `all processes ${mb(r.rss.allBefore)} -> peak ${mb(r.rss.allPeak)}`,
      `tab ${mb(r.tabMemoryBytes)}`,
      `heap peak ${mb(r.jsHeap?.peakBytes)}`,
    ].join(' | '))
  }
} finally {
  stopAll()
}
process.exit(0)
