// Pure logic for the LilyPond engine client (render on device, #834).
//
// The engine itself is a separately fetched, separately licensed (GPL-3.0-or-later) module
// worker served at /engine/lilypond/<build>/worker.mjs; its source is frontend/engine/lilypond/.
// The app never imports it. It only starts the worker and exchanges the messages typed here:
// LilyPond source text in, PDF bytes out. Plan: docs/superpowers/specs/2026-10-31-lilypond-engine-hosting.md.

/** The engine build the client asks for; must match frontend/engine/lilypond/engine-pin.json. */
export const ENGINE_BUILD = '0.2.0-mf2'
/** The protocol version the worker reports in its load reply (PROTOCOL in worker-logic.mjs). */
export const ENGINE_PROTOCOL = 1
export const ENGINE_BASE_PATH = '/engine/lilypond/'

export function engineWorkerUrl(build: string = ENGINE_BUILD, basePath: string = ENGINE_BASE_PATH): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`
  return `${base}${encodeURIComponent(build)}/worker.mjs`
}

/**
 * The page-start include (lilypond/page-start-clef-key.ily at the repo root), served next to
 * the worker by fetch-engine.mjs. The engraver's caller fetches it once per session.
 */
export function pageStartIncludeUrl(build: string = ENGINE_BUILD, basePath: string = ENGINE_BASE_PATH): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`
  return `${base}${encodeURIComponent(build)}/page-start-clef-key.ily`
}

export interface CompileInput {
  /** The main LilyPond source (the wrapper). */
  readonly source: string
  /** Files visible to \include, keyed by relative path (e.g. "Include/x.ily", "Core/y.ly"). */
  readonly files?: Readonly<Record<string, string | Uint8Array>>
  /** The name the source is compiled under; relative includes resolve from it. Default score.ly. */
  readonly filename?: string
  readonly includePaths?: readonly string[]
  /** A file from `files` passed as -dinclude-settings. */
  readonly includeSettings?: string
}

export interface CompileOutput {
  readonly pdf: Uint8Array
  /** Other files the score wrote to its output directory, e.g. score.pagestarts. */
  readonly files: Readonly<Record<string, Uint8Array>>
  readonly logs: readonly string[]
  /** Time inside the worker for this compile. */
  readonly ms: number
}

export interface EngineLoadInfo {
  readonly engine: { readonly build: string; readonly protocol: number; readonly lilypond: string }
  readonly timings: { readonly fetchAndVerifyMs: number; readonly compileModuleMs: number; readonly unpackMs: number }
  readonly bytes: { readonly wasm: number; readonly data: number }
  readonly ms: number
}

/**
 * load, compile, crash and protocol come from the worker; timeout, worker (the worker itself
 * failed or died) and disposed are raised by the client.
 */
export type EngineErrorKind = 'load' | 'compile' | 'crash' | 'protocol' | 'timeout' | 'worker' | 'disposed'

export interface EngineErrorInfo {
  readonly kind: EngineErrorKind
  readonly name: string
  readonly message: string
  readonly logs: readonly string[]
  readonly exitCode?: number
  readonly stack?: string
}

export class LilyPondEngineError extends Error {
  readonly kind: EngineErrorKind
  readonly logs: readonly string[]
  readonly exitCode?: number
  readonly engineStack?: string

  constructor(info: EngineErrorInfo) {
    super(info.message)
    this.name = info.name || 'LilyPondEngineError'
    this.kind = info.kind
    this.logs = info.logs
    this.exitCode = info.exitCode
    this.engineStack = info.stack
  }
}

export type EngineRequest =
  | { readonly type: 'load'; readonly id: number }
  | ({ readonly type: 'compile'; readonly id: number } & CompileInput)

export function errorInfo(kind: EngineErrorKind, message: string, logs: readonly string[] = []): EngineErrorInfo {
  return { kind, name: 'LilyPondEngineError', message, logs }
}

// Same rule as isRelativeInputPath in worker-logic.mjs (and inputPath in the upstream runtime).
export function isRelativeInputPath(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    !name.startsWith('/') &&
    !name.includes('\\') &&
    !name.includes('\0') &&
    name.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  )
}

/** What is wrong with a compile input, checked before it is posted; empty when it is fine. */
export function inputProblems(input: CompileInput): string[] {
  const problems: string[] = []
  if (typeof input.source !== 'string' || input.source.length === 0) problems.push('source must be a non-empty string')
  for (const name of Object.keys(input.files ?? {})) {
    if (!isRelativeInputPath(name)) problems.push(`invalid file name: ${JSON.stringify(name)}`)
  }
  if (input.filename !== undefined && !isRelativeInputPath(input.filename)) problems.push(`invalid filename: ${JSON.stringify(input.filename)}`)
  if (input.includePaths && !input.includePaths.every(isRelativeInputPath)) problems.push('includePaths must be relative paths')
  if (input.includeSettings !== undefined && !isRelativeInputPath(input.includeSettings))
    problems.push(`invalid includeSettings: ${JSON.stringify(input.includeSettings)}`)
  return problems
}

export function compileRequest(id: number, input: CompileInput): EngineRequest {
  const { source, files, filename, includePaths, includeSettings } = input
  return {
    type: 'compile',
    id,
    source,
    ...(files === undefined ? {} : { files }),
    ...(filename === undefined ? {} : { filename }),
    ...(includePaths === undefined ? {} : { includePaths }),
    ...(includeSettings === undefined ? {} : { includeSettings }),
  }
}

type Interpreted<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: EngineErrorInfo }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** True when `data` is the worker's reply to request `id`. */
export function isReplyTo(data: unknown, id: number): boolean {
  return isRecord(data) && data.type === 'result' && data.id === id
}

function replyError(data: Record<string, unknown>): EngineErrorInfo {
  const error = isRecord(data.error) ? data.error : {}
  const kinds: readonly EngineErrorKind[] = ['load', 'compile', 'crash', 'protocol']
  const kind = kinds.includes(error.kind as EngineErrorKind) ? (error.kind as EngineErrorKind) : 'protocol'
  return {
    kind,
    name: typeof error.name === 'string' ? error.name : 'LilyPondEngineError',
    message: typeof error.message === 'string' ? error.message : 'the engine reported an error with no message',
    logs: Array.isArray(error.logs) ? error.logs.map(String) : [],
    ...(typeof error.exitCode === 'number' ? { exitCode: error.exitCode } : {}),
    ...(typeof error.stack === 'string' && error.stack ? { stack: error.stack } : {}),
  }
}

export function interpretLoadReply(data: unknown, expectedProtocol: number = ENGINE_PROTOCOL): Interpreted<EngineLoadInfo> {
  if (!isRecord(data)) return { ok: false, error: errorInfo('protocol', 'the engine sent a reply that is not an object') }
  if (data.ok !== true) return { ok: false, error: replyError(data) }
  const engine = isRecord(data.engine) ? data.engine : {}
  if (engine.protocol !== expectedProtocol)
    return {
      ok: false,
      error: errorInfo('protocol', `engine protocol ${String(engine.protocol)} does not match the client's ${expectedProtocol}`),
    }
  return {
    ok: true,
    value: {
      engine: engine as unknown as EngineLoadInfo['engine'],
      timings: data.timings as EngineLoadInfo['timings'],
      bytes: data.bytes as EngineLoadInfo['bytes'],
      ms: typeof data.ms === 'number' ? data.ms : 0,
    },
  }
}

export function interpretCompileReply(data: unknown): Interpreted<CompileOutput> {
  if (!isRecord(data)) return { ok: false, error: errorInfo('protocol', 'the engine sent a reply that is not an object') }
  if (data.ok !== true) return { ok: false, error: replyError(data) }
  if (!(data.pdf instanceof Uint8Array) || data.pdf.length === 0)
    return { ok: false, error: errorInfo('protocol', 'the engine reported success without PDF bytes') }
  return {
    ok: true,
    value: {
      pdf: data.pdf,
      files: isRecord(data.files) ? (data.files as Record<string, Uint8Array>) : {},
      logs: Array.isArray(data.logs) ? data.logs.map(String) : [],
      ms: typeof data.ms === 'number' ? data.ms : 0,
    },
  }
}

/**
 * Whether a failure of this kind should cost the worker. A compile error is the score's
 * fault and leaves the engine fine. A crash, a timeout or a dead worker may leave it in an
 * unknown state, so the next request starts a fresh worker (which reloads the engine files,
 * from cache once a runtime cache serves them).
 */
export function recyclesWorker(kind: EngineErrorKind): boolean {
  return kind === 'crash' || kind === 'timeout' || kind === 'worker'
}
