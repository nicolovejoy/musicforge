import { describe, it, expect } from 'vitest';
import { isDownbeat, rebasedStartMeasure } from './barstockPlayhead';

// ============================================================================
// isDownbeat / rebasedStartMeasure
//
// Fixtures ported from the retired iOS app's BarstockLiveJumpTests.swift value-for-value
// so the ball/tap-to-jump math agrees with the retired iOS app's (#186 A2, #238).
// ============================================================================

describe('isDownbeat — downbeats are exactly the bar-length multiples of songBeatsPlayed', () => {
  it('4/4', () => {
    expect(isDownbeat(0, 4)).toBe(true);
    expect(isDownbeat(4, 4)).toBe(true);
    expect(isDownbeat(8, 4)).toBe(true);
    expect(isDownbeat(1, 4)).toBe(false);
    expect(isDownbeat(3, 4)).toBe(false);
    expect(isDownbeat(7, 4)).toBe(false);
  });

  it('waltz time (3/4)', () => {
    expect(isDownbeat(6, 3)).toBe(true);
    expect(isDownbeat(4, 3)).toBe(false);
  });

  it('degenerate bar length is never a downbeat', () => {
    expect(isDownbeat(0, 0)).toBe(false);
    expect(isDownbeat(4, -1)).toBe(false);
  });
});

describe('rebasedStartMeasure', () => {
  it('lands the dot on the target measure: start + songMeasure === target', () => {
    const cases: [number, number][] = [[12, 3], [0, 7], [5, 5], [40, 0]];
    for (const [target, songMeasure] of cases) {
      const start = rebasedStartMeasure(target, songMeasure);
      expect(start + songMeasure).toBe(target);
    }
  });

  it('backward jumps rebase negative — only the sum is ever displayed', () => {
    expect(rebasedStartMeasure(0, 7)).toBe(-7);
  });

  it('scenario: tap mid-bar 2 targeting measure 12 applies at the bar-3 downbeat', () => {
    // 4/4, no count-in. Tap arrives while beats 9-11 sound (bar 2).
    for (const beats of [9, 10, 11]) {
      expect(isDownbeat(beats, 4)).toBe(false);
    }
    // Beat 12 is the next downbeat; songMeasure is 3 at that click.
    expect(isDownbeat(12, 4)).toBe(true);
    const start = rebasedStartMeasure(12, 3);
    expect(start).toBe(9);
    expect(start + 3).toBe(12);
  });
});
