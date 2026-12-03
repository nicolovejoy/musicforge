import { describe, expect, it } from 'vitest'
import pin from '../../../engine/lilypond/engine-pin.json'
import {
  ENGINE_BUILD,
  LilyPondEngineError,
  compileRequest,
  engineWorkerUrl,
  pageStartIncludeUrl,
  inputProblems,
  interpretCompileReply,
  interpretLoadReply,
  isRelativeInputPath,
  isReplyTo,
  recyclesWorker,
} from './lilypondEngineLogic'

const loadOk = {
  type: 'result', id: 1, ok: true, ms: 900,
  engine: { build: '0.2.0-mf2', protocol: 1, lilypond: '2.26.0' },
  timings: { fetchAndVerifyMs: 500, compileModuleMs: 70, unpackMs: 300 },
  bytes: { wasm: 15266329, data: 15914502 },
}

describe('engine build and URL', () => {
  it('the client asks for the build the fetch script assembles', () => {
    expect(ENGINE_BUILD).toBe(pin.build)
  })

  it('derives the worker URL under /engine/lilypond/', () => {
    expect(engineWorkerUrl()).toBe(`/engine/lilypond/${pin.build}/worker.mjs`)
    expect(engineWorkerUrl('x y', 'https://cdn.example/e')).toBe('https://cdn.example/e/x%20y/worker.mjs')
  })

  it('derives the page-start include URL next to the worker', () => {
    expect(pageStartIncludeUrl()).toBe(`/engine/lilypond/${pin.build}/page-start-clef-key.ily`)
    expect(pageStartIncludeUrl('x y', 'https://cdn.example/e')).toBe('https://cdn.example/e/x%20y/page-start-clef-key.ily')
  })

  it('the pin copies the page-start include from the repo', () => {
    expect(pin.fromRepo).toEqual([{ path: 'lilypond/page-start-clef-key.ily', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }])
  })
})

describe('inputProblems', () => {
  it('accepts a wrapper with include files and a settings file', () => {
    expect(
      inputProblems({
        source: '\\include "../Core/x.ly"',
        files: { 'Include/a.ily': 'a', 'Core/x.ly': 'x', 'Generated/s.ly': 's' },
        filename: 'Generated/score.ly',
        includeSettings: 'Generated/s.ly',
      }),
    ).toEqual([])
  })

  it('lists every problem', () => {
    expect(inputProblems({ source: '', files: { '/abs': 'x' }, filename: '../up.ly', includePaths: ['a/../b'], includeSettings: '' })).toEqual([
      'source must be a non-empty string',
      'invalid file name: "/abs"',
      'invalid filename: "../up.ly"',
      'includePaths must be relative paths',
      'invalid includeSettings: ""',
    ])
  })

  it('uses the same path rule as the worker', () => {
    for (const name of ['a', 'a/b.ly']) expect(isRelativeInputPath(name)).toBe(true)
    for (const name of ['', '/a', 'a/', 'a//b', './a', 'a\\b', 'a\0']) expect(isRelativeInputPath(name)).toBe(false)
  })
})

describe('compileRequest', () => {
  it('posts only the fields that were given', () => {
    expect(compileRequest(3, { source: '{ c4 }' })).toEqual({ type: 'compile', id: 3, source: '{ c4 }' })
    expect(compileRequest(4, { source: 's', files: { 'a.ily': 'a' }, includeSettings: 'a.ily' })).toEqual({
      type: 'compile', id: 4, source: 's', files: { 'a.ily': 'a' }, includeSettings: 'a.ily',
    })
  })
})

describe('isReplyTo', () => {
  it('matches only a result for the same id', () => {
    expect(isReplyTo({ type: 'result', id: 2 }, 2)).toBe(true)
    expect(isReplyTo({ type: 'result', id: 1 }, 2)).toBe(false)
    expect(isReplyTo({ type: 'progress', id: 2 }, 2)).toBe(false)
    expect(isReplyTo(null, 2)).toBe(false)
  })
})

describe('interpretLoadReply', () => {
  it('returns the load info', () => {
    const reply = interpretLoadReply(loadOk)
    expect(reply.ok && reply.value.engine.build).toBe('0.2.0-mf2')
    expect(reply.ok && reply.value.ms).toBe(900)
  })

  it('refuses a worker that speaks another protocol version', () => {
    const reply = interpretLoadReply({ ...loadOk, engine: { ...loadOk.engine, protocol: 2 } })
    expect(reply.ok).toBe(false)
    expect(!reply.ok && reply.error).toMatchObject({ kind: 'protocol', message: "engine protocol 2 does not match the client's 1" })
  })

  it('passes a load failure through', () => {
    const reply = interpretLoadReply({
      type: 'result', id: 1, ok: false, ms: 4,
      error: { kind: 'load', name: 'Error', message: 'lilypond.wasm: expected 15266329 bytes, got 512', logs: [] },
    })
    expect(!reply.ok && reply.error).toEqual({ kind: 'load', name: 'Error', message: 'lilypond.wasm: expected 15266329 bytes, got 512', logs: [] })
  })
})

describe('interpretCompileReply', () => {
  const pdf = new Uint8Array([37, 80, 68, 70, 45])

  it('returns the PDF, the other files and the log', () => {
    const sidecar = new Uint8Array([1])
    expect(interpretCompileReply({ type: 'result', id: 2, ok: true, ms: 610, pdf, files: { 'score.pagestarts': sidecar }, logs: ['ok'] })).toEqual({
      ok: true,
      value: { pdf, files: { 'score.pagestarts': sidecar }, logs: ['ok'], ms: 610 },
    })
  })

  it('treats success without PDF bytes as a protocol error', () => {
    const reply = interpretCompileReply({ type: 'result', id: 2, ok: true, ms: 1, pdf: new Uint8Array(), files: {}, logs: [] })
    expect(!reply.ok && reply.error.kind).toBe('protocol')
  })

  it('keeps the exit code, the log and the stack of a failure', () => {
    const reply = interpretCompileReply({
      type: 'result', id: 2, ok: false, ms: 300,
      error: { kind: 'crash', name: 'RangeError', message: 'Maximum call stack size exceeded.', stack: 'wasm-function[5470]', logs: ['Processing'] },
    })
    expect(!reply.ok && reply.error).toEqual({
      kind: 'crash', name: 'RangeError', message: 'Maximum call stack size exceeded.', stack: 'wasm-function[5470]', logs: ['Processing'],
    })
  })

  it('maps an unknown error kind to protocol', () => {
    const reply = interpretCompileReply({ type: 'result', id: 2, ok: false, error: { kind: 'weird' } })
    expect(!reply.ok && reply.error).toMatchObject({ kind: 'protocol', message: 'the engine reported an error with no message' })
  })
})

describe('recyclesWorker and LilyPondEngineError', () => {
  it('only crashes, timeouts and worker failures cost the worker', () => {
    expect(['load', 'compile', 'crash', 'protocol', 'timeout', 'worker', 'disposed'].filter((kind) => recyclesWorker(kind as never))).toEqual([
      'crash', 'timeout', 'worker',
    ])
  })

  it('the error carries kind, log and exit code', () => {
    const error = new LilyPondEngineError({ kind: 'compile', name: 'LilyPondCompileError', message: 'exit 1', logs: ['x'], exitCode: 1 })
    expect(error).toBeInstanceOf(Error)
    expect([error.name, error.kind, error.logs, error.exitCode]).toEqual(['LilyPondCompileError', 'compile', ['x'], 1])
  })
})
