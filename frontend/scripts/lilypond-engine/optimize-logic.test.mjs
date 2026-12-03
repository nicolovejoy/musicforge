// The wasm-opt step of fetch-engine.mjs (engine build 0.2.0-mf2): its arguments, its output check,
// and the rewrite of the served dist-files.mjs. Needs no network and no wasm-opt.
// Run: node --test frontend/scripts/lilypond-engine/optimize-logic.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { checkInstalledTool, pinDistFile, verifyOptimized, wasmOptArgs } from './optimize-logic.mjs'

const FRONTEND = new URL('../../', import.meta.url)
const pin = JSON.parse(await readFile(new URL('engine/lilypond/engine-pin.json', FRONTEND), 'utf8'))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const DIST_FILES_SOURCE = `/** The files in dist/: [sha256, size in bytes]. */
export const DIST_FILES = {
  'lilypond.mjs': ['3fe115d72d1a3b3e345c457e46356646ef131f9adbfeec1d007da05294ec5388', 189241],
  'lilypond.wasm': ['f267b45340454f472ee6c8a6b0e1b27ee53ce75b8326c0bda6c7ff3e55965137', 15266329],
  'runtime.data.bin': [
    '2c823124d890f51b3bff3a617d609aa31c71ce26341cc18558fd10c91dd81117',
    15914502,
  ],
}
`

test('the pin records the pass: the tool at an exact version, the flags, and the expected output', () => {
  const { optimize } = pin
  assert.equal(optimize.file, 'lilypond.wasm')
  assert.equal(optimize.tool.package, 'binaryen')
  assert.match(optimize.tool.version, /^\d+\.\d+\.\d+$/, 'an exact version, not a range')
  assert.ok(optimize.flags.includes('--coalesce-locals'))
  assert.ok(optimize.flags.includes('--debuginfo'), 'keeps the name section so a crash shows function names')
  assert.match(optimize.modified, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(optimize.output[0], /^[0-9a-f]{64}$/)
  assert.ok(Number.isInteger(optimize.output[1]) && optimize.output[1] > 0)
  assert.notEqual(optimize.output[0], pin.dist['lilypond.wasm'][0], 'the pass changes the file')
  assert.ok(optimize.output[1] < pin.dist['lilypond.wasm'][1], 'and makes it smaller')
})

test('the installed binaryen is the pinned version, and the dev dependency is pinned exactly', async () => {
  const installed = JSON.parse(await readFile(new URL('node_modules/binaryen/package.json', FRONTEND), 'utf8'))
  checkInstalledTool(pin.optimize.tool, installed)
  const manifest = JSON.parse(await readFile(new URL('package.json', FRONTEND), 'utf8'))
  assert.equal(manifest.devDependencies.binaryen, pin.optimize.tool.version)
})

test('wasmOptArgs puts the flags first, then the input and -o output', () => {
  assert.deepEqual(wasmOptArgs({ flags: ['--vacuum', '--coalesce-locals'] }, '/in.wasm', '/out.wasm'), ['--vacuum', '--coalesce-locals', '/in.wasm', '-o', '/out.wasm'])
})

test('checkInstalledTool refuses another package or version', () => {
  const tool = { package: 'binaryen', version: '123.0.0' }
  checkInstalledTool(tool, { name: 'binaryen', version: '123.0.0' })
  assert.throws(() => checkInstalledTool(tool, { name: 'binaryen', version: '124.0.0' }), /binaryen@124\.0\.0.*123\.0\.0/)
  assert.throws(() => checkInstalledTool(tool, { name: 'other', version: '123.0.0' }), /other@123\.0\.0/)
})

test('verifyOptimized passes the pinned bytes and names the drift otherwise', () => {
  const bytes = new TextEncoder().encode('optimized module')
  const expected = [sha256(bytes), bytes.length]
  verifyOptimized('lilypond.wasm', bytes, expected, sha256)
  assert.throws(() => verifyOptimized('lilypond.wasm', bytes, [sha256(bytes), bytes.length + 1], sha256), /lilypond\.wasm after wasm-opt: expected 17 bytes.*got 16 bytes/)
  assert.throws(() => verifyOptimized('lilypond.wasm', bytes, ['0'.repeat(64), bytes.length], sha256), new RegExp(`0{64}.*${sha256(bytes)}`))
})

test('pinDistFile swaps only the wasm entry of dist-files.mjs', () => {
  const out = pinDistFile(DIST_FILES_SOURCE, 'lilypond.wasm', ['a'.repeat(64), 13225600])
  assert.ok(out.includes(`'lilypond.wasm': ['${'a'.repeat(64)}', 13225600],`))
  assert.ok(!out.includes('f267b453'), 'the upstream hash is gone')
  assert.ok(!out.includes('15266329'))
  for (const kept of ['3fe115d7', '189241', '2c823124', '15914502']) assert.ok(out.includes(kept), `${kept} is kept`)
  assert.equal(out.split('\n').length, DIST_FILES_SOURCE.split('\n').length, 'same layout')
})

test('pinDistFile refuses a file that does not list the name exactly once', () => {
  assert.throws(() => pinDistFile(DIST_FILES_SOURCE, 'missing.wasm', ['a'.repeat(64), 1]), /missing\.wasm/)
  assert.throws(() => pinDistFile(DIST_FILES_SOURCE + DIST_FILES_SOURCE, 'lilypond.wasm', ['a'.repeat(64), 1]), /lilypond\.wasm/)
})
