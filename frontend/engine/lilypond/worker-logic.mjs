// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 MusicForge contributors
//
// Pure helpers for worker.mjs: request validation, reply shaping, integrity checks.
// No I/O and no engine calls, so they run under any test runner.
//
// This file is part of the LilyPond engine module served at /engine/lilypond/<build>/ and is
// licensed with it under the GNU General Public License, version 3 or later (see COPYING).
// The app talks to the module only through the message protocol documented in worker.mjs.

/** The protocol version. The client checks it in the load reply. */
export const PROTOCOL = 1

const decoder = new TextDecoder()

/** Error name, message and stack kept apart: on WebKit `stack` does not contain the message. */
export function describeError(error) {
  if (error === null || typeof error !== 'object') return { name: 'Error', message: String(error), stack: '' }
  return {
    name: String(error.name ?? 'Error'),
    message: String(error.message ?? error),
    stack: String(error.stack ?? '').slice(0, 4000),
  }
}

/** Lowercase hex of a digest. */
export function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Throws unless `bytes` is the pinned file. `pin` is [sha256 hex, size]. The size is checked
 * first so a wrong file (an HTML fallback page, a truncated download) fails without hashing.
 */
export async function verifyPinned(name, bytes, pin, digest) {
  if (!pin) throw new Error(`${name}: no pinned checksum`)
  const [sha256, size] = pin
  if (bytes.length !== size) {
    const head = decoder.decode(bytes.subarray(0, 40)).replace(/\s+/g, ' ').trim()
    throw new Error(`${name}: expected ${size} bytes, got ${bytes.length} (starts "${head}")`)
  }
  const actual = toHex(await digest(bytes))
  if (actual !== sha256) throw new Error(`${name}: SHA-256 ${actual} does not match the pinned ${sha256}`)
}

// Mirrors inputPath() in the upstream runtime.mjs, so a bad name is a protocol error with a
// clear message instead of an exception from inside the engine.
export function isRelativeInputPath(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    !name.startsWith('/') &&
    !name.includes('\\') &&
    !name.includes('\0') &&
    name.split('/').every((part) => part && part !== '.' && part !== '..')
  )
}

/**
 * Validates a compile request and returns the options for the upstream compile(), or a list
 * of problems. Output is always PDF: the protocol is text in, PDF bytes out (plus whatever
 * files the score itself writes to its output directory, such as a page-start sidecar).
 */
export function readCompileRequest(data) {
  const problems = []
  if (typeof data.source !== 'string' || data.source.length === 0) problems.push('source must be a non-empty string')
  const files = data.files ?? {}
  if (files === null || typeof files !== 'object' || Array.isArray(files)) problems.push('files must be an object')
  else {
    for (const [name, value] of Object.entries(files)) {
      if (!isRelativeInputPath(name)) problems.push(`invalid file name: ${JSON.stringify(name)}`)
      if (typeof value !== 'string' && !(value instanceof Uint8Array)) problems.push(`file ${name} must be a string or Uint8Array`)
    }
  }
  const filename = data.filename ?? 'score.ly'
  if (!isRelativeInputPath(filename)) problems.push(`invalid filename: ${JSON.stringify(filename)}`)
  const includePaths = data.includePaths ?? []
  if (!Array.isArray(includePaths) || !includePaths.every(isRelativeInputPath)) problems.push('includePaths must be relative paths')
  if (data.includeSettings !== undefined && !isRelativeInputPath(data.includeSettings))
    problems.push(`invalid includeSettings: ${JSON.stringify(data.includeSettings)}`)
  if (problems.length) return { problems }
  return {
    options: {
      files,
      filename,
      includePaths,
      format: 'pdf',
      ...(data.includeSettings === undefined ? {} : { includeSettings: data.includeSettings }),
    },
  }
}

/**
 * Shapes the reply to one compile from the upstream result. Returns { message, transfer }:
 * the PDF and other output buffers are transferred, not copied.
 */
export function compiledReply(id, result, ms) {
  const { exitCode, logs, files } = result
  if (exitCode !== 0) {
    return {
      message: {
        type: 'result', id, ok: false, ms,
        error: { kind: 'compile', name: 'LilyPondCompileError', message: `LilyPond exited with code ${exitCode}`, exitCode, logs: [...logs] },
      },
      transfer: [],
    }
  }
  const { 'score.pdf': pdf, ...others } = files
  if (!pdf || pdf.length === 0) {
    return {
      message: {
        type: 'result', id, ok: false, ms,
        error: { kind: 'compile', name: 'LilyPondCompileError', message: 'LilyPond exited 0 but wrote no PDF', exitCode, logs: [...logs] },
      },
      transfer: [],
    }
  }
  return {
    message: { type: 'result', id, ok: true, ms, pdf, files: others, logs: [...logs] },
    transfer: [pdf.buffer, ...Object.values(others).map((bytes) => bytes.buffer)],
  }
}

/** The reply to a compile that threw: the engine crashed (a trap or a stack overflow). */
export function crashReply(id, error, logs, ms) {
  return { type: 'result', id, ok: false, ms, error: { kind: 'crash', ...describeError(error), logs: [...logs] } }
}

/** The reply to a message the worker cannot act on. */
export function protocolReply(id, message) {
  return { type: 'result', id: id ?? null, ok: false, ms: 0, error: { kind: 'protocol', name: 'ProtocolError', message, logs: [] } }
}
