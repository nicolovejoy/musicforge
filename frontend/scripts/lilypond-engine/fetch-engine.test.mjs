// The repo files fetch-engine.mjs serves next to the engine are pinned by content, so an edit
// forces a new build (and so a new versioned path). Needs no network: the check runs before the
// tarball is fetched. Run: node --test frontend/scripts/lilypond-engine/fetch-engine.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const FRONTEND = new URL('../../', import.meta.url)
const SCRIPT = fileURLToPath(new URL('scripts/lilypond-engine/fetch-engine.mjs', FRONTEND))
const pin = JSON.parse(await readFile(new URL('engine/lilypond/engine-pin.json', FRONTEND), 'utf8'))

test('the committed pin hashes every fromRepo file as it is at HEAD', async () => {
  assert.ok(pin.fromRepo.length > 0)
  for (const { path, sha256 } of pin.fromRepo) {
    const bytes = await readFile(new URL(`../${path}`, FRONTEND))
    assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'), `${path}: engine-pin.json sha256`)
  }
})

test('fetch-engine refuses a fromRepo file whose content does not match the pin, and says to bump build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fetch-engine-test-'))
  try {
    const wrong = { ...pin, fromRepo: pin.fromRepo.map((entry) => ({ ...entry, sha256: '0'.repeat(64) })) }
    const pinPath = join(dir, 'engine-pin.json')
    await writeFile(pinPath, JSON.stringify(wrong))
    const run = spawnSync(process.execPath, [SCRIPT, '--pin', pinPath, '--out', join(dir, 'out')], { encoding: 'utf8', timeout: 30_000 })
    assert.notEqual(run.status, 0, 'fetch-engine exits nonzero')
    assert.match(run.stderr, new RegExp(pin.fromRepo[0].path.replace(/[.]/g, '\\.')))
    assert.match(run.stderr, /bump "build" in engine-pin\.json/)
    assert.doesNotMatch(run.stderr, /fetching https:/, 'refuses before fetching the tarball')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
