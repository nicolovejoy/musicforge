// Runs the spike renders through the wasm build in Node. Usage:
//   node run-node.mjs              all 25
//   node run-node.mjs 09-foggy-day  only the named ids
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReusableCompiler } from '@sightread/lilypond-wasm'
import { renderChart } from './render.mjs'
import { loadSources } from './sources-node.mjs'

const here = (name) => new URL(name, import.meta.url)
const only = new Set(process.argv.slice(2))
const all = JSON.parse(await readFile(here('./charts.json'), 'utf8'))
const charts = only.size ? all.filter((chart) => only.has(chart.id)) : all
const sources = await loadSources(charts.map((chart) => chart.core))
await mkdir(here('./out/wasm/'), { recursive: true })

const compiler = createReusableCompiler()
const rows = []
try {
  const warm = performance.now()
  await compiler.compile('\\version "2.26.0" { c4 }', { format: 'midi' })
  console.log(`engine loaded in ${Math.round(performance.now() - warm)} ms`)
  for (const chart of charts) {
    const { pdf, ...row } = await renderChart(compiler, chart, sources)
    if (pdf) await writeFile(here(`./out/wasm/${chart.id}.pdf`), pdf)
    rows.push(row)
    console.log(
      `${row.id.padEnd(26)} passes=${row.passes.length} final=${row.finalAction} ` +
        `shipped=${row.shippedPass} ms=${JSON.stringify(row.passes.map((p) => p.ms))}`,
    )
    for (const p of row.passes) if (p.error) console.log(p.error)
  }
} finally {
  compiler.dispose()
}
if (!only.size) await writeFile(here('./out/wasm/results.json'), JSON.stringify(rows, null, 1) + '\n')
const bad = rows.filter((row) => row.finalAction === 'failed' || row.finalAction === 'fell-back')
console.log(`${rows.length} renders; failed or fell back: ${JSON.stringify(bad.map((row) => row.id))}`)
process.exitCode = bad.length ? 1 : 0
