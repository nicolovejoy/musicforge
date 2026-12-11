// Checks the built output for engine delivery (render on device, #834). Needs, first:
//   node scripts/lilypond-engine/fetch-engine.mjs && npm run build   (from frontend/)
// Run: node --test frontend/scripts/lilypond-engine/sw-rule.test.mjs (paths resolve from this file).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const FRONTEND = new URL('../../', import.meta.url)
const pin = JSON.parse(await readFile(new URL('engine/lilypond/engine-pin.json', FRONTEND), 'utf8'))
const INCLUDE = 'page-start-clef-key.ily'

test('the built service worker runtime-caches /engine/lilypond/ in its own cache', async () => {
  const sw = await readFile(new URL('dist/sw.js', FRONTEND), 'utf8')
  assert.ok(sw.includes('musicforge-engine-v1'), 'dist/sw.js names the engine cache')
  assert.ok(sw.includes('/engine/lilypond/'), 'dist/sw.js matches the engine path')
  assert.ok(sw.includes('CacheFirst'), 'dist/sw.js serves the engine cache first')
  assert.ok(!/["']engine\/lilypond\/[^"']+["']/.test(sw), 'no engine file is precached')
})

test('the built service worker never answers an /engine/ navigation with the app shell', async () => {
  const sw = await readFile(new URL('dist/sw.js', FRONTEND), 'utf8')
  const denylist = sw.match(/NavigationRoute\([^]*?denylist:\[([^\]]*)\]/)
  assert.ok(denylist, 'dist/sw.js registers a NavigationRoute with a denylist')
  assert.ok(denylist[1].includes('engine'), `the navigation denylist names engine: ${denylist[1]}`)
})

test('the built service worker never answers an /assets/ navigation with the app shell', async () => {
  const sw = await readFile(new URL('dist/sw.js', FRONTEND), 'utf8')
  const denylist = sw.match(/NavigationRoute\([^]*?denylist:\[([^\]]*)\]/)
  assert.ok(denylist, 'dist/sw.js registers a NavigationRoute with a denylist')
  assert.ok(denylist[1].includes('assets'), `the navigation denylist names assets: ${denylist[1]}`)
})

test('the built service worker keeps the app shell in the renamed precache', async () => {
  // 2026-12-11: the default name (workbox-precache-v2-...) may hold the app page stored under a
  // hashed asset address on devices that updated during the 12-09 deploys. A file already in the
  // precache is never fetched again, so the fix is a new cache name: everything is fetched fresh
  // and cleanupOutdatedCaches deletes the old cache.
  const sw = await readFile(new URL('dist/sw.js', FRONTEND), 'utf8')
  assert.ok(sw.includes('setCacheNameDetails({prefix:"musicforge-shell-2"})'), 'dist/sw.js names the precache prefix')
  assert.ok(sw.includes('cleanupOutdatedCaches()'), 'dist/sw.js deletes the old precache')
})

for (const served of [`public/engine/lilypond/${pin.build}/`, `dist/engine/lilypond/${pin.build}/`]) {
  test(`${served} holds the page-start include, listed in its manifest`, async () => {
    const dir = new URL(served, FRONTEND)
    const bytes = await readFile(new URL(INCLUDE, dir))
    const original = await readFile(new URL(`../${pin.fromRepo[0].path}`, FRONTEND))
    assert.ok(bytes.equals(original), 'the served include is the repo file, byte for byte')
    const manifest = JSON.parse(await readFile(new URL('manifest.json', dir), 'utf8'))
    assert.deepEqual(manifest.files[INCLUDE], [createHash('sha256').update(bytes).digest('hex'), bytes.length])
  })

  test(`${served} serves the optimized wasm, and src/dist-files.mjs pins those bytes`, async () => {
    const dir = new URL(served, FRONTEND)
    const wasm = await readFile(new URL('dist/lilypond.wasm', dir))
    const expected = [createHash('sha256').update(wasm).digest('hex'), wasm.length]
    assert.deepEqual(expected, pin.optimize.output, 'the served wasm is the pass output engine-pin.json expects')
    const distFiles = await readFile(new URL('src/dist-files.mjs', dir), 'utf8')
    assert.ok(distFiles.includes(`'lilypond.wasm': ['${expected[0]}', ${expected[1]}]`), 'the worker checks downloads against the optimized hash')
    assert.ok(!distFiles.includes(pin.dist['lilypond.wasm'][0]), 'and no longer against the upstream one')
    const manifest = JSON.parse(await readFile(new URL('manifest.json', dir), 'utf8'))
    assert.deepEqual(manifest.files['dist/lilypond.wasm'], expected)
  })
}
