// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 MusicForge contributors
//
// The LilyPond engine worker. Served with the unmodified @sightread/lilypond-wasm runtime at
// /engine/lilypond/<build>/ and started by the app as a module worker. It is a separately
// fetched, separately licensed module (GPL-3.0-or-later, see COPYING), and the app talks to
// it only through the messages below: LilyPond source text in, PDF bytes out.
//
// Protocol (version PROTOCOL in worker-logic.mjs). Every request carries an `id`, and every
// reply is { type: 'result', id, ok, ms, ... } for that id.
//
//   { type: 'load', id }
//     -> ok: { engine: { build, protocol, lilypond }, timings, bytes }
//   { type: 'compile', id, source, files?, filename?, includePaths?, includeSettings? }
//     -> ok: { pdf: Uint8Array, files: { name: Uint8Array }, logs: string[] }
//   any failure
//     -> { ok: false, error: { kind, name, message, logs, exitCode?, stack? } }
//        kind is 'load' (engine files missing or corrupt), 'compile' (LilyPond exited
//        non-zero or wrote no PDF), 'crash' (the engine threw: a trap or a stack overflow),
//        or 'protocol' (a malformed request).
//
// The 15 MB WebAssembly module is compiled once per worker and every compile instantiates
// it afresh (each compile needs a fresh engine instance; LilyPond exits after one score).
// Recompiling the module per compile is what crashed iPad WebKit near compile 90 in the
// 2026-10-01 spike; upstream 0.2.0 takes the compiled module as `wasmModule`.
import { compile, loadRuntime } from './src/runtime.mjs'
import { DIST_FILES } from './src/dist-files.mjs'
import { PROTOCOL, compiledReply, crashReply, describeError, protocolReply, readCompileRequest, verifyPinned } from './worker-logic.mjs'

const BUILD = new URL('./', import.meta.url).pathname.split('/').filter(Boolean).pop() ?? 'unknown'
const now = () => performance.now()
const digest = (bytes) => crypto.subtle.digest('SHA-256', bytes)

let engine
let queue = Promise.resolve()

async function fetchPinned(name) {
  const response = await fetch(new URL(`./dist/${name}`, import.meta.url))
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  await verifyPinned(name, bytes, DIST_FILES[name], digest)
  return bytes
}

/** Fetch, verify, compile and unpack once per worker. A failure is retried by the next load. */
function loadEngine() {
  engine ??= (async () => {
    const started = now()
    const [wasmBytes, dataBytes] = await Promise.all([fetchPinned('lilypond.wasm'), fetchPinned('runtime.data.bin')])
    const fetched = now()
    const wasmModule = await WebAssembly.compile(wasmBytes)
    const compiled = now()
    const assets = await loadRuntime(dataBytes)
    const unpacked = now()
    return {
      assets,
      wasmModule,
      info: {
        engine: { build: BUILD, protocol: PROTOCOL, lilypond: '2.26.0' },
        timings: {
          fetchAndVerifyMs: Math.round(fetched - started),
          compileModuleMs: Math.round(compiled - fetched),
          unpackMs: Math.round(unpacked - compiled),
        },
        bytes: { wasm: wasmBytes.length, data: dataBytes.length },
      },
    }
  })()
  engine.catch(() => {
    engine = undefined
  })
  return engine
}

async function handle(data) {
  const id = data?.id
  if (data?.type === 'load') {
    const started = now()
    try {
      const { info } = await loadEngine()
      self.postMessage({ type: 'result', id, ok: true, ms: Math.round(now() - started), ...info })
    } catch (error) {
      self.postMessage({ type: 'result', id, ok: false, ms: Math.round(now() - started), error: { kind: 'load', ...describeError(error), logs: [] } })
    }
    return
  }
  if (data?.type !== 'compile') {
    self.postMessage(protocolReply(id, `unknown message type: ${JSON.stringify(data?.type)}`))
    return
  }
  const request = readCompileRequest(data)
  if (request.problems) {
    self.postMessage(protocolReply(id, request.problems.join('; ')))
    return
  }
  let loaded
  try {
    loaded = await loadEngine()
  } catch (error) {
    self.postMessage({ type: 'result', id, ok: false, ms: 0, error: { kind: 'load', ...describeError(error), logs: [] } })
    return
  }
  const logs = []
  const started = now()
  try {
    const result = await compile(data.source, {
      ...request.options,
      assets: loaded.assets,
      wasmModule: loaded.wasmModule,
      onLog: (text) => logs.push(text),
    })
    const { message, transfer } = compiledReply(id, result, Math.round(now() - started))
    self.postMessage(message, transfer)
  } catch (error) {
    self.postMessage(crashReply(id, error, logs, Math.round(now() - started)))
  }
}

// One message at a time, in order: a compile owns the engine until it returns.
self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((error) => self.postMessage(protocolReply(data?.id, describeError(error).message)))
}
