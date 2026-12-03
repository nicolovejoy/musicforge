// The pure parts of the wasm-opt step in fetch-engine.mjs (engine build 0.2.0-mf2).
//
// Why the step exists: on Safari 27.2 (WebKit 625) a few huge functions of the upstream
// lilypond.wasm (one has 9,061 locals) run cold in JavaScriptCore's interpreter and overflow the
// worker's stack, so every compile fails with "Maximum call stack size exceeded". Binaryen's
// --coalesce-locals shrinks those frames. The pass runs at fetch time, on bytes already verified
// against the upstream hash in engine-pin.json "dist"; its output is verified against the hash in
// engine-pin.json "optimize.output", so the build is deterministic and fails loudly on drift.

/** The wasm-opt command line: the pinned flags, then the input and -o output. */
export function wasmOptArgs(optimize, input, output) {
  return [...optimize.flags, input, '-o', output]
}

/** The installed package.json must be the tool engine-pin.json names, at that exact version. */
export function checkInstalledTool(tool, installed) {
  if (installed.name !== tool.package || installed.version !== tool.version)
    throw new Error(
      `node_modules holds ${installed.name}@${installed.version}, engine-pin.json optimize.tool pins ${tool.package}@${tool.version}. ` +
        `Run npm ci in frontend/ (the devDependency is pinned to the same exact version).`,
    )
}

/** The optimized file must be exactly the bytes the pin expects; `digest` is a sync hex SHA-256. */
export function verifyOptimized(name, bytes, [sha256, size], digest) {
  const actual = digest(bytes)
  if (bytes.length !== size || actual !== sha256)
    throw new Error(
      `${name} after wasm-opt: expected ${size} bytes with SHA-256 ${sha256}, got ${bytes.length} bytes with ${actual}. ` +
        `The pass is no longer deterministic or its tool or flags changed. If the change is intended, set engine-pin.json ` +
        `optimize.output to the new values and bump "build" (and ENGINE_BUILD in src/engine/lilypond/lilypondEngineLogic.ts).`,
    )
}

/**
 * Rewrites one entry of the served src/dist-files.mjs, which the worker checks every download
 * against at run time. Refuses a file that lists the name other than exactly once.
 */
export function pinDistFile(source, name, [sha256, size]) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const entry = new RegExp(`'${escaped}':\\s*\\[\\s*'[0-9a-f]{64}',\\s*\\d+,?\\s*\\]`, 'g')
  const found = source.match(entry) ?? []
  if (found.length !== 1) throw new Error(`src/dist-files.mjs lists ${name} ${found.length} times, expected once`)
  return source.replace(entry, `'${name}': ['${sha256}', ${size}]`)
}
