// Hosts the LilyPond engine for the gate-2 follow-up experiment. Same { compile, dispose }
// shape as the package's createReusableCompiler, with two independent switches:
//   reuseModule   compile lilypond.wasm once and hand every engine instance the same
//                 WebAssembly.Module (the package recompiles the module on every compile)
//   recycleEvery  terminate the worker and start a new one after that many compiles
//                 (the package keeps one worker for the whole session)
// It also reports an engine crash with its real name, message and stack; the package's
// worker sends only the stack, which on WebKit does not contain the message.
export const MODES = {
  current: { label: 'Current: one worker, module recompiled every compile', reuseModule: false, recycleEvery: 0 },
  'reuse-module': { label: 'Reuse module: one worker, module compiled once', reuseModule: true, recycleEvery: 0 },
  'recycle-worker': { label: 'Recycle worker: new worker every 25 compiles', reuseModule: false, recycleEvery: 25 },
  'reuse-and-recycle': { label: 'Both: module compiled once, new worker every 25 compiles', reuseModule: true, recycleEvery: 25 },
}

/** `spawn()` resolves to a worker handle: { run(job) -> Promise<reply>, terminate() }. */
export function createEngine({ spawn, recycleEvery = 0, now = () => performance.now() }) {
  let worker
  let onWorker = 0
  let compiles = 0
  let generation = 0
  let disposed = false
  let queue = Promise.resolve()
  const spawns = []

  async function run(source, options) {
    if (disposed) throw new Error('Engine has been disposed')
    if (worker && recycleEvery > 0 && onWorker >= recycleEvery) {
      worker.terminate()
      worker = undefined
    }
    if (!worker) {
      const started = now()
      worker = await spawn()
      generation += 1
      onWorker = 0
      spawns.push({ generation, beforeCompile: compiles + 1, ms: Math.round(now() - started) })
    }
    compiles += 1
    onWorker += 1
    let reply
    try {
      reply = await worker.run({ source, ...options })
    } catch (error) {
      // The worker itself died (not a crash inside one compile): the next compile gets a new one.
      worker.terminate()
      worker = undefined
      throw error
    }
    if (reply.type === 'error')
      throw Object.assign(new Error(reply.message), { name: reply.name, stack: reply.stack })
    if (reply.exitCode !== 0)
      throw Object.assign(new Error(`LilyPond exited with code ${reply.exitCode}\n${reply.logs.join('\n')}`), {
        name: 'LilyPondCompileError', exitCode: reply.exitCode, logs: reply.logs,
      })
    return { logs: reply.logs, files: reply.files }
  }

  return {
    compile(source, options = {}) {
      const job = queue.then(() => run(source, options))
      queue = job.then(() => undefined, () => undefined)
      return job
    },
    dispose() {
      disposed = true
      worker?.terminate()
      worker = undefined
    },
    stats: () => ({ compiles, generation, spawns: [...spawns] }),
  }
}

/** Compile lilypond.wasm once, on the page. The Module is then posted to each worker. */
export async function compileModule() {
  const url = new URL('./vendor/lilypond-wasm/dist/lilypond.wasm', import.meta.url)
  try {
    return await WebAssembly.compileStreaming(fetch(url))
  } catch {
    // Most likely a MIME type the streaming compiler refuses.
    const response = await fetch(url)
    if (!response.ok) throw new Error(`lilypond.wasm: ${response.status}`)
    return WebAssembly.compile(await response.arrayBuffer())
  }
}

/** A `spawn` for createEngine: starts engine-worker.mjs and resolves once it has unpacked the runtime. */
export function browserSpawn(module) {
  return () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./engine-worker.mjs', import.meta.url), { type: 'module' })
      let pending
      const handle = {
        run: (job) =>
          new Promise((done, fail) => {
            pending = { done, fail }
            worker.postMessage({ type: 'compile', ...job })
          }),
        terminate: () => worker.terminate(),
      }
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') return resolve(handle)
        if (data.type === 'init-error') return reject(new Error(`engine worker did not start: ${data.message}`))
        const job = pending
        pending = undefined
        job?.done(data)
      }
      worker.onerror = (event) => {
        const error = new Error(event.message || 'engine worker failed')
        if (pending) {
          pending.fail(error)
          pending = undefined
        } else reject(error)
      }
      worker.postMessage({ type: 'init', module })
    })
}
