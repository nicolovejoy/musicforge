// The soak job list's own check of a Core's copyright line (public-domain.mjs).
// Run: node --test frontend/scripts/lilypond-engine/public-domain.test.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { copyrightYears, currentPacificYear, headerCopyright, isPublicDomainCore, pickJobs } from './public-domain.mjs'

const YEAR = 2026 // the cutoff is 1930
const core = (copyright) => `\\version "2.26.0"\nheaderTitle = "X"\nheaderCopyright = "${copyright}"\n`

test('headerCopyright is the top-level quoted value, the last one, read past comments', () => {
  assert.equal(headerCopyright(core('© 1925 Irving Berlin')), '© 1925 Irving Berlin')
  assert.equal(headerCopyright('  headerCopyright="1916"\n'), '1916')
  assert.equal(headerCopyright('% headerCopyright = "1916"\n'), null)
  assert.equal(headerCopyright('%{\nheaderCopyright = "1916"\n%}\n'), null)
  assert.equal(headerCopyright('headerPoet = "50% off"\nheaderCopyright = "1916"\n'), '1916')
  assert.equal(headerCopyright('headerCopyright = "1916"\nheaderCopyright = "1956"\n'), '1956')
  assert.equal(headerCopyright('headerCopyright = "\\"A\\" 1916"\n'), '\\"A\\" 1916')
  assert.equal(headerCopyright('myheaderCopyright = "1916"\n'), null)
  assert.equal(headerCopyright('headerTitle = "X"\n'), null)
})

test('a year is a 4-digit number from 1700 to this year, once each, as tools/select_public_domain_songs.py has it', () => {
  assert.deepEqual(copyrightYears('© 1925, renewed 1953', YEAR), [1925, 1953])
  assert.deepEqual(copyrightYears('© 1925 and 1925', YEAR), [1925])
  assert.deepEqual(copyrightYears('© 1925, 1650 Broadway, 2027', YEAR), [1925])
  assert.deepEqual(copyrightYears('© 19251 Music', YEAR), [])
  assert.deepEqual(copyrightYears(null, YEAR), [])
})

test('a Core is public when its copyright line holds one year, 96 or more years ago', () => {
  assert.equal(isPublicDomainCore(core('© 1930 Harms Inc.'), YEAR), true)
  assert.equal(isPublicDomainCore(core('© 1931 Harms Inc.'), YEAR), false)
  assert.equal(isPublicDomainCore(core('© 1931 Harms Inc.'), YEAR + 1), true)
  assert.equal(isPublicDomainCore(core('© 1925, 1956'), YEAR), false)
  // Stricter than the catalog's rule, which lets several old years through.
  assert.equal(isPublicDomainCore(core('© 1925, 1926'), YEAR), false)
  assert.equal(isPublicDomainCore(core('Traditional'), YEAR), false)
  assert.equal(isPublicDomainCore('headerTitle = "X"\n', YEAR), false)
})

test('the year turns in Pacific time, as in the catalog build', () => {
  assert.equal(currentPacificYear(new Date('2027-01-01T07:59:00Z')), 2026)
  assert.equal(currentPacificYear(new Date('2027-01-01T08:00:00Z')), 2027)
})

const job = (id, copyright = '© 1925') => ({ title: `Song ${id}`, chartId: id, coreText: core(copyright) })
const ids = (picked) => picked.jobs.map((entry) => entry.chartId)

test('pickJobs keeps the checked-in songs and fills the rest evenly spaced, in the order given', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => job(id))
  assert.deepEqual(ids(pickJobs({ rows, keptIds: new Set(['b', 'e']), count: 4, year: YEAR })), ['a', 'b', 'd', 'e'])
  assert.deepEqual(ids(pickJobs({ rows, keptIds: new Set(), count: 3, year: YEAR })), ['a', 'c', 'e'])
})

test('pickJobs drops a Core whose copyright line fails, and says which', () => {
  const rows = [job('a'), job('b', '© 1956'), job('c')]
  const picked = pickJobs({ rows, keptIds: new Set(), count: 2, year: YEAR })
  assert.deepEqual(ids(picked), ['a', 'c'])
  assert.deepEqual(picked.dropped.map((entry) => entry.chartId), ['b'])
})

test('pickJobs throws when a checked-in song fails, and names it', () => {
  const rows = [job('a'), job('b', '© 1956'), job('c')]
  assert.throws(() => pickJobs({ rows, keptIds: new Set(['b']), count: 2, year: YEAR }), /Song b.*1956/)
})

test('pickJobs throws when too few songs are left', () => {
  assert.throws(() => pickJobs({ rows: [job('a'), job('b', '© 1956')], keptIds: new Set(), count: 2, year: YEAR }), /only 1 eligible/)
})

test('every Core in the checked-in list passes', async () => {
  const list = JSON.parse(await readFile(new URL('../../src/engine/lilypond/soakJobs.json', import.meta.url), 'utf8'))
  assert.equal(list.jobs.length, 25)
  const failing = list.jobs.filter((entry) => !isPublicDomainCore(entry.coreText, currentPacificYear()))
  assert.deepEqual(failing.map((entry) => entry.title), [])
})
