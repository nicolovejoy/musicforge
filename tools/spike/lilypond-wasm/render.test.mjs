import test from 'node:test'
import assert from 'node:assert/strict'
import { renderChart, filesFor } from './render.mjs'

const chart = { id: 't', core: 'X - Ly Core - C.ly', key: 'c', clef: 'treble', params: {} }
const sources = {
  'Core/X - Ly Core - C.ly': 'core',
  'Core/Other - Ly Core - C.ly': 'other',
  'Include/lead-sheets.ily': 'inc',
  'lilypond/page-start-clef-key.ily': 'ps',
}
const enc = (text) => new TextEncoder().encode(text)
const tick = (() => { let t = 0; return () => (t += 10) })

function fakeCompiler(replies) {
  const calls = []
  return {
    calls,
    compile: async (source, options) => {
      calls.push({ source, options })
      const reply = replies[calls.length - 1]
      if (reply instanceof Error) throw reply
      return { logs: [], files: reply }
    },
  }
}

test('filesFor sends the Include tree, the page-start include and only this chart\'s Core', () => {
  assert.deepEqual(Object.keys(filesFor(chart, sources)).sort(), [
    'Core/X - Ly Core - C.ly', 'Include/lead-sheets.ily', 'lilypond/page-start-clef-key.ily',
  ])
})

test('a one-page chart is DONE after one pass and ships it', async () => {
  const compiler = fakeCompiler([{ 'score.pdf': enc('PDF1'), 'score.pagestarts': enc('pages 1\nend\n') }])
  const result = await renderChart(compiler, chart, sources, tick())
  assert.equal(result.finalAction, 'done')
  assert.equal(result.shippedPass, 1)
  assert.deepEqual([...result.pdf], [...enc('PDF1')])
  assert.equal(result.passes.length, 1)
  assert.equal(result.passes[0].ms, 10)
  const { options } = compiler.calls[0]
  assert.equal(options.format, 'pdf')
  assert.equal(options.filename, 'Generated/score.ly')
  assert.equal(options.includeSettings, 'Generated/pagestart-settings.ly')
  assert.match(options.files['Generated/pagestart-settings.ly'], /page-start-report-file "\/output\/score\.pagestarts"/)
  assert.match(options.files['Generated/pagestart-settings.ly'], /\\include "\/input\/lilypond\/page-start-clef-key\.ily"/)
})

test('a two-page chart recompiles with the reported start and ships pass two', async () => {
  const compiler = fakeCompiler([
    { 'score.pdf': enc('PDF1'), 'score.pagestarts': enc('pages 2\n14 0 1\nend\n') },
    { 'score.pdf': enc('PDF2'), 'score.pagestarts': enc('pages 2\n14 0 1\nend\n') },
  ])
  const result = await renderChart(compiler, chart, sources, tick())
  assert.equal(result.finalAction, 'done')
  assert.equal(result.shippedPass, 2)
  assert.deepEqual([...result.pdf], [...enc('PDF2')])
  assert.deepEqual(result.passes[1].locationsIn, [[14, 0, 1]])
  assert.match(compiler.calls[1].options.files['Generated/pagestart-settings.ly'], /'\(\(14 0 \. 1\)\)/)
})

test('revert ships the pass before the prune pass', async () => {
  const compiler = fakeCompiler([
    { 'score.pdf': enc('PDF1'), 'score.pagestarts': enc('pages 3\n12 0 1\n14 0 1\nend\n') },
    { 'score.pdf': enc('PDF2'), 'score.pagestarts': enc('pages 2\n12 0 1\nend\n') },
    { 'score.pdf': enc('PDF3'), 'score.pagestarts': enc('pages 2\n13 0 1\nend\n') },
  ])
  const result = await renderChart(compiler, chart, sources, tick())
  assert.equal(result.finalAction, 'revert')
  assert.equal(result.shippedPass, 2)
  assert.deepEqual([...result.pdf], [...enc('PDF2')])
})

test('a missing sidecar falls back to the pass-one PDF without throwing', async () => {
  const compiler = fakeCompiler([{ 'score.pdf': enc('PDF1') }])
  const result = await renderChart(compiler, chart, sources, tick())
  assert.equal(result.finalAction, 'fell-back')
  assert.equal(result.shippedPass, 1)
  assert.equal(result.passes[0].sidecarProblem, 'missing')
  assert.deepEqual([...result.pdf], [...enc('PDF1')])
})

test('a truncated sidecar falls back and records why', async () => {
  const compiler = fakeCompiler([{ 'score.pdf': enc('PDF1'), 'score.pagestarts': enc('pages 2\n14 0 1\n') }])
  const result = await renderChart(compiler, chart, sources, tick())
  assert.equal(result.finalAction, 'fell-back')
  assert.match(result.passes[0].sidecarProblem, /no final 'end' line/)
})

test('a compile error is recorded as failed, with the exit code, and does not throw', async () => {
  const error = Object.assign(new Error('LilyPond exited with code 1\nboom'), { exitCode: 1, logs: ['boom'] })
  const result = await renderChart(fakeCompiler([error]), chart, sources, tick())
  assert.equal(result.finalAction, 'failed')
  assert.equal(result.pdf, undefined)
  assert.equal(result.passes[0].exitCode, 1)
  assert.match(result.passes[0].error, /boom/)
})

test('an engine crash records the name, the head of the message and the stack separately', async () => {
  const error = Object.assign(new RangeError(`Maximum call stack size exceeded.${'x'.repeat(400)}`), {
    stack: `${'f@wasm-function[5470]\n'.repeat(200)}`,
  })
  const result = await renderChart(fakeCompiler([error]), chart, sources, tick())
  const [pass] = result.passes
  assert.equal(pass.exitCode, -1)
  assert.equal(pass.errorName, 'RangeError')
  assert.equal(pass.errorHead.length, 300)
  assert.match(pass.errorHead, /^Maximum call stack size exceeded\./)
  assert.equal(pass.errorStack.length, 2000)
  assert.match(pass.errorStack, /^f@wasm-function\[5470\]/)
})
