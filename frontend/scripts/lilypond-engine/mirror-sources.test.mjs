// The engine's source mirror (GPLv3 section 6(d)): the list of files to mirror and the
// source-offer page fill. Run: node --test frontend/scripts/lilypond-engine/mirror-sources.test.mjs
// (paths resolve from this file, so any cwd works).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { fillSourceOffer, mirrorPlan, parseWrap } from './mirror-sources.mjs'

const FRONTEND = new URL('../../', import.meta.url)
const pin = JSON.parse(await readFile(new URL('engine/lilypond/engine-pin.json', FRONTEND), 'utf8'))
const template = await readFile(new URL('engine/lilypond/source-offer.html', FRONTEND), 'utf8')
const BUCKET_URL = 'https://musicforge-engine-sources.s3.us-east-1.amazonaws.com'
const PREFIX = `${BUCKET_URL}/lilypond-wasm/${pin.upstream.version}/`

const sources = [
  ['zlib-1.3.1.tar.gz', 'https://zlib.net/fossils/zlib-1.3.1.tar.gz', 'a'.repeat(64)],
  ['glib-2.82.5.tar.xz', 'https://download.gnome.org/sources/glib/2.82/glib-2.82.5.tar.xz', 'b'.repeat(64)],
]
const wrapText = `[wrap-file]
directory = pcre2-10.42
source_url = https://github.com/PhilipHazel/pcre2/releases/download/pcre2-10.42/pcre2-10.42.tar.bz2
source_filename = pcre2-10.42.tar.bz2
source_hash = ${'c'.repeat(64)}
patch_filename = pcre2_10.42-2_patch.zip
patch_url = https://wrapdb.mesonbuild.com/v2/pcre2_10.42-2/get_patch
patch_hash = ${'d'.repeat(64)}
wrapdb_version = 10.42-2

[provide]
libpcre2-8 = libpcre2_8
`
const TARBALL = `lilypond-wasm-${pin.upstream.version}.tgz`
const PCRE2 = ['pcre2-10.42.tar.bz2', 'pcre2_10.42-2_patch.zip']

test('parseWrap reads the source and patch entries of a Meson wrap', () => {
  const wrap = parseWrap(wrapText)
  assert.equal(wrap.source_filename, 'pcre2-10.42.tar.bz2')
  assert.equal(wrap.source_hash, 'c'.repeat(64))
  assert.equal(wrap.patch_url, 'https://wrapdb.mesonbuild.com/v2/pcre2_10.42-2/get_patch')
  assert.equal(wrap['libpcre2-8'], undefined, 'only the [wrap-file] section is read')
})

test('the mirror plan is the npm tarball, every archive in sources.json, then PCRE2 from the GLib wrap', () => {
  const plan = mirrorPlan({ pin, sources, wrapText, bucketUrl: BUCKET_URL })
  assert.equal(plan.bucketUrl, BUCKET_URL)
  assert.deepEqual(plan.files.map((f) => f.name), [TARBALL, 'zlib-1.3.1.tar.gz', 'glib-2.82.5.tar.xz', ...PCRE2])
  assert.deepEqual(plan.files[0], {
    name: TARBALL,
    sha256: pin.upstream.tarballSha256,
    url: PREFIX + TARBALL,
    upstream: pin.upstream.tarball,
  })
  assert.deepEqual(plan.files[1], { name: 'zlib-1.3.1.tar.gz', sha256: 'a'.repeat(64), url: PREFIX + 'zlib-1.3.1.tar.gz', upstream: sources[0][1] })
  const [pcre2, patch] = plan.files.slice(3)
  assert.equal(pcre2.sha256, 'c'.repeat(64))
  assert.equal(pcre2.upstream, 'https://github.com/PhilipHazel/pcre2/releases/download/pcre2-10.42/pcre2-10.42.tar.bz2')
  assert.equal(pcre2.from, 'glib-2.82.5.tar.xz:glib-2.82.5/subprojects/pcre2.wrap')
  assert.equal(patch.sha256, 'd'.repeat(64))
  assert.equal(patch.url, PREFIX + 'pcre2_10.42-2_patch.zip')
})

const mirror = mirrorPlan({ pin, sources, wrapText, bucketUrl: BUCKET_URL })

// The anchors inside one <li>, in document order.
const anchorsIn = (page, text) => {
  const li = page.split('\n').find((line) => line.includes('<li>') && line.includes(text))
  assert.ok(li, `the page has a list item for ${text}`)
  return [...li.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
}

test('the filled page lists our mirror first and upstream second for every file', () => {
  const page = fillSourceOffer(template, { pin, sources, mirror })
  assert.doesNotMatch(page, /\{\{[A-Z_0-9]+\}\}/, 'no placeholder is left')
  for (const file of mirror.files) {
    const label = file.name === TARBALL ? `(<code>${pin.upstream.integrity}</code>)` : `<code>${file.sha256}</code>`
    assert.deepEqual(anchorsIn(page, label), [file.url, file.upstream], file.name)
  }
  assert.ok(page.includes('subprojects/pcre2.wrap'), 'the page says where the PCRE2 entries come from')
})

test('without a mirror the page links upstream only, as before', () => {
  const page = fillSourceOffer(template, { pin, sources, mirror: null })
  assert.doesNotMatch(page, /\{\{[A-Z_0-9]+\}\}/)
  assert.deepEqual(anchorsIn(page, `<code>${'a'.repeat(64)}</code>`), [sources[0][1]])
  assert.ok(!page.includes('amazonaws.com'))
})

test('the page says the wasm was passed through wasm-opt, with the tool, flags and both hashes', () => {
  const page = fillSourceOffer(template, { pin, sources, mirror: null })
  assert.match(page, /unmodified, except <code>dist\/lilypond\.wasm<\/code>/)
  assert.ok(page.includes(`<code>wasm-opt ${pin.optimize.flags.join(' ')} in.wasm -o out.wasm</code>`), 'the exact command is printed')
  assert.ok(page.includes(pin.optimize.modified) && page.includes('section 5(a)'), 'the modification date is stated')
  assert.match(page, /simplify-locals<\/code> and <code>--vacuum<\/code> rewrite code/, 'says the passes rewrite code')
  assert.doesNotMatch(page, /changes nothing else|MusicForge repository/)
  for (const text of [pin.optimize.tool.version, pin.optimize.output[0], pin.dist['lilypond.wasm'][0], ...pin.optimize.flags])
    assert.ok(page.includes(text), `the page names ${text}`)
  const plain = structuredClone(pin)
  delete plain.optimize
  const unchanged = fillSourceOffer(template, { pin: plain, sources, mirror: null })
  assert.doesNotMatch(unchanged, /wasm-opt|\{\{/)
  assert.match(unchanged, /unmodified\./)
})

test('the fill refuses a mirror that disagrees with sources.json or the pin', () => {
  const bad = structuredClone(mirror)
  bad.files[1].sha256 = 'e'.repeat(64)
  assert.throws(() => fillSourceOffer(template, { pin, sources, mirror: bad }), /zlib-1\.3\.1\.tar\.gz/)
  const missing = structuredClone(mirror)
  missing.files.splice(2, 1)
  assert.throws(() => fillSourceOffer(template, { pin, sources, mirror: missing }), /glib-2\.82\.5\.tar\.xz/)
  const tarball = structuredClone(mirror)
  tarball.files[0].sha256 = 'f'.repeat(64)
  assert.throws(() => fillSourceOffer(template, { pin, sources, mirror: tarball }), /lilypond-wasm/)
})

// The committed source-mirror.json against the real sources.json, read from the cached npm
// tarball (fetch-engine.mjs downloads it; skipped where it has not run).
const cachedTarball = fileURLToPath(new URL(`node_modules/.cache/lilypond-engine/${TARBALL}`, FRONTEND))
test('the committed source-mirror.json covers the tarball, every archive in sources.json and PCRE2', { skip: !existsSync(cachedTarball) && 'no cached engine tarball' }, async () => {
  const real = JSON.parse(execFileSync('tar', ['-xzOf', cachedTarball, 'package/build/sources.json'], { encoding: 'utf8' }))
  const committed = JSON.parse(await readFile(new URL('engine/lilypond/source-mirror.json', FRONTEND), 'utf8'))
  assert.equal(real.length, 16)
  assert.deepEqual(committed.files.map((f) => f.name), [TARBALL, ...real.map(([name]) => name), ...PCRE2])
  for (const [name, upstream, sha256] of real) {
    const file = committed.files.find((f) => f.name === name)
    assert.deepEqual([file.sha256, file.upstream], [sha256, upstream], name)
  }
  for (const file of committed.files) assert.equal(file.url, `${committed.bucketUrl}/lilypond-wasm/${pin.upstream.version}/${file.name}`)
  assert.equal(committed.files[0].sha256, pin.upstream.tarballSha256)
  // Fills without complaint against the real list.
  fillSourceOffer(template, { pin, sources: real, mirror: committed })
})
