// Writes the Gate C soak page's job list (render on device, #834, Task 3.6):
// frontend/src/engine/lilypond/soakJobs.json, checked in, because the Vercel build has no
// lilypond-data checkout.
//
//   node frontend/scripts/lilypond-engine/soak-jobs.mjs [--catalog catalog.db] [--data DIR]
//        [--count 25] [--out FILE] [--repick]
//
// The page is public, so only public-domain Cores may ship in it: the jobs are catalog rows with
// `public = 1` and `source = 'standard'` (the flag build_catalog.py sets from the Core headers,
// #591), read from catalog.db with the sqlite3 CLI (--catalog or MF_CATALOG_DB, default the main
// checkout's), never a hand list. Of those, rows with exactly one Core whose includes stay inside
// Include/ (or are LilyPond's own), that the checkout holds and that are not a known engine failure
// (parity-threshold.json knownEngineFailures, e.g. #878) are kept. The catalog can be older than the
// Cores, so each Core's own copyright line is checked too (public-domain.mjs): one that fails is
// dropped, and a checked-in song that fails stops the run. --count of the rest (at most 25) are
// taken: first the songs of the checked-in list that are still eligible, so that a refresh changes
// the Cores and keeps the same songs (the book spike needs its two-page ones, #1044), then the
// others evenly spaced by title, for a spread of keys and lengths. --repick takes all of them evenly
// spaced. Each job carries the title, chart id, the Core's file name, the catalog's default key and
// base octave (whatkey_octave), and the Core text; the list carries every Include/ file (.ily and
// .ly) once, as the engraver's files map does.
// Cores and Include come from the lilypond-data checkout (--data or MF_LILYPOND_DATA, default the
// main checkout's), read-only.
//
// Regenerate after Eric's Core or Include changes, or the public-domain set moves (each January):
// pull the main checkout (its catalog.db and lilypond-data), run this script with no arguments,
// review the diff, commit soakJobs.json. `generatedFrom` says when the catalog was built.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { currentPacificYear, pickJobs } from './public-domain.mjs'

const MAX_JOBS = 25
const RULE =
  "catalog songs with public = 1 and source = 'standard' whose Core's headerCopyright holds one year, at or before this year minus 96"
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1] : fallback
}
const CATALOG = arg('catalog', process.env.MF_CATALOG_DB ?? '/Users/nico/src/musicforge/catalog.db')
const DATA = arg('data', process.env.MF_LILYPOND_DATA ?? '/Users/nico/src/musicforge/lilypond-data')
const COUNT = Number(arg('count', String(MAX_JOBS)))
const CHECKED_IN = fileURLToPath(new URL('../../src/engine/lilypond/soakJobs.json', import.meta.url))
const OUT = arg('out', CHECKED_IN)
if (!Number.isInteger(COUNT) || COUNT < 1 || COUNT > MAX_JOBS) throw new Error(`--count must be 1 to ${MAX_JOBS}, not ${COUNT}`)

const sql = (query) => JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', CATALOG, query], { encoding: 'utf8' }) || '[]')

/** Every `\include "x"` target in a LilyPond source. */
const includeTargets = (text) => [...text.matchAll(/\\include\s+"([^"]+)"/g)].map((match) => match[1])
/** Inside Include/, or one of LilyPond's own files (no directory). */
const servedInclude = (target) => target.startsWith('../Include/') || !target.includes('/')

/** app.py slugify, as parity-cases.mjs has it: the start of a parity case id. */
const slugify = (text) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '')
// A Core the engine is known to fail on every time (#878) would fail every rotation of the soak.
const knownFailures = JSON.parse(await readFile(new URL('./parity-threshold.json', import.meta.url), 'utf8')).knownEngineFailures ?? []
const knownToFail = (title) => knownFailures.some(({ id }) => id.startsWith(`${slugify(title)}-`))

const rows = sql(
  "select title, chart_id, default_key, whatkey_octave, core_files from songs where public = 1 and source = 'standard' order by title",
)
const usable = []
for (const row of rows) {
  const cores = JSON.parse(row.core_files || '[]')
  if (cores.length !== 1 || !row.chart_id || !row.default_key || knownToFail(row.title)) continue
  // The catalog may be newer than the checkout's pin (prod's catalog.db lists Cores Eric added
  // since): a Core the checkout lacks is skipped, so each job's Core and the Include set agree.
  const corePath = join(DATA, 'Core', cores[0])
  if (!existsSync(corePath)) continue
  const coreText = await readFile(corePath, 'utf8')
  if (!includeTargets(coreText).every(servedInclude)) continue
  usable.push({
    title: row.title,
    chartId: row.chart_id,
    core: cores[0],
    key: row.default_key,
    baseOctave: Number(row.whatkey_octave) || 0,
    coreText,
  })
}
const keptIds = new Set(
  process.argv.includes('--repick') || !existsSync(CHECKED_IN) ? [] : JSON.parse(await readFile(CHECKED_IN, 'utf8')).jobs.map((job) => job.chartId),
)
const { jobs, eligible, dropped } = pickJobs({ rows: usable, keptIds, count: COUNT, year: currentPacificYear() })

const includes = {}
for (const name of (await readdir(join(DATA, 'Include'), { recursive: true })).sort()) {
  if (/\.(ily|ly)$/.test(name)) includes[name.split('\\').join('/')] = await readFile(join(DATA, 'Include', name), 'utf8')
}

const list = {
  generatedFrom: {
    catalogPublicStandard: rows.length,
    catalogBuiltAt: sql("select value from metadata where key = 'built_at'")[0]?.value,
    lilypondDataCommit: execFileSync('git', ['-C', DATA, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    rule: RULE,
  },
  includes,
  jobs,
}
await writeFile(OUT, JSON.stringify(list, null, 1) + '\n')
for (const { title } of dropped) console.log(`dropped, by its copyright line: ${title}`)
console.log(`${jobs.length} jobs of ${eligible.length} eligible (${rows.length} public-domain rows), ${Object.keys(includes).length} Include files -> ${OUT}`)
