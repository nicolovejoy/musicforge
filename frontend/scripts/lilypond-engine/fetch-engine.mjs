// Assembles the LilyPond engine module for serving at /engine/lilypond/<build>/.
//
//   node frontend/scripts/lilypond-engine/fetch-engine.mjs [--out DIR] [--pin FILE]
//
// Downloads the pinned @sightread/lilypond-wasm tarball from npm (cached under
// frontend/node_modules/.cache/lilypond-engine/), checks its integrity and every engine file
// against frontend/engine/lilypond/engine-pin.json, and writes, by default, to
// frontend/public/engine/lilypond/<build>/ (gitignored: about 31 MB of binaries):
//
//   worker.mjs, worker-logic.mjs, COPYING   ours, GPL-3.0-or-later
//   page-start-clef-key.ily                 ours, from lilypond/ at the repo root, pinned by SHA-256
//   src/runtime.mjs                         upstream, unmodified
//   src/dist-files.mjs                      upstream, with the lilypond.wasm entry set to the optimized file (below)
//   dist/lilypond.mjs, dist/runtime.data.bin   upstream engine, unmodified
//   dist/lilypond.wasm                      upstream engine passed through binaryen's wasm-opt (engine-pin.json "optimize")
//   LICENSE, licenses/, build/sources.json   upstream license texts and source list
//   index.html                               the source-offer page (mirror links from source-mirror.json)
//   manifest.json                            every served file with its SHA-256 and size
//
// The wasm-opt pass (build 0.2.0-mf2, optimize-logic.mjs) runs on the upstream bytes after they are
// checked against "dist", and its output is checked against "optimize.output": the same input, tool
// and flags must give the same bytes, or the build stops.
//
// Nothing here is part of the app bundle. Plan: docs/superpowers/specs/2026-10-31-lilypond-engine-hosting.md.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fillSourceOffer } from './mirror-sources.mjs'
import { checkInstalledTool, pinDistFile, verifyOptimized, wasmOptArgs } from './optimize-logic.mjs'

const FRONTEND = fileURLToPath(new URL('../../', import.meta.url))
const ENGINE_SRC = join(FRONTEND, 'engine', 'lilypond')
const REPO = join(FRONTEND, '..')
const CACHE = join(FRONTEND, 'node_modules', '.cache', 'lilypond-engine')
const PRECACHE_LIMIT = 6 * 1024 * 1024

const pinArg = process.argv.indexOf('--pin')
const PIN = pinArg > 0 ? process.argv[pinArg + 1] : join(ENGINE_SRC, 'engine-pin.json')
const pin = JSON.parse(await readFile(PIN, 'utf8'))
const outArg = process.argv.indexOf('--out')
const OUT = outArg > 0 ? process.argv[outArg + 1] : join(FRONTEND, 'public', 'engine', 'lilypond', pin.build)

const hash = (algorithm, bytes, encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding)

async function tarball() {
  const { tarball: url, integrity, tarballSha256, version } = pin.upstream
  const path = join(CACHE, `lilypond-wasm-${version}.tgz`)
  const verified = (bytes) => `sha512-${hash('sha512', bytes, 'base64')}` === integrity && hash('sha256', bytes) === tarballSha256
  if (existsSync(path)) {
    const bytes = await readFile(path)
    if (verified(bytes)) return path
  }
  process.stderr.write(`fetching ${url}\n`)
  const response = await fetch(url, { signal: AbortSignal.timeout(20 * 60_000) })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!verified(bytes)) throw new Error(`${url}: integrity does not match engine-pin.json`)
  await mkdir(CACHE, { recursive: true })
  await writeFile(path, bytes)
  return path
}

// Runs the pinned binaryen over dist/<file> in the output directory, checks the result against
// the pin, and points the served src/dist-files.mjs at it (the worker verifies every download
// against that file). The input is the copy already verified against the upstream hash.
async function optimize() {
  const { optimize: spec } = pin
  const require = createRequire(import.meta.url)
  const manifestPath = require.resolve(`${spec.tool.package}/package.json`)
  checkInstalledTool(spec.tool, JSON.parse(await readFile(manifestPath, 'utf8')))
  const bin = join(dirname(manifestPath), 'bin', spec.tool.bin)
  const target = join(OUT, 'dist', spec.file)
  const result = join(OUT, 'dist', `${spec.file}.optimized`)
  const started = Date.now()
  execFileSync(process.execPath, [bin, ...wasmOptArgs(spec, target, result)], { stdio: ['ignore', 'inherit', 'inherit'] })
  const bytes = await readFile(result)
  verifyOptimized(spec.file, bytes, spec.output, (b) => hash('sha256', b))
  await rename(result, target)
  const distFilesPath = join(OUT, 'src', 'dist-files.mjs')
  await writeFile(distFilesPath, pinDistFile(await readFile(distFilesPath, 'utf8'), spec.file, spec.output))
  console.log(`${spec.tool.package}@${spec.tool.version} ${spec.tool.bin}: dist/${spec.file} ${pin.dist[spec.file][1]} -> ${bytes.length} bytes in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out.sort()
}

// Repo files served under /engine/lilypond/<build>/ are pinned by content: every path there is
// versioned and cached as immutable, so an edit must ship under a new build, never the old path.
async function checkRepoFiles() {
  for (const { path, sha256 } of pin.fromRepo ?? []) {
    const actual = hash('sha256', await readFile(join(REPO, path)))
    if (actual !== sha256)
      throw new Error(
        `${path} has sha256 ${actual}, engine-pin.json pins ${sha256}. The file changed: bump "build" in engine-pin.json ` +
          `(and ENGINE_BUILD in src/engine/lilypond/lilypondEngineLogic.ts), then set this sha256.`,
      )
  }
}

async function main() {
  await checkRepoFiles()
  const archive = await tarball()
  await mkdir(CACHE, { recursive: true })
  // Extracted into its own fresh directory; nothing from the archive is executed.
  const scratch = await mkdtemp(join(CACHE, 'extract-'))
  try {
    execFileSync('tar', ['-xzf', archive, '-C', scratch])
    const pkg = join(scratch, 'package')
    const meta = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'))
    if (meta.name !== pin.upstream.package || meta.version !== pin.upstream.version)
      throw new Error(`tarball holds ${meta.name}@${meta.version}, pin says ${pin.upstream.package}@${pin.upstream.version}`)

    // The engine files must match our pin, and the package's own dist-files.mjs must agree,
    // since the worker verifies downloads against that file at run time.
    const distFiles = await readFile(join(pkg, 'src', 'dist-files.mjs'), 'utf8')
    for (const [name, [sha256, size]] of Object.entries(pin.dist)) {
      const bytes = await readFile(join(pkg, 'dist', name))
      if (bytes.length !== size || hash('sha256', bytes) !== sha256) throw new Error(`dist/${name} does not match engine-pin.json`)
      if (!distFiles.includes(sha256) || !distFiles.includes(String(size))) throw new Error(`src/dist-files.mjs does not pin dist/${name} as engine-pin.json does`)
    }

    await rm(OUT, { recursive: true, force: true })
    await mkdir(OUT, { recursive: true })
    for (const path of pin.fromPackage) {
      await mkdir(dirname(join(OUT, path)), { recursive: true })
      await cp(join(pkg, path), join(OUT, path), { recursive: true })
    }
    if (pin.optimize) await optimize()
    for (const name of pin.ours) await cp(join(ENGINE_SRC, name), join(OUT, name))
    // Repo files the engraver's caller fetches next to the engine (the page-start include),
    // served flat under their base name.
    for (const { path } of pin.fromRepo ?? []) await cp(join(REPO, path), join(OUT, basename(path)))

    // The source offer: our mirror first, upstream second (source-mirror.json, from mirror-sources.mjs).
    const sources = JSON.parse(await readFile(join(pkg, 'build', 'sources.json'), 'utf8'))
    const mirrorPath = join(ENGINE_SRC, 'source-mirror.json')
    const mirror = existsSync(mirrorPath) ? JSON.parse(await readFile(mirrorPath, 'utf8')) : null
    const page = fillSourceOffer(await readFile(join(ENGINE_SRC, 'source-offer.html'), 'utf8'), { pin, sources, mirror })
    await writeFile(join(OUT, 'index.html'), page)

    const files = {}
    for (const full of await walk(OUT)) {
      const bytes = await readFile(full)
      files[relative(OUT, full).split('\\').join('/')] = [hash('sha256', bytes), bytes.length]
    }
    await writeFile(join(OUT, 'manifest.json'), JSON.stringify({ build: pin.build, upstream: pin.upstream, files }, null, 1) + '\n')

    let total = 0
    for (const [path, [, size]] of Object.entries(files)) {
      total += size
      if (size > 100_000) {
        const flag = size > PRECACHE_LIMIT ? '  (over the 6 MiB precache limit)' : ''
        console.log(`${path.padEnd(24)} ${(size / 1048576).toFixed(2).padStart(6)} MiB${flag}`)
      }
    }
    console.log(`assembled ${OUT}: ${Object.keys(files).length} files, ${(total / 1048576).toFixed(1)} MiB`)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

await main()
