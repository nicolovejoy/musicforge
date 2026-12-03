import { describe, expect, it } from 'vitest'
import { nextAction, parsePageStarts, renderSettings } from './pageStartPasses'

describe('pageStartPasses', () => {
  it('parsePageStarts reads pages, starts and the end marker', () => {
    expect(parsePageStarts('pages 3\n14 0 1\nnone\n\nend\n')).toEqual({ pages: 3, starts: [[14, 0, 1]] })
    expect(parsePageStarts('pages 1\nend\n')).toEqual({ pages: 1, starts: [] })
  })

  it('parsePageStarts rejects malformed sidecars', () => {
    expect(() => parsePageStarts('')).toThrow(/no pages line/)
    expect(() => parsePageStarts('pages 2\n14 0 1\n')).toThrow(/no final 'end' line/)
    expect(() => parsePageStarts('pages 2\nend\nend\n')).toThrow(/more than one/)
    expect(() => parsePageStarts('page 2\nend\n')).toThrow(/malformed pages line/)
    expect(() => parsePageStarts('pages x\nend\n')).toThrow(/invalid page count/)
    expect(() => parsePageStarts('pages 2\n14 0\nend\n')).toThrow(/expected 3 fields/)
    expect(() => parsePageStarts('pages 2\n14 a 1\nend\n')).toThrow(/invalid ints/)
    expect(() => parsePageStarts('pages 2\n14 0 1\n29 0 1\nend\n')).toThrow(/exceeds pages-1=1/)
    expect(() => parsePageStarts('pages 3\n14 0 1\nend\n')).toThrow(/fewer than pages-1=2/)
  })

  it('sidecar without the final end line is rejected as truncated', () => {
    expect(() => parsePageStarts('pages 3\n14 0 1\nnone\n')).toThrow(/truncated/)
  })

  it('renderSettings matches the Python contract byte for byte', () => {
    expect(
      renderSettings(
        '/output/score.pagestarts',
        [
          [12, 0, 1],
          [29, 1, 4],
        ],
        '/input/lilypond/page-start-clef-key.ily',
      ),
    ).toBe(
      '#(define page-start-report-file "/output/score.pagestarts")\n' +
        "#(define page-start-locations '((12 0 . 1) (29 1 . 4)))\n" +
        '\\include "/input/lilypond/page-start-clef-key.ily"\n',
    )
    expect(renderSettings('a"b\\c', [], 'x')).toBe(
      '#(define page-start-report-file "a\\"b\\\\c")\n#(define page-start-locations \'())\n\\include "x"\n',
    )
  })

  it('nextAction: exact report is DONE', () => {
    expect(nextAction(1, [], { pages: 1, starts: [] })).toEqual({ kind: 'done', locations: [] })
    expect(nextAction(2, [[14, 0, 1]], { pages: 2, starts: [[14, 0, 1]] })).toEqual({ kind: 'done', locations: [] })
  })

  it("nextAction: the recorded three-pass chart (Baby, It's Cold Outside)", () => {
    expect(nextAction(1, [], { pages: 3, starts: [[14, 0, 1]] })).toEqual({
      kind: 'recompile',
      locations: [[14, 0, 1]],
    })
    expect(
      nextAction(2, [[14, 0, 1]], {
        pages: 3,
        starts: [
          [12, 0, 1],
          [29, 0, 1],
        ],
      }),
    ).toEqual({
      kind: 'recompile',
      locations: [
        [12, 0, 1],
        [14, 0, 1],
        [29, 0, 1],
      ],
    })
    expect(
      nextAction(
        3,
        [
          [12, 0, 1],
          [14, 0, 1],
          [29, 0, 1],
        ],
        {
          pages: 3,
          starts: [
            [12, 0, 1],
            [29, 0, 1],
          ],
        },
      ),
    ).toEqual({ kind: 'covered', locations: [] })
  })

  it('nextAction: prune, revert, capped, and covered-with-nothing-reported', () => {
    expect(
      nextAction(
        2,
        [
          [12, 0, 1],
          [14, 0, 1],
        ],
        { pages: 2, starts: [[12, 0, 1]] },
      ),
    ).toEqual({ kind: 'prune', locations: [[12, 0, 1]] })
    expect(nextAction(3, [[12, 0, 1]], { pages: 2, starts: [[13, 0, 1]] }, true)).toEqual({
      kind: 'revert',
      locations: [],
    })
    expect(nextAction(3, [[12, 0, 1]], { pages: 2, starts: [[13, 0, 1]] })).toEqual({
      kind: 'capped',
      locations: [],
    })
    expect(nextAction(2, [[14, 0, 1]], { pages: 1, starts: [] })).toEqual({ kind: 'covered', locations: [] })
  })
})
