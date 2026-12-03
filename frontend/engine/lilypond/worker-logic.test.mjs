// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import {
  compiledReply, crashReply, describeError, isRelativeInputPath, protocolReply, readCompileRequest, toHex, verifyPinned,
} from './worker-logic.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest()
const digest = async (bytes) => sha256(bytes)

describe('verifyPinned', () => {
  const bytes = new TextEncoder().encode('engine bytes')
  const pin = [createHash('sha256').update(bytes).digest('hex'), bytes.length]

  it('accepts the pinned file', async () => {
    await expect(verifyPinned('lilypond.wasm', bytes, pin, digest)).resolves.toBeUndefined()
  })

  it('names a size mismatch and shows how the wrong file starts (an HTML fallback page)', async () => {
    const html = new TextEncoder().encode('<!doctype html>\n<html><head>')
    await expect(verifyPinned('lilypond.wasm', html, pin, digest)).rejects.toThrow(
      /lilypond\.wasm: expected 12 bytes, got 28 \(starts "<!doctype html> <html><head>"\)/,
    )
  })

  it('names a checksum mismatch at the right size', async () => {
    const other = new TextEncoder().encode('engine bytez')
    await expect(verifyPinned('lilypond.wasm', other, pin, digest)).rejects.toThrow(/does not match the pinned/)
  })

  it('refuses a file with no pin', async () => {
    await expect(verifyPinned('extra.bin', bytes, undefined, digest)).rejects.toThrow(/no pinned checksum/)
  })
})

describe('toHex', () => {
  it('pads each byte to two digits', () => {
    expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe('000fff')
  })
})

describe('describeError', () => {
  it('keeps name, message and stack apart', () => {
    const error = new RangeError('Maximum call stack size exceeded.')
    error.stack = 'convert_assignment@wasm-function[5470]'
    expect(describeError(error)).toEqual({
      name: 'RangeError', message: 'Maximum call stack size exceeded.', stack: 'convert_assignment@wasm-function[5470]',
    })
  })

  it('copes with a thrown non-error', () => {
    expect(describeError('boom')).toEqual({ name: 'Error', message: 'boom', stack: '' })
    expect(describeError(undefined)).toEqual({ name: 'Error', message: 'undefined', stack: '' })
  })
})

describe('isRelativeInputPath', () => {
  it.each(['score.ly', 'Include/a.ily', 'Generated/pagestart-settings.ly'])('accepts %s', (name) => {
    expect(isRelativeInputPath(name)).toBe(true)
  })
  it.each(['', '/etc/passwd', '../Core/x.ly', 'a//b', 'a/./b', 'a\\b', 'a\0b', 7])('refuses %s', (name) => {
    expect(isRelativeInputPath(name)).toBe(false)
  })
})

describe('readCompileRequest', () => {
  it('defaults to score.ly, no include paths, PDF out', () => {
    expect(readCompileRequest({ source: '{ c4 }' })).toEqual({
      options: { files: {}, filename: 'score.ly', includePaths: [], format: 'pdf' },
    })
  })

  it('passes include files, filename and includeSettings through', () => {
    const files = { 'Include/a.ily': 'x', 'Core/b.ly': new Uint8Array([1]) }
    expect(readCompileRequest({ source: 's', files, filename: 'Generated/score.ly', includeSettings: 'Generated/s.ly' })).toEqual({
      options: { files, filename: 'Generated/score.ly', includePaths: [], format: 'pdf', includeSettings: 'Generated/s.ly' },
    })
  })

  it('ignores a requested format: the protocol only returns PDF', () => {
    expect(readCompileRequest({ source: 's', format: 'svg' }).options.format).toBe('pdf')
  })

  it('lists every problem at once', () => {
    expect(readCompileRequest({ source: '', files: { '../x': 3 }, filename: '/abs', includePaths: ['ok', '..'] }).problems).toEqual([
      'source must be a non-empty string',
      'invalid file name: "../x"',
      'file ../x must be a string or Uint8Array',
      'invalid filename: "/abs"',
      'includePaths must be relative paths',
    ])
  })
})

describe('compiledReply', () => {
  const pdf = new Uint8Array([37, 80, 68, 70])
  const sidecar = new Uint8Array([112])

  it('returns the PDF and the other outputs, and transfers their buffers', () => {
    const { message, transfer } = compiledReply(4, { exitCode: 0, logs: ['ok'], files: { 'score.pdf': pdf, 'score.pagestarts': sidecar } }, 12)
    expect(message).toEqual({ type: 'result', id: 4, ok: true, ms: 12, pdf, files: { 'score.pagestarts': sidecar }, logs: ['ok'] })
    expect(transfer).toEqual([pdf.buffer, sidecar.buffer])
  })

  it('reports a non-zero exit as a compile error with the log', () => {
    const { message, transfer } = compiledReply(5, { exitCode: 1, logs: ['error: syntax'], files: {} }, 3)
    expect(message).toEqual({
      type: 'result', id: 5, ok: false, ms: 3,
      error: { kind: 'compile', name: 'LilyPondCompileError', message: 'LilyPond exited with code 1', exitCode: 1, logs: ['error: syntax'] },
    })
    expect(transfer).toEqual([])
  })

  it('reports exit 0 with no PDF as a compile error', () => {
    expect(compiledReply(6, { exitCode: 0, logs: [], files: { 'score.midi': sidecar } }, 1).message.error.message).toBe(
      'LilyPond exited 0 but wrote no PDF',
    )
  })
})

describe('crashReply and protocolReply', () => {
  it('a crash carries the error and the log so far', () => {
    expect(crashReply(7, new RangeError('too deep'), ['GNU LilyPond 2.26.0'], 40).error).toMatchObject({
      kind: 'crash', name: 'RangeError', message: 'too deep', logs: ['GNU LilyPond 2.26.0'],
    })
  })

  it('a protocol error keeps the id when there is one', () => {
    expect(protocolReply(undefined, 'bad')).toEqual({
      type: 'result', id: null, ok: false, ms: 0, error: { kind: 'protocol', name: 'ProtocolError', message: 'bad', logs: [] },
    })
  })
})
