// Thin shell around the LilyPond engine worker: starts it, loads the engine once per worker,
// runs one compile at a time, and replaces the worker after a crash, a timeout or a worker
// failure. The decisions live in lilypondEngineLogic.ts. Not wired into any component yet.
import {
  ENGINE_BUILD,
  LilyPondEngineError,
  compileRequest,
  engineWorkerUrl,
  errorInfo,
  inputProblems,
  interpretCompileReply,
  interpretLoadReply,
  isReplyTo,
  recyclesWorker,
  type CompileInput,
  type CompileOutput,
  type EngineLoadInfo,
  type EngineRequest,
} from './lilypondEngineLogic'

/** The worker as the client sees it; a fake in tests. */
export interface EnginePort {
  post(message: EngineRequest): void
  listen(onMessage: (data: unknown) => void, onFailure: (message: string) => void): void
  terminate(): void
}

export type SpawnEnginePort = () => EnginePort

export function browserSpawn(workerUrl: string): SpawnEnginePort {
  return () => {
    const worker = new Worker(workerUrl, { type: 'module', name: 'lilypond-engine' })
    return {
      post: (message) => worker.postMessage(message),
      listen: (onMessage, onFailure) => {
        worker.onmessage = (event: MessageEvent) => onMessage(event.data)
        worker.onerror = (event: ErrorEvent) => {
          event.preventDefault()
          onFailure(event.message || 'the engine worker failed to start or threw')
        }
        worker.onmessageerror = () => onFailure('a message from the engine worker could not be read')
      },
      terminate: () => worker.terminate(),
    }
  }
}

export interface LilyPondEngineOptions {
  /** Engine build directory under /engine/lilypond/. */
  readonly build?: string
  /** Overrides the worker URL derived from `build`. */
  readonly workerUrl?: string
  /** Overrides how the worker is started (tests). */
  readonly spawn?: SpawnEnginePort
  /** Budget for downloading and preparing the engine (about 31 MB on first use). */
  readonly loadTimeoutMs?: number
  /** Budget for one compile; a runaway score costs the worker, not the page. */
  readonly compileTimeoutMs?: number
}

export interface EngineStats {
  /** Compiles that returned a PDF. */
  readonly compiles: number
  /** Compiles that failed for any reason. */
  readonly failures: number
  readonly workersStarted: number
  /** Successful engine loads (one per worker that compiled anything). */
  readonly loads: number
}

export interface LilyPondEngine {
  /** Start the worker and load the engine now, instead of on the first compile. */
  load(): Promise<EngineLoadInfo>
  compile(input: CompileInput): Promise<CompileOutput>
  dispose(): void
  stats(): EngineStats
}

const DEFAULT_LOAD_TIMEOUT_MS = 5 * 60_000
const DEFAULT_COMPILE_TIMEOUT_MS = 60_000

interface Pending {
  readonly id: number
  readonly resolve: (data: unknown) => void
  readonly reject: (error: LilyPondEngineError) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export function createLilyPondEngine(options: LilyPondEngineOptions = {}): LilyPondEngine {
  const spawn = options.spawn ?? browserSpawn(options.workerUrl ?? engineWorkerUrl(options.build ?? ENGINE_BUILD))
  const loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS
  const compileTimeoutMs = options.compileTimeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS

  let port: EnginePort | undefined
  let loaded: Promise<EngineLoadInfo> | undefined
  let pending: Pending | undefined
  let nextId = 1
  let disposed = false
  let queue: Promise<unknown> = Promise.resolve()
  const counts = { compiles: 0, failures: 0, workersStarted: 0, loads: 0 }

  function retire(error: LilyPondEngineError) {
    port?.terminate()
    port = undefined
    loaded = undefined
    const job = pending
    pending = undefined
    if (job) {
      clearTimeout(job.timer)
      job.reject(error)
    }
  }

  function ensurePort(): EnginePort {
    if (port) return port
    const started = spawn()
    port = started
    counts.workersStarted += 1
    started.listen(
      (data) => {
        if (port !== started || !pending || !isReplyTo(data, pending.id)) return
        const job = pending
        pending = undefined
        clearTimeout(job.timer)
        job.resolve(data)
      },
      (message) => {
        if (port === started) retire(new LilyPondEngineError(errorInfo('worker', message)))
      },
    )
    return started
  }

  function request(message: EngineRequest, timeoutMs: number): Promise<unknown> {
    const target = ensurePort()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        retire(new LilyPondEngineError(errorInfo('timeout', `the engine did not answer ${message.type} within ${timeoutMs} ms`)))
      }, timeoutMs)
      pending = { id: message.id, resolve, reject, timer }
      target.post(message)
    })
  }

  function ensureLoaded(): Promise<EngineLoadInfo> {
    loaded ??= request({ type: 'load', id: nextId++ }, loadTimeoutMs).then((data) => {
      const reply = interpretLoadReply(data)
      if (!reply.ok) throw new LilyPondEngineError(reply.error)
      counts.loads += 1
      return reply.value
    })
    const attempt = loaded
    attempt.catch(() => {
      if (loaded === attempt) loaded = undefined
    })
    return attempt
  }

  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const job = queue.then(() => {
      if (disposed) throw new LilyPondEngineError(errorInfo('disposed', 'the engine has been disposed'))
      return run()
    })
    queue = job.catch(() => undefined)
    return job
  }

  async function runCompile(input: CompileInput): Promise<CompileOutput> {
    try {
      await ensureLoaded()
      const reply = interpretCompileReply(await request(compileRequest(nextId++, input), compileTimeoutMs))
      if (!reply.ok) {
        if (recyclesWorker(reply.error.kind)) retire(new LilyPondEngineError(reply.error))
        throw new LilyPondEngineError(reply.error)
      }
      counts.compiles += 1
      return reply.value
    } catch (error) {
      counts.failures += 1
      throw error
    }
  }

  return {
    load: () => enqueue(ensureLoaded),
    compile(input) {
      const problems = inputProblems(input)
      if (problems.length) {
        counts.failures += 1
        return Promise.reject(new LilyPondEngineError(errorInfo('protocol', problems.join('; '))))
      }
      return enqueue(() => runCompile(input))
    },
    dispose() {
      disposed = true
      retire(new LilyPondEngineError(errorInfo('disposed', 'the engine has been disposed')))
    },
    stats: () => ({ ...counts }),
  }
}
