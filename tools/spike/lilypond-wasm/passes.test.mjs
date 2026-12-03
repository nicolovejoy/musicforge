import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parsePageStarts, renderSettings, nextAction,
  DONE, RECOMPILE, CAPPED, PRUNE, COVERED, REVERT,
} from './passes.mjs'

test('parsePageStarts reads pages, starts and the end marker', () => {
  assert.deepEqual(parsePageStarts('pages 3\n14 0 1\n\nend\n'), { pages: 3, starts: [[14, 0, 1]] })
  assert.deepEqual(parsePageStarts('pages 1\nend\n'), { pages: 1, starts: [] })
})

test('parsePageStarts rejects malformed sidecars', () => {
  assert.throws(() => parsePageStarts(''), /no pages line/)
  assert.throws(() => parsePageStarts('pages 2\n14 0 1\n'), /no final 'end' line/)
  assert.throws(() => parsePageStarts('pages 2\nend\nend\n'), /more than one/)
  assert.throws(() => parsePageStarts('page 2\nend\n'), /malformed pages line/)
  assert.throws(() => parsePageStarts('pages x\nend\n'), /invalid page count/)
  assert.throws(() => parsePageStarts('pages 2\n14 0\nend\n'), /expected 3 fields/)
  assert.throws(() => parsePageStarts('pages 2\n14 a 1\nend\n'), /invalid ints/)
  assert.throws(() => parsePageStarts('pages 2\n14 0 1\n29 0 1\nend\n'), /exceeds pages-1=1/)
})

test('renderSettings matches the Python contract byte for byte', () => {
  assert.equal(
    renderSettings('/output/score.pagestarts', [[12, 0, 1], [29, 1, 4]], '/input/lilypond/page-start-clef-key.ily'),
    '#(define page-start-report-file "/output/score.pagestarts")\n' +
      "#(define page-start-locations '((12 0 . 1) (29 1 . 4)))\n" +
      '\\include "/input/lilypond/page-start-clef-key.ily"\n',
  )
  assert.equal(
    renderSettings('a"b\\c', [], 'x'),
    '#(define page-start-report-file "a\\"b\\\\c")\n#(define page-start-locations \'())\n\\include "x"\n',
  )
})

test('nextAction: exact report is DONE', () => {
  assert.deepEqual(nextAction(1, [], { pages: 1, starts: [] }), { kind: DONE, locations: [] })
  assert.deepEqual(nextAction(2, [[14, 0, 1]], { pages: 2, starts: [[14, 0, 1]] }), { kind: DONE, locations: [] })
})

test('nextAction: the recorded three-pass chart (Baby, It\'s Cold Outside)', () => {
  assert.deepEqual(nextAction(1, [], { pages: 3, starts: [[14, 0, 1]] }),
    { kind: RECOMPILE, locations: [[14, 0, 1]] })
  assert.deepEqual(nextAction(2, [[14, 0, 1]], { pages: 3, starts: [[12, 0, 1], [29, 0, 1]] }),
    { kind: RECOMPILE, locations: [[12, 0, 1], [14, 0, 1], [29, 0, 1]] })
  assert.deepEqual(nextAction(3, [[12, 0, 1], [14, 0, 1], [29, 0, 1]], { pages: 3, starts: [[12, 0, 1], [29, 0, 1]] }),
    { kind: COVERED, locations: [] })
})

test('nextAction: prune, revert, capped, and covered-with-nothing-reported', () => {
  assert.deepEqual(nextAction(2, [[12, 0, 1], [14, 0, 1]], { pages: 2, starts: [[12, 0, 1]] }),
    { kind: PRUNE, locations: [[12, 0, 1]] })
  assert.deepEqual(nextAction(3, [[12, 0, 1]], { pages: 2, starts: [[13, 0, 1]] }, true),
    { kind: REVERT, locations: [] })
  assert.deepEqual(nextAction(3, [[12, 0, 1]], { pages: 2, starts: [[13, 0, 1]] }),
    { kind: CAPPED, locations: [] })
  assert.deepEqual(nextAction(2, [[14, 0, 1]], { pages: 1, starts: [] }),
    { kind: COVERED, locations: [] })
})
