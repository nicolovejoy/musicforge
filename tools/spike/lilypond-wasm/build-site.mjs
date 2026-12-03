// Assembles lilypond-spike-site/, a static directory with no build step beyond copying.
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadSources } from './sources-node.mjs'

const here = fileURLToPath(new URL('./', import.meta.url))
const site = join(here, 'lilypond-spike-site')
const pkg = join(here, 'node_modules', '@sightread', 'lilypond-wasm')
const build = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)

await rm(site, { recursive: true, force: true })
await mkdir(join(site, 'data'), { recursive: true })

for (const name of ['render.mjs', 'charts.mjs', 'passes.mjs', 'engine.mjs', 'engine-worker.mjs', 'charts.json', 'baseline.json'])
  await cp(join(here, name), join(site, name))
await writeFile(join(site, 'spike.mjs'), (await readFile(join(here, 'spike.mjs'), 'utf8')).replaceAll('__BUILD__', build))
for (const name of ['src', 'dist', 'licenses', 'LICENSE'])
  await cp(join(pkg, name), join(site, 'vendor', 'lilypond-wasm', name), { recursive: true })

// The one change to the vendored engine: pass Emscripten's instantiateWasm hook through, so
// engine-worker.mjs can hand every engine instance an already-compiled module. Unset, the
// hook is undefined and the engine behaves as published.
const runtimePath = join(site, 'vendor', 'lilypond-wasm', 'src', 'runtime.mjs')
const runtime = await readFile(runtimePath, 'utf8')
const anchor = "    locateFile: (name) => (name === 'lilypond.wasm' ? wasmUrl.href : name),\n"
if (runtime.split(anchor).length !== 2) throw new Error('runtime.mjs: the createLilyPond options moved; update the patch')
await writeFile(runtimePath, runtime.replace(anchor,
  `${anchor}    // Modified for the MusicForge spike (2026-10-01): the next line is not in the published file.\n` +
  '    instantiateWasm: globalThis.spikeInstantiateWasm,\n'))

const html = await readFile(join(here, 'index.html'), 'utf8')
await writeFile(join(site, 'index.html'), html.replace('__BUILD__', build))

const charts = JSON.parse(await readFile(join(here, 'charts.json'), 'utf8'))
const sources = await loadSources(charts.map((chart) => chart.core))
await writeFile(join(site, 'data', 'sources.json'), JSON.stringify(sources))

await writeFile(join(site, 'vercel.json'), JSON.stringify({
  headers: [{ source: '/(.*)', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }],
}, null, 1))

async function walk(dir, prefix = '') {
  const out = []
  for (const name of await readdir(dir)) {
    const full = join(dir, name)
    if ((await stat(full)).isDirectory()) out.push(...(await walk(full, `${prefix}${name}/`)))
    else out.push(`${prefix}${name}`)
  }
  return out
}

const template = join(here, 'sw.template.js')
if (existsSync(template)) {
  const files = (await walk(site)).filter((name) => name !== 'vercel.json')
  await writeFile(join(site, 'precache.json'), JSON.stringify({ build, files: [...files, 'precache.json', 'sw.js'] }))
  await writeFile(join(site, 'sw.js'), (await readFile(template, 'utf8')).replaceAll('__BUILD__', build))
}

const bytes = (await Promise.all((await walk(site)).map(async (name) => (await stat(join(site, name))).size)))
  .reduce((sum, size) => sum + size, 0)
console.log(`built ${site}, build ${build}, ${(bytes / 1e6).toFixed(1)} MB, ${Object.keys(sources).length} source files`)
