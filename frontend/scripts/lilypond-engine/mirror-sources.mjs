// Mirrors the LilyPond engine's corresponding source into a bucket we own (GPLv3 section 6(d)).
//
//   node frontend/scripts/lilypond-engine/mirror-sources.mjs [--bucket musicforge-engine-sources]
//     [--region us-east-1] [--dir DIR] [--write-json] [--apply]
//
// The files: the pinned @sightread/lilypond-wasm npm tarball, the 16 archives in its
// build/sources.json, and PCRE2, which GLib's Meson build fetches as a subproject from the URL
// and SHA-256 in glib-<version>/subprojects/pcre2.wrap (read here from the verified GLib archive;
// the wrap's Meson build-file patch comes with it). Each is downloaded into --dir (default
// frontend/node_modules/.cache/lilypond-engine/sources/) and checked against its SHA-256.
//
// Dry run by default: downloads and verifies, prints the uploads it would make, and says whether
// frontend/engine/lilypond/source-mirror.json matches. --write-json rewrites that file (local
// only). --apply uploads each file with `aws s3 cp` to s3://<bucket>/lilypond-wasm/<upstream
// version>/<name>, checks each object's size, and writes the json. fetch-engine.mjs fills the
// source-offer page from the json: our mirror first, upstream second.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const hash = (algorithm, bytes, encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding)
export const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const bucketUrlFor = (bucket, region) => `https://${bucket}.s3.${region}.amazonaws.com`
const keyFor = (pin, name) => `lilypond-wasm/${pin.upstream.version}/${name}`
const tarballName = (pin) => `lilypond-wasm-${pin.upstream.version}.tgz`

// The [wrap-file] section of a Meson wrap, as key = value pairs.
export function parseWrap(text) {
  const out = {}
  let section = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const header = line.match(/^\[(.+)\]$/)
    if (header) section = header[1]
    else if (section === 'wrap-file') {
      const eq = line.indexOf('=')
      if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
    }
  }
  return out
}

const glibOf = (sources) => {
  const glib = sources.find(([name]) => /^glib-[\d.]+\.tar\.xz$/.test(name))
  if (!glib) throw new Error('sources.json has no glib archive')
  return glib
}
const wrapPathIn = (glibName) => `${glibName.replace(/\.tar\.xz$/, '')}/subprojects/pcre2.wrap`

// Every file to mirror, in page order: the tarball, sources.json, then the GLib subproject.
export function mirrorPlan({ pin, sources, wrapText, bucketUrl }) {
  const entry = (name, sha256, upstream, extra = {}) => ({ name, sha256, url: `${bucketUrl}/${keyFor(pin, name)}`, upstream, ...extra })
  const wrap = parseWrap(wrapText)
  for (const key of ['source_filename', 'source_url', 'source_hash', 'patch_filename', 'patch_url', 'patch_hash'])
    if (!/\S/.test(wrap[key] ?? '')) throw new Error(`pcre2.wrap has no ${key}`)
  const from = `${glibOf(sources)[0]}:${wrapPathIn(glibOf(sources)[0])}`
  return {
    bucketUrl,
    upstreamVersion: pin.upstream.version,
    files: [
      entry(tarballName(pin), pin.upstream.tarballSha256, pin.upstream.tarball),
      ...sources.map(([name, url, sha256]) => entry(name, sha256, url)),
      entry(wrap.source_filename, wrap.source_hash, wrap.source_url, { from }),
      entry(wrap.patch_filename, wrap.patch_hash, wrap.patch_url, { from }),
    ],
  }
}

// The mirror must name the same bytes as the pin and sources.json, or the page would offer
// something other than what we serve.
function checkMirror(pin, sources, mirror) {
  const byName = new Map(mirror.files.map((f) => [f.name, f]))
  const expect = [[tarballName(pin), pin.upstream.tarballSha256], ...sources.map(([name, , sha256]) => [name, sha256])]
  for (const [name, sha256] of expect) {
    const file = byName.get(name)
    if (!file) throw new Error(`source-mirror.json has no entry for ${name}`)
    if (file.sha256 !== sha256) throw new Error(`source-mirror.json has a different SHA-256 for ${name}`)
  }
}

const link = (href, text = href) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`
const both = (file) => `${link(file.url)} (upstream: ${link(file.upstream)})`

// Fills source-offer.html. With a mirror, each file links our copy first and upstream second.
export function fillSourceOffer(template, { pin, sources, mirror }) {
  if (mirror) checkMirror(pin, sources, mirror)
  const mirrored = (name) => mirror?.files.find((f) => f.name === name)
  const tarball = mirrored(tarballName(pin))
  const archives = sources
    .map(([name, url, sha256]) => {
      const file = mirrored(name)
      return file
        ? `      <li>${link(file.url, name)} <code>${sha256}</code> (upstream: ${link(url)})</li>`
        : `      <li>${link(url, name)} <code>${sha256}</code></li>`
    })
    .join('\n')
  const subproject = (mirror?.files ?? []).filter((f) => f.from)
  const subprojectBlock = subproject.length
    ? [
        `  <li>PCRE2, which GLib's Meson build fetches as a subproject, from the URLs and SHA-256s in`,
        `    <code>${escapeHtml(subproject[0].from.split(':')[1])}</code> (the archive and Meson's build-file patch for it):`,
        '    <ul>',
        ...subproject.map((f) => `      <li>${link(f.url, f.name)} <code>${f.sha256}</code> (upstream: ${link(f.upstream)})</li>`),
        '    </ul>',
        '  </li>',
      ].join('\n')
    : ''
  const note = mirror
    ? `<p>The first link for each file is MusicForge's own copy, under <code>${escapeHtml(mirror.bucketUrl)}/</code>, with the\nsame SHA-256; the upstream address follows it.</p>`
    : ''
  const fill = {
    BUILD: pin.build,
    LILYPOND: pin.lilypond,
    UPSTREAM_PACKAGE: pin.upstream.package,
    UPSTREAM_VERSION: pin.upstream.version,
    UPSTREAM_TAG: pin.upstream.tag,
    UPSTREAM_COMMIT: pin.upstream.commit,
    UPSTREAM_REPO: pin.upstream.repository,
    UPSTREAM_TARBALL: pin.upstream.tarball,
    UPSTREAM_INTEGRITY: pin.upstream.integrity,
  }
  const opt = pin.optimize
  const optimizeExcept = opt
    ? `, except <code>dist/${escapeHtml(opt.file)}</code> and its one line in <code>src/dist-files.mjs</code> (see below)`
    : ''
  const flags = opt ? opt.flags.map(escapeHtml).join(' ') : ''
  const optimizeNote = opt
    ? [
        `<p><strong>Modification notice.</strong> On ${escapeHtml(opt.modified)} MusicForge modified <code>dist/${escapeHtml(opt.file)}</code> as follows`,
        `(GPLv3 section 5(a)). The upstream module (SHA-256 <code>${escapeHtml(pin.dist[opt.file][0])}</code>, ${pin.dist[opt.file][1]} bytes, in the package above)`,
        `is run through Binaryen's <code>${escapeHtml(opt.tool.bin)}</code>, from the <code>${escapeHtml(opt.tool.package)}</code> npm package, version`,
        `<code>${escapeHtml(opt.tool.version)}</code> (Apache-2.0), when the engine is assembled. The exact command:</p>`,
        `<p><code>${escapeHtml(opt.tool.bin)} ${flags} in.wasm -o out.wasm</code></p>`,
        `<p>where <code>in.wasm</code> is the upstream module and <code>out.wasm</code> is what is served here:`,
        `SHA-256 <code>${escapeHtml(opt.output[0])}</code>, ${opt.output[1]} bytes. The result is the same on every run.`,
        `The passes rewrite function bodies: <code>--simplify-locals</code> and <code>--vacuum</code> rewrite code (merging or`,
        `removing local reads and writes, deleting no-op instructions), and <code>--coalesce-locals</code> and <code>--reorder-locals</code>`,
        `give variables shared and reordered local slots, so the instructions of many functions differ from upstream's.`,
        `They keep the module's functions, imports, exports, memory and data, and, with <code>--debuginfo</code>, its function-name`,
        `section; they remove nothing but redundant instructions and local slots. <code>src/dist-files.mjs</code> lists the`,
        `served module's hash and size in place of upstream's.</p>`,
      ].join('\n')
    : ''
  let page = template
  for (const [key, value] of Object.entries(fill)) page = page.replaceAll(`{{${key}}}`, escapeHtml(value))
  page = page
    .replace('{{TARBALL_LINKS}}', tarball ? both(tarball) : link(pin.upstream.tarball))
    .replace('{{SOURCE_ARCHIVES}}', archives)
    .replace('{{SUBPROJECT_ARCHIVES}}\n', subprojectBlock ? subprojectBlock + '\n' : '')
    .replace('{{MIRROR_NOTE}}\n', note ? note + '\n' : '')
    .replace('{{OPTIMIZE_NOTE}}\n', () => (optimizeNote ? optimizeNote + '\n' : ''))
    .replace('{{OPTIMIZE_EXCEPT}}', () => optimizeExcept)
  if (/\{\{[A-Z_0-9]+\}\}/.test(page)) throw new Error('source-offer.html has an unfilled placeholder')
  return page
}

// ---- the command ----

const FRONTEND = fileURLToPath(new URL('../../', import.meta.url))
const ENGINE_SRC = join(FRONTEND, 'engine', 'lilypond')
const CACHE = join(FRONTEND, 'node_modules', '.cache', 'lilypond-engine')
const MIRROR_JSON = join(ENGINE_SRC, 'source-mirror.json')

const CONTENT_TYPES = [
  [/\.(tgz|tar\.gz)$/, 'application/gzip'],
  [/\.tar\.xz$/, 'application/x-xz'],
  [/\.tar\.bz2$/, 'application/x-bzip2'],
  [/\.zip$/, 'application/zip'],
]
const contentType = (name) => CONTENT_TYPES.find(([re]) => re.test(name))?.[1] ?? 'application/octet-stream'

// Downloads url to path unless path already holds the bytes; refuses a SHA-256 mismatch.
async function fetchVerified(url, path, sha256) {
  if (existsSync(path) && hash('sha256', await readFile(path)) === sha256) return 'cached'
  process.stderr.write(`fetching ${url}\n`)
  const response = await fetch(url, { signal: AbortSignal.timeout(20 * 60_000) })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const got = hash('sha256', bytes)
  if (got !== sha256) throw new Error(`${url}: SHA-256 ${got}, expected ${sha256}`)
  await writeFile(`${path}.part`, bytes)
  await rename(`${path}.part`, path)
  return 'downloaded'
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : fallback
}

async function main() {
  const apply = process.argv.includes('--apply')
  const writeJson = apply || process.argv.includes('--write-json')
  const bucket = arg('--bucket', 'musicforge-engine-sources')
  const region = arg('--region', 'us-east-1')
  const dir = arg('--dir', join(CACHE, 'sources'))
  const pin = JSON.parse(await readFile(join(ENGINE_SRC, 'engine-pin.json'), 'utf8'))
  await mkdir(dir, { recursive: true })

  // The tarball, checked against the pin's SHA-256 and npm integrity; sources.json read from it.
  // fetch-engine.mjs's cached copy serves when it holds the pinned bytes.
  const cached = join(CACHE, tarballName(pin))
  const reuse = existsSync(cached) && hash('sha256', await readFile(cached)) === pin.upstream.tarballSha256
  const tgz = reuse ? cached : join(dir, tarballName(pin))
  const state = { [tarballName(pin)]: reuse ? 'cached' : await fetchVerified(pin.upstream.tarball, tgz, pin.upstream.tarballSha256) }
  if (`sha512-${hash('sha512', await readFile(tgz), 'base64')}` !== pin.upstream.integrity) throw new Error(`${tgz}: npm integrity does not match engine-pin.json`)
  const sources = JSON.parse(execFileSync('tar', ['-xzOf', tgz, 'package/build/sources.json'], { encoding: 'utf8' }))
  for (const [name, url, sha256] of sources) state[name] = await fetchVerified(url, join(dir, name), sha256)

  // PCRE2's URL and SHA-256 come from the wrap inside the GLib archive just verified.
  const [glibName] = glibOf(sources)
  const wrapText = execFileSync('tar', ['-xJOf', join(dir, glibName), wrapPathIn(glibName)], { encoding: 'utf8' })
  const plan = mirrorPlan({ pin, sources, wrapText, bucketUrl: bucketUrlFor(bucket, region) })
  for (const file of plan.files.filter((f) => f.from)) state[file.name] = await fetchVerified(file.upstream, join(dir, file.name), file.sha256)

  const pathOf = (name) => (name === tarballName(pin) ? tgz : join(dir, name))
  let total = 0
  for (const file of plan.files) {
    const size = (await readFile(pathOf(file.name))).length
    total += size
    console.log(`sha256 ok  ${file.name.padEnd(30)} ${(size / 1048576).toFixed(2).padStart(7)} MiB  ${state[file.name]}`)
  }
  console.log(`${plan.files.length} files verified, ${(total / 1048576).toFixed(1)} MiB, in ${dir}`)

  const json = JSON.stringify(plan, null, 1) + '\n'
  const committed = existsSync(MIRROR_JSON) ? await readFile(MIRROR_JSON, 'utf8') : null
  console.log(committed === json ? 'source-mirror.json matches' : 'source-mirror.json differs from this plan')

  for (const file of plan.files) {
    const cmd = ['s3', 'cp', pathOf(file.name), `s3://${bucket}/${keyFor(pin, file.name)}`, '--content-type', contentType(file.name), '--cache-control', 'public, max-age=31536000, immutable', '--only-show-errors']
    if (!apply) {
      console.log(`would run: aws ${cmd.map((a) => (/\s/.test(a) ? `'${a}'` : a)).join(' ')}`)
      continue
    }
    execFileSync('aws', cmd, { stdio: 'inherit' })
    const head = JSON.parse(execFileSync('aws', ['s3api', 'head-object', '--bucket', bucket, '--key', keyFor(pin, file.name)], { encoding: 'utf8' }))
    const size = (await readFile(pathOf(file.name))).length
    if (head.ContentLength !== size) throw new Error(`${file.name}: uploaded ${head.ContentLength} bytes, expected ${size}`)
    console.log(`uploaded   ${file.url}`)
  }
  if (writeJson) {
    await writeFile(MIRROR_JSON, json)
    console.log(`wrote ${MIRROR_JSON}`)
  } else console.log('dry run: nothing uploaded, nothing written (--apply uploads, --write-json writes the json)')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
