// The parity case list for the browser engraver (render on device, #834, Task 1.6).
//
//   node frontend/scripts/lilypond-engine/parity-cases.mjs --out CASES.json
//        [--catalog catalog.db] [--set default|sample|all] [--every N] [--spike]
//
// Reads the catalog the server reads (catalog.db, via the sqlite3 CLI; MF_CATALOG_DB or
// --catalog, default the main checkout's) and writes one case per rendition:
//   default  every standard Core at its catalog default key, concert pitch, treble, octave 0,
//            no params (what the server prewarms, so the S3 oracle has most of them)
//   sample   transpositions (Bb, Eb), bass clef, octave +1 and -1, and one param on, over every
//            40th song (no S3 oracle for most: tools/parity_oracle.py --compile makes them)
//   all      both
// --every N keeps every Nth default case; --spike adds the 25 spike charts'
// (tools/spike/lilypond-wasm/charts.json) default cases back in when --every drops them.
//
// Each case carries app.py's file_base (`<slug>-<concert>-<transposition>-<clef>-<render_octave>
// [-<params_hash>]`, app.py _compute_lilypond_cache_target) as its key, so the oracle, the
// harness and the compare name files the same way; parity_oracle.py checks the key against
// app.py's own and refuses a mismatch. The case holds the INPUTS only (concert key,
// transposition, clef, octave offset, whatkey_octave, params): parity.mjs derives the written
// key and render octave with the browser modules, which is what the harness tests.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const SPIKE_CHARTS = fileURLToPath(new URL('../../../tools/spike/lilypond-wasm/charts.json', import.meta.url))
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1] : fallback
}
const flag = (name) => process.argv.includes(`--${name}`)

const CATALOG = arg('catalog', process.env.MF_CATALOG_DB ?? '/Users/nico/src/musicforge/catalog.db')
const SET = arg('set', 'default')
const EVERY = Number(arg('every', '1'))
const OUT = arg('out', null)
if (!['default', 'sample', 'all'].includes(SET)) throw new Error(`--set must be default, sample or all, not ${SET}`)

const sql = (query) => JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', CATALOG, query], { encoding: 'utf8' }) || '[]')

/** app.py slugify. */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Python json.dumps(value, sort_keys=True) for the flat params dicts the wrapper takes. */
function pyJson(value) {
  if (value === true) return 'true'
  if (value === false) return 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  if (value && typeof value === 'object')
    return `{${Object.keys(value).sort().map((k) => `${pyJson(k)}: ${pyJson(value[k])}`).join(', ')}}`
  return 'null'
}

/** app.py params_hash. */
function paramsHash(params) {
  if (!params || Object.keys(params).length === 0) return ''
  return createHash('md5').update(pyJson(params)).digest('hex').slice(0, 8)
}

const baseClef = (clef) => clef.split('_')[0].split('^')[0]

/** The concert key the client sends for a catalog default ('am' -> 'a'), as normalizeKey. */
const concertOf = (defaultKey) => (defaultKey.length > 1 && defaultKey.endsWith('m') ? defaultKey.slice(0, -1) : defaultKey)

function makeCase(song, { concertKey, transposition = 'C', clef = 'treble', octaveOffset = 0, params = {}, tag }) {
  // The file_base's octave is app.py's render_octave; parity.mjs recomputes it with the browser module.
  const renderOctave = baseClef(clef) !== 'bass' && song.source === 'standard' ? octaveOffset + song.whatkey_octave : octaveOffset
  const hash = paramsHash(params)
  const fileBase = `${slugify(song.title)}-${concertKey}-${transposition}-${clef}-${renderOctave}${hash ? `-${hash}` : ''}`
  return {
    file_base: fileBase,
    tag,
    title: song.title,
    songId: song.song_id,
    core: song.core,
    source: song.source,
    defaultKey: song.default_key,
    concertKey,
    transposition,
    clef,
    octaveOffset,
    whatkeyOctave: song.whatkey_octave,
    params,
    includeVersion: song.includeVersion,
    coreModified: song.core_modified,
  }
}

const providers = JSON.parse(sql("select value from metadata where key = 'providers'")[0]?.value ?? '{}')
const includeVersion = providers.standard?.includeVersion ?? null
const songs = sql(
  "select title, song_id, default_key, whatkey_octave, core_files, source, core_modified, available_params from songs where source = 'standard' order by title",
)
  .map((row) => ({
    ...row,
    whatkey_octave: row.whatkey_octave ?? 0,
    core: JSON.parse(row.core_files || '[]')[0] ?? null,
    availableParams: JSON.parse(row.available_params || '[]'),
    includeVersion,
  }))
  .filter((song) => song.core)

const spikeCores = new Set(JSON.parse(await readFile(SPIKE_CHARTS, 'utf8')).map((chart) => chart.core))
const cases = []
if (SET !== 'sample') {
  songs.forEach((song, index) => {
    if (index % EVERY === 0 || (flag('spike') && spikeCores.has(song.core)))
      cases.push(makeCase(song, { concertKey: concertOf(song.default_key), tag: spikeCores.has(song.core) ? 'default+spike' : 'default' }))
  })
}
if (SET !== 'default') {
  songs.forEach((song, index) => {
    if (index % 40 !== 0) return
    const concertKey = concertOf(song.default_key)
    cases.push(makeCase(song, { concertKey, transposition: 'Bb', tag: 'transposition' }))
    cases.push(makeCase(song, { concertKey, transposition: 'Eb', tag: 'transposition' }))
    cases.push(makeCase(song, { concertKey, clef: 'bass', tag: 'clef' }))
    cases.push(makeCase(song, { concertKey, octaveOffset: 1, tag: 'octave' }))
    cases.push(makeCase(song, { concertKey, octaveOffset: -1, tag: 'octave' }))
    if (song.availableParams.length) cases.push(makeCase(song, { concertKey, params: { [song.availableParams[0]]: true }, tag: 'params' }))
  })
}

const seen = new Set()
const unique = cases.filter((c) => !seen.has(c.file_base) && seen.add(c.file_base))
const doc = { catalog: CATALOG, set: SET, every: EVERY, spike: flag('spike'), includeVersion, generatedAt: new Date().toISOString(), cases: unique }
if (OUT) {
  await writeFile(OUT, JSON.stringify(doc, null, 1) + '\n')
  console.log(`${unique.length} cases (${SET}, every ${EVERY}${flag('spike') ? ', +spike' : ''}) written to ${OUT}`)
} else process.stdout.write(JSON.stringify(doc, null, 1) + '\n')
