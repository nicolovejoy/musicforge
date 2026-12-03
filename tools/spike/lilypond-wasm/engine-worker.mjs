// Worker for engine.mjs. Runs the package's own compile() (vendor/lilypond-wasm/src/runtime.mjs).
// When the page sends a compiled WebAssembly.Module, every engine instance is made from it
// through Emscripten's instantiateWasm hook; build-site.mjs patches the vendored runtime.mjs to
// pass globalThis.spikeInstantiateWasm to createLilyPond(). With no module the hook is unset
// and the engine fetches and compiles lilypond.wasm itself, as the package does.
import { compile, loadRuntime } from './vendor/lilypond-wasm/src/runtime.mjs'

let assets
let failJob

const describe = (error) => ({
  name: String(error?.name ?? ''),
  message: String(error?.message ?? error),
  stack: String(error?.stack ?? ''),
})

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      if (data.module) {
        globalThis.spikeInstantiateWasm = (imports, done) => {
          WebAssembly.instantiate(data.module, imports).then(done, (error) => failJob?.(error))
          return {}
        }
      }
      assets = await loadRuntime()
      self.postMessage({ type: 'ready' })
    } catch (error) {
      self.postMessage({ type: 'init-error', ...describe(error) })
    }
    return
  }
  try {
    const { type, source, ...options } = data
    // A failed instantiation inside the hook cannot reject createLilyPond(), so it rejects here.
    const hookFailed = new Promise((_, reject) => (failJob = reject))
    const result = await Promise.race([compile(source, { ...options, assets }), hookFailed])
    self.postMessage({ type: 'result', ...result }, Object.values(result.files).map((bytes) => bytes.buffer))
  } catch (error) {
    self.postMessage({ type: 'error', ...describe(error) })
  }
}
