import { describe, it, expect } from 'vitest';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart } from '@/lib/printChartModel';
import type { Playhead } from '@/services/grooveSyncService';
import { followerPagedDot, lineRowStarts, loopedMeasure, rowStartForMeasure, totalMeasures } from './barstockPagedPlayhead';

function build(content: string) {
  return buildPrintChart(parseChart(content), {
    title: 'T', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: 120, timeSignature: '4/4', formatKey,
  });
}

const THREE_ROWS = `Title: T\nKey: C\n\n[A]\n| C | F | G | C |\nfirst\n| Am | Dm |\nsecond\n\n[B]\n| G | C | G |\n`;
const LYRICS_ONLY = `Title: T\nKey: C\n\n[Verse 1]\nJust words here\nAnd more words\n`;

describe('barstockPagedPlayhead', () => {
  it('lineRowStarts and totalMeasures follow the print model', () => {
    const chart = build(THREE_ROWS);
    expect(lineRowStarts(chart)).toEqual([0, 4, 6]);
    expect(totalMeasures(chart)).toBe(9);
  });

  it('a lyrics-only chart has no rows and no measures', () => {
    const chart = build(LYRICS_ONLY);
    expect(lineRowStarts(chart)).toEqual([]);
    expect(totalMeasures(chart)).toBe(0);
    expect(loopedMeasure(0, 5, totalMeasures(chart))).toBeNull();
  });

  it('loopedMeasure wraps at the end and never goes negative', () => {
    expect(loopedMeasure(0, 0, 9)).toBe(0);
    expect(loopedMeasure(0, 8, 9)).toBe(8);
    expect(loopedMeasure(0, 9, 9)).toBe(0);
    expect(loopedMeasure(0, 19, 9)).toBe(1);
    expect(loopedMeasure(6, 5, 9)).toBe(2); // armed at 6, five bars in
    expect(loopedMeasure(-3, 1, 9)).toBe(7); // a backward jump rebased below zero
    expect(loopedMeasure(0, 3, 0)).toBeNull();
  });

  it('rowStartForMeasure picks the row holding the measure', () => {
    expect(rowStartForMeasure([0, 4, 6], 0)).toBe(0);
    expect(rowStartForMeasure([0, 4, 6], 3)).toBe(0);
    expect(rowStartForMeasure([0, 4, 6], 4)).toBe(4);
    expect(rowStartForMeasure([0, 4, 6], 8)).toBe(6);
    expect(rowStartForMeasure([0, 4, 6], null)).toBeNull();
    expect(rowStartForMeasure([], 2)).toBeNull();
    expect(rowStartForMeasure([2, 4], 1)).toBeNull();
  });
});

// #824: the Groove Sync follower's dot on the paged sheet, from the leader's
// broadcast playhead. 120 bpm in 4/4 is one bar every two seconds.
describe('followerPagedDot', () => {
  const T0 = new Date('2026-11-01T12:00:00Z');
  const at = (ms: number) => new Date(T0.getTime() + ms);
  const playing = (over: Partial<Playhead> = {}): Playhead => ({
    bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: T0, ...over,
  });
  const starts = lineRowStarts(build(THREE_ROWS)); // [0, 4, 6]
  const total = totalMeasures(build(THREE_ROWS)); // 9

  it('no playhead, or a paused one, is no dot', () => {
    expect(followerPagedDot(null, starts, total, T0)).toBeNull();
    expect(followerPagedDot(playing({ playing: false, originMeasure: 5 }), starts, total, at(10_000))).toBeNull();
  });

  it('the dot sits on the row holding the derived bar, a whole bar at a time', () => {
    expect(followerPagedDot(playing(), starts, total, T0)).toEqual({ measure: 0, rowStart: 0, kind: 'playing' });
    expect(followerPagedDot(playing(), starts, total, at(7_999))).toEqual({ measure: 3, rowStart: 0, kind: 'playing' });
    expect(followerPagedDot(playing(), starts, total, at(8_000))).toEqual({ measure: 4, rowStart: 4, kind: 'playing' });
    expect(followerPagedDot(playing({ originMeasure: 6 }), starts, total, at(1_000))).toEqual({ measure: 6, rowStart: 6, kind: 'playing' });
  });

  it("loops past the last bar, as the leader's sheet does", () => {
    // Bar 9 of a nine-bar chart is bar 0 again; bar 13 is bar 4.
    expect(followerPagedDot(playing(), starts, total, at(18_000))).toEqual({ measure: 0, rowStart: 0, kind: 'playing' });
    expect(followerPagedDot(playing({ originMeasure: 7 }), starts, total, at(12_000))).toEqual({ measure: 4, rowStart: 4, kind: 'playing' });
  });

  it('through a count-in the dot is hollow and parked on the start row', () => {
    // originAt four beats ahead: the leader is counting in from bar 4.
    expect(followerPagedDot(playing({ originMeasure: 4, originAt: at(2_000) }), starts, total, T0))
      .toEqual({ measure: 4, rowStart: 4, kind: 'armed' });
  });

  it('a follower clock a little behind the leader never peeks ahead of the origin bar', () => {
    // 200ms before originAt is inside the skew tolerance: playing, not counting in.
    expect(followerPagedDot(playing({ originMeasure: 4, originAt: at(200) }), starts, total, T0))
      .toEqual({ measure: 4, rowStart: 4, kind: 'playing' });
  });

  it('a chart with no bars has no dot', () => {
    expect(followerPagedDot(playing(), [], 0, at(4_000))).toBeNull();
  });
});
