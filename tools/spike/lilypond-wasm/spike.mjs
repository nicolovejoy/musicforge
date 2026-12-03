import { MODES, browserSpawn, compileModule, createEngine } from './engine.mjs'
import { renderChart } from './render.mjs'

const $ = (id) => document.getElementById(id)
const STORE = 'spike-results'
// CODE_BUILD is stamped by build-site.mjs; pageBuild comes from the (network-first) page HTML.
// They differ when a new page is running old cached scripts, see the stale-code block below.
const CODE_BUILD = '__BUILD__'
const pageBuild = document.querySelector('meta[name=build]').content
const stale = pageBuild !== 'dev' && CODE_BUILD !== pageBuild
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches

const session = {
  build: CODE_BUILD,
  pageBuild,
  userAgent: navigator.userAgent,
  standalone,
  maxTouchPoints: navigator.maxTouchPoints,
  screen: [screen.width, screen.height],
  devicePixelRatio: window.devicePixelRatio,
  onLineAtLoad: navigator.onLine,
  swControlled: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
  startedAt: new Date().toISOString(),
  engineMode: null,
  reuseModule: null,
  recycleEvery: null,
  moduleCompileMs: null,
  spawns: [],
  engineLoadMs: null,
  rows: [],
}
let compiler
let charts
let sources
let baseline

$('build').textContent = CODE_BUILD
$('mode').textContent = standalone ? 'Home Screen app.' : 'Browser tab.'
for (const [name, mode] of Object.entries(MODES)) $('engine').add(new Option(mode.label, name))

function save() {
  const text = JSON.stringify(session)
  $('results').value = text
  try {
    localStorage.setItem(STORE, text)
  } catch {
    // Storage full or blocked: the textarea still has it.
  }
}

// A browser PDF must be within this fraction of the native PDF's size, pass by pass.
const PDF_BYTES_TOLERANCE = 0.02

function compareToBaseline(row) {
  const want = baseline.find((entry) => entry.id === row.id)
  if (!want) return { passes: false, bytes: false }
  const view = (passes) =>
    JSON.stringify(passes.map((p) => [p.locationsIn, p.sidecarPages, p.sidecarStarts]))
  const passes =
    want.finalAction === row.finalAction &&
    want.shippedPass === row.shippedPass &&
    view(want.passes) === view(row.passes)
  const bytes =
    want.passes.length === row.passes.length &&
    want.passes.every((w, i) => {
      const got = row.passes[i].pdfBytes
      return got > 0 && Math.abs(got - w.pdfBytes) <= PDF_BYTES_TOLERANCE * w.pdfBytes
    })
  return { passes, bytes }
}

function addRow(row) {
  const tr = document.createElement('tr')
  const total = row.passes.reduce((sum, p) => sum + p.ms, 0)
  const pages = row.passes[row.shippedPass - 1]?.sidecarPages ?? ''
  const cells = [
    row.round, row.id, row.passes.length, row.finalAction, pages, total,
    row.passes.map((p) => p.ms).join(' + '), row.matches ? 'yes' : 'NO',
  ]
  cells.forEach((value, index) => {
    const td = document.createElement('td')
    td.textContent = value
    if (index === 7) td.className = row.matches ? 'ok' : 'bad'
    if (index === 3 && (value === 'failed' || value === 'fell-back')) td.className = 'bad'
    tr.append(td)
  })
  $('rows').append(tr)
}

function summarize() {
  const totals = session.rows.map((row) => row.passes.reduce((sum, p) => sum + p.ms, 0)).sort((a, b) => a - b)
  if (!totals.length) return
  const median = totals[Math.floor(totals.length / 2)]
  const passMs = session.rows.flatMap((row) => row.passes.map((p) => p.ms)).sort((a, b) => a - b)
  const bad = session.rows.filter((row) => !row.matches).length
  $('summary').textContent =
    `Mode ${session.engineMode}, ${session.spawns.length} worker(s). ${session.rows.length} renders, ${passMs.length} compiles. Full render: median ${median} ms, ` +
    `max ${totals[totals.length - 1]} ms. One pass: median ${passMs[Math.floor(passMs.length / 2)]} ms. ` +
    `Not matching native: ${bad}. Engine load: ${session.engineLoadMs} ms.`
}

async function loadEngine() {
  $('load').disabled = true
  $('engine').disabled = true
  const mode = MODES[$('engine').value]
  session.engineMode = $('engine').value
  session.reuseModule = mode.reuseModule
  session.recycleEvery = mode.recycleEvery
  $('status').textContent = 'Loading engine and sources…'
  const started = performance.now()
  const json = (name) => fetch(name).then((response) => {
    if (!response.ok) throw new Error(`${name}: ${response.status}`)
    return response.json()
  })
  try {
    ;[charts, sources, baseline] = await Promise.all([
      json('charts.json'), json('data/sources.json'), json('baseline.json'),
    ])
    let module
    if (mode.reuseModule) {
      const compileStarted = performance.now()
      module = await compileModule()
      session.moduleCompileMs = Math.round(performance.now() - compileStarted)
    }
    compiler = createEngine({ spawn: browserSpawn(module), recycleEvery: mode.recycleEvery })
    await compiler.compile('\\version "2.26.0" { c4 }', { format: 'midi' })
    session.spawns = compiler.stats().spawns
    session.engineLoadMs = Math.round(performance.now() - started)
    $('status').textContent = `Engine ready (${session.engineLoadMs} ms).`
    $('run').disabled = false
    $('soak').disabled = false
    save()
  } catch (error) {
    $('status').textContent = `Could not load: ${error.name}: ${error.message}`
    compiler?.dispose()
    $('load').disabled = false
    $('engine').disabled = false
  }
}

async function run(rounds) {
  $('run').disabled = true
  $('soak').disabled = true
  try {
    const firstRound = session.rows.reduce((max, row) => Math.max(max, row.round), 0) + 1
    for (let round = firstRound; round < firstRound + rounds; round += 1) {
      for (let index = 0; index < charts.length; index += 1) {
        const chart = charts[index]
        $('status').textContent = `Round ${round}: ${index + 1} of ${charts.length} (${chart.id})…`
        const { pdf, ...row } = await renderChart(compiler, chart, sources)
        row.round = round
        const stats = compiler.stats()
        row.worker = stats.generation
        row.compilesSoFar = stats.compiles
        session.spawns = stats.spawns
        row.matchDetail = compareToBaseline(row)
        row.matches = row.matchDetail.passes && row.matchDetail.bytes
        row.onLine = navigator.onLine
        session.rows.push(row)
        addRow(row)
        summarize()
        save()
      }
    }
    $('status').textContent = `Finished. ${session.rows.length} renders in this session.`
  } catch (error) {
    $('status').textContent = `Stopped by an error after ${session.rows.length} renders: ${error.message}`
    save()
  } finally {
    $('run').disabled = false
    $('soak').disabled = false
  }
}

$('load').onclick = loadEngine
$('run').onclick = () => run(1)
$('soak').onclick = () => run(4)
$('copy').onclick = async () => {
  $('results').select()
  try {
    await navigator.clipboard.writeText($('results').value)
    $('status').textContent = 'Results copied.'
  } catch {
    $('status').textContent = 'Copy failed: select the text in the box and copy it by hand.'
  }
}
$('clear').onclick = () => {
  try {
    localStorage.removeItem(STORE)
  } catch {
    // Storage blocked: nothing to remove.
  }
  session.earlier = []
  $('results').value = ''
  $('status').textContent = 'Stored results cleared.'
}

// A killed or reloaded tab leaves its last results in storage: show them so they are not lost,
// and carry them forward in session.earlier so the next save() does not overwrite them.
let previous = null
try {
  previous = localStorage.getItem(STORE)
} catch {
  // Storage blocked: behave as if nothing was stored.
}
session.earlier = []
if (previous) {
  $('results').value = previous
  $('status').textContent = 'Not loaded. Results from the previous session are in the box below.'
  try {
    const stored = JSON.parse(previous)
    const { earlier, ...own } = stored
    if (Array.isArray(earlier)) session.earlier = earlier
    if (Array.isArray(own.rows) && own.rows.length > 0) session.earlier.push(own)
  } catch {
    // Unparsable text stays visible in the box; nothing is carried forward.
  }
}

const RELOADED = 'spike-reloaded-for'
if ('serviceWorker' in navigator && pageBuild !== 'dev') {
  const hadController = Boolean(navigator.serviceWorker.controller)
  if (stale) {
    // Old scripts under a newer page: do not run anything and never touch stored results.
    $('load').disabled = true
    let already = null
    try {
      already = sessionStorage.getItem(RELOADED)
    } catch {
      // Storage blocked: treated as not yet reloaded.
    }
    if (already === pageBuild) {
      $('status').textContent = `This page is build ${pageBuild} but still runs build ${CODE_BUILD}. Close and reopen the page.`
    } else {
      $('status').textContent = `Installing the update to build ${pageBuild}; the page will reload.`
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        try {
          sessionStorage.setItem(RELOADED, pageBuild)
        } catch {
          // Storage blocked: the worst case is one more reload attempt.
        }
        location.reload()
      })
    }
  } else if (hadController) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      session.workerChanged = true
      save()
    })
  }
  navigator.serviceWorker.register('sw.js').then(
    () => navigator.serviceWorker.ready.then(() => ($('offline').textContent = 'Offline ready.')),
    () => ($('offline').textContent = 'No offline support here.'),
  )
}
