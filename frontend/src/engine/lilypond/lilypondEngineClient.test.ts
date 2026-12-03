import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLilyPondEngine, type EnginePort } from './lilypondEngineClient'
import { LilyPondEngineError, type EngineRequest } from './lilypondEngineLogic'

type Reply = Record<string, unknown> | 'silent' | 'die'

const loadOk = (id: number) => ({
  type: 'result', id, ok: true, ms: 5,
  engine: { build: '0.2.0-mf2', protocol: 1, lilypond: '2.26.0' },
  timings: { fetchAndVerifyMs: 1, compileModuleMs: 1, unpackMs: 1 },
  bytes: { wasm: 1, data: 1 },
})
const compileOk = (id: number) => ({ type: 'result', id, ok: true, ms: 7, pdf: new Uint8Array([37, 80, 68, 70]), files: {}, logs: [] })

/** A fake worker. `script` answers each request; by default every load and compile succeeds. */
function fakeWorkers(script: (request: EngineRequest, worker: number) => Reply = () => ({})) {
  const workers: { requests: EngineRequest[]; terminated: boolean }[] = []
  const spawn = () => {
    const record = { requests: [] as EngineRequest[], terminated: false }
    workers.push(record)
    const index = workers.length
    let onMessage: (data: unknown) => void = () => {}
    let onFailure: (message: string) => void = () => {}
    const port: EnginePort = {
      post(request) {
        record.requests.push(request)
        const reply = script(request, index)
        if (reply === 'silent') return
        if (reply === 'die') {
          queueMicrotask(() => onFailure('worker died'))
          return
        }
        const base = request.type === 'load' ? loadOk(request.id) : compileOk(request.id)
        queueMicrotask(() => onMessage({ ...base, ...reply }))
      },
      listen(message, failure) {
        onMessage = message
        onFailure = failure
      },
      terminate() {
        record.terminated = true
      },
    }
    return port
  }
  return { spawn, workers }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createLilyPondEngine', () => {
  it('loads the engine once and serves many compiles from one worker', async () => {
    const { spawn, workers } = fakeWorkers()
    const engine = createLilyPondEngine({ spawn })
    for (let i = 0; i < 320; i += 1) {
      const out = await engine.compile({ source: `{ c${i} }` })
      expect(out.pdf).toEqual(new Uint8Array([37, 80, 68, 70]))
    }
    expect(workers).toHaveLength(1)
    expect(workers[0].requests.filter((r) => r.type === 'load')).toHaveLength(1)
    expect(workers[0].requests.filter((r) => r.type === 'compile')).toHaveLength(320)
    expect(engine.stats()).toEqual({ compiles: 320, failures: 0, workersStarted: 1, loads: 1 })
  })

  it('does not start a worker until asked, and load() then compile() loads once', async () => {
    const { spawn, workers } = fakeWorkers()
    const engine = createLilyPondEngine({ spawn })
    expect(workers).toHaveLength(0)
    const info = await engine.load()
    expect(info.engine.build).toBe('0.2.0-mf2')
    await engine.compile({ source: 's' })
    expect(workers[0].requests.map((r) => r.type)).toEqual(['load', 'compile'])
  })

  it('runs compiles one at a time, in order, with distinct ids', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const { spawn, workers } = fakeWorkers(() => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      queueMicrotask(() => (inFlight -= 1))
      return {}
    })
    const engine = createLilyPondEngine({ spawn })
    await Promise.all(['a', 'b', 'c'].map((source) => engine.compile({ source })))
    const compiles = workers[0].requests.filter((r) => r.type === 'compile')
    expect(compiles.map((r) => (r.type === 'compile' ? r.source : ''))).toEqual(['a', 'b', 'c'])
    expect(new Set(workers[0].requests.map((r) => r.id)).size).toBe(4)
    expect(maxInFlight).toBe(1)
  })

  it('a compile error rejects with the log and keeps the worker', async () => {
    const { spawn, workers } = fakeWorkers((request) =>
      request.type === 'compile' && request.source === 'bad'
        ? { ok: false, error: { kind: 'compile', name: 'LilyPondCompileError', message: 'LilyPond exited with code 1', exitCode: 1, logs: ['error: syntax'] } }
        : {},
    )
    const engine = createLilyPondEngine({ spawn })
    const error = await engine.compile({ source: 'bad' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LilyPondEngineError)
    expect(error).toMatchObject({ kind: 'compile', exitCode: 1, logs: ['error: syntax'] })
    await engine.compile({ source: 'good' })
    expect(workers).toHaveLength(1)
    expect(engine.stats()).toEqual({ compiles: 1, failures: 1, workersStarted: 1, loads: 1 })
  })

  it('a crash costs the worker; the next compile starts and loads a fresh one', async () => {
    const { spawn, workers } = fakeWorkers((request, worker) =>
      request.type === 'compile' && worker === 1
        ? { ok: false, error: { kind: 'crash', name: 'RangeError', message: 'Maximum call stack size exceeded.', logs: [] } }
        : {},
    )
    const engine = createLilyPondEngine({ spawn })
    await expect(engine.compile({ source: 's' })).rejects.toMatchObject({ kind: 'crash', name: 'RangeError' })
    expect(workers[0].terminated).toBe(true)
    await engine.compile({ source: 's' })
    expect(workers).toHaveLength(2)
    expect(workers[1].requests.map((r) => r.type)).toEqual(['load', 'compile'])
    expect(engine.stats()).toEqual({ compiles: 1, failures: 1, workersStarted: 2, loads: 2 })
  })

  it('a worker that dies rejects the pending compile and is replaced', async () => {
    const { spawn, workers } = fakeWorkers((request, worker) => (request.type === 'compile' && worker === 1 ? 'die' : {}))
    const engine = createLilyPondEngine({ spawn })
    await expect(engine.compile({ source: 's' })).rejects.toMatchObject({ kind: 'worker', message: 'worker died' })
    await engine.compile({ source: 's' })
    expect(workers.map((w) => w.terminated)).toEqual([true, false])
  })

  it('a compile that never answers times out and costs the worker', async () => {
    vi.useFakeTimers()
    const { spawn, workers } = fakeWorkers((request, worker) => (request.type === 'compile' && worker === 1 ? 'silent' : {}))
    const engine = createLilyPondEngine({ spawn, compileTimeoutMs: 1000 })
    const first = engine.compile({ source: 's' }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toMatchObject({ kind: 'timeout', message: 'the engine did not answer compile within 1000 ms' })
    expect(workers[0].terminated).toBe(true)
    const second = engine.compile({ source: 's' })
    await vi.advanceTimersByTimeAsync(0)
    await expect(second).resolves.toMatchObject({ ms: 7 })
  })

  it('a failed load is retried by the next request', async () => {
    let loads = 0
    const { spawn, workers } = fakeWorkers((request) => {
      if (request.type !== 'load') return {}
      loads += 1
      return loads === 1 ? { ok: false, error: { kind: 'load', name: 'Error', message: 'lilypond.wasm: HTTP 404', logs: [] } } : {}
    })
    const engine = createLilyPondEngine({ spawn })
    await expect(engine.compile({ source: 's' })).rejects.toMatchObject({ kind: 'load', message: 'lilypond.wasm: HTTP 404' })
    await engine.compile({ source: 's' })
    expect(workers).toHaveLength(1)
    expect(workers[0].requests.map((r) => r.type)).toEqual(['load', 'load', 'compile'])
  })

  it('refuses a bad input before posting it', async () => {
    const { spawn, workers } = fakeWorkers()
    const engine = createLilyPondEngine({ spawn })
    await expect(engine.compile({ source: 's', files: { '../x': 'y' } })).rejects.toMatchObject({
      kind: 'protocol', message: 'invalid file name: "../x"',
    })
    expect(workers).toHaveLength(0)
  })

  it('dispose terminates the worker and refuses later work', async () => {
    const { spawn, workers } = fakeWorkers()
    const engine = createLilyPondEngine({ spawn })
    await engine.compile({ source: 's' })
    engine.dispose()
    expect(workers[0].terminated).toBe(true)
    await expect(engine.compile({ source: 's' })).rejects.toMatchObject({ kind: 'disposed' })
  })
})
