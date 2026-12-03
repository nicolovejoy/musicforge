import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine, MODES } from './engine.mjs'

const tick = () => { let t = 0; return () => (t += 10) }
const ok = { type: 'result', exitCode: 0, logs: ['fine'], files: { 'score.pdf': new Uint8Array([1]) } }

function fakeSpawn(replies) {
  const workers = []
  const spawn = async () => {
    const worker = { jobs: [], terminated: false }
    worker.run = async (job) => {
      worker.jobs.push(job)
      const reply = replies.shift() ?? ok
      if (reply instanceof Error) throw reply
      return reply
    }
    worker.terminate = () => { worker.terminated = true }
    workers.push(worker)
    return worker
  }
  return { spawn, workers }
}

test('the four modes cover both switches', () => {
  assert.deepEqual(
    Object.values(MODES).map((mode) => [mode.reuseModule, mode.recycleEvery]),
    [[false, 0], [true, 0], [false, 25], [true, 25]],
  )
})

test('without recycling, one worker serves every compile', async () => {
  const { spawn, workers } = fakeSpawn([])
  const engine = createEngine({ spawn, now: tick() })
  for (let i = 0; i < 60; i += 1) await engine.compile('x', { format: 'pdf' })
  assert.equal(workers.length, 1)
  assert.equal(workers[0].jobs.length, 60)
  assert.deepEqual(workers[0].jobs[0], { source: 'x', format: 'pdf' })
  assert.deepEqual(engine.stats(), { compiles: 60, generation: 1, spawns: [{ generation: 1, beforeCompile: 1, ms: 10 }] })
})

test('recycleEvery terminates the worker after that many compiles and starts another', async () => {
  const { spawn, workers } = fakeSpawn([])
  const engine = createEngine({ spawn, recycleEvery: 25, now: tick() })
  for (let i = 0; i < 51; i += 1) await engine.compile('x')
  assert.deepEqual(workers.map((worker) => worker.jobs.length), [25, 25, 1])
  assert.deepEqual(workers.map((worker) => worker.terminated), [true, true, false])
  assert.deepEqual(engine.stats().spawns.map((s) => s.beforeCompile), [1, 26, 51])
})

test('a successful compile resolves to logs and files', async () => {
  const engine = createEngine({ spawn: fakeSpawn([]).spawn, now: tick() })
  assert.deepEqual(await engine.compile('x'), { logs: ['fine'], files: ok.files })
})

test('a non-zero exit rejects with the exit code and the log', async () => {
  const { spawn } = fakeSpawn([{ type: 'result', exitCode: 1, logs: ['boom'], files: {} }])
  const engine = createEngine({ spawn, now: tick() })
  await assert.rejects(engine.compile('x'), (error) => {
    assert.equal(error.name, 'LilyPondCompileError')
    assert.equal(error.exitCode, 1)
    assert.match(error.message, /boom/)
    return true
  })
})

test('an engine crash rejects with the real name, message and stack, and the worker is kept', async () => {
  const { spawn, workers } = fakeSpawn([
    { type: 'error', name: 'RangeError', message: 'Maximum call stack size exceeded.', stack: 'f@wasm' },
  ])
  const engine = createEngine({ spawn, now: tick() })
  await assert.rejects(engine.compile('x'), (error) => {
    assert.equal(error.name, 'RangeError')
    assert.equal(error.message, 'Maximum call stack size exceeded.')
    assert.equal(error.stack, 'f@wasm')
    assert.equal(error.exitCode, undefined)
    return true
  })
  await engine.compile('x')
  assert.equal(workers.length, 1)
})

test('a worker that dies is dropped and the next compile gets a new one', async () => {
  const { spawn, workers } = fakeSpawn([new Error('worker died')])
  const engine = createEngine({ spawn, now: tick() })
  await assert.rejects(engine.compile('x'), /worker died/)
  await engine.compile('x')
  assert.equal(workers.length, 2)
  assert.equal(workers[0].terminated, true)
})

test('compiles run one at a time, in call order', async () => {
  const { spawn, workers } = fakeSpawn([])
  const engine = createEngine({ spawn, now: tick() })
  await Promise.all([engine.compile('a'), engine.compile('b'), engine.compile('c')])
  assert.deepEqual(workers[0].jobs.map((job) => job.source), ['a', 'b', 'c'])
})

test('dispose terminates the worker and refuses further compiles', async () => {
  const { spawn, workers } = fakeSpawn([])
  const engine = createEngine({ spawn, now: tick() })
  await engine.compile('x')
  engine.dispose()
  assert.equal(workers[0].terminated, true)
  await assert.rejects(engine.compile('x'), /disposed/)
})
