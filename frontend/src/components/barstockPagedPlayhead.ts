/**
 * Pure math for the paged BarStock viewer's metronome dot, auto page turn and
 * tap-to-arm (spec session 2). The engine measure convention is the scroll
 * viewer's (utils/barstockPlayhead.ts): 0-indexed, `startMeasure + songMeasure`.
 * The paged viewer differs in two ways: rows come from the print model, not
 * the DOM, and the song loops (ruled 2026-10-02) instead of parking on the
 * last line.
 */
import type { PrintChart, PrintRow } from '@/lib/printChartModel';
import type { Playhead } from '@/services/grooveSyncService';
import { computeCurrentMeasure, countInBeatsRemaining } from '@/utils/grooveSyncPlayhead';

type LineRow = Extract<PrintRow, { kind: 'line' }>;

function lineRows(chart: PrintChart): LineRow[] {
  return chart.sections.flatMap(s => s.rows).filter((r): r is LineRow => r.kind === 'line');
}

/** Ascending measureStart of every line row, in reading order. */
export function lineRowStarts(chart: PrintChart): number[] {
  return lineRows(chart).map(r => r.measureStart);
}

/** Number of measures in the chart; 0 for a chart with no line rows. */
export function totalMeasures(chart: PrintChart): number {
  return lineRows(chart).reduce((max, r) => Math.max(max, r.measureStart + r.measureCount), 0);
}

/** `startMeasure + songMeasure` wrapped into [0, total). Null when the chart has no measures. */
export function loopedMeasure(startMeasure: number, songMeasure: number, total: number): number | null {
  if (!(total > 0)) return null;
  const m = (startMeasure + songMeasure) % total;
  return m < 0 ? m + total : m;
}

/** The last row start at or before `measure`, or null when none (or no measure). */
export function rowStartForMeasure(starts: number[], measure: number | null): number | null {
  if (measure === null) return null;
  let found: number | null = null;
  for (const s of starts) {
    if (s <= measure) found = s;
  }
  return found;
}

/** The Groove Sync follower's dot on the paged sheet (#824). */
export interface FollowerPagedDot {
  /** The looped engine measure: the page turns to hold it. */
  measure: number;
  /** The row carrying the dot, or null when no row starts at or before the measure. */
  rowStart: number | null;
  /** Hollow through the leader's count-in, solid on song beats, as on the leader's sheet. */
  kind: 'playing' | 'armed';
}

/**
 * #824: where the follower's dot sits. The session carries the playhead, not
 * a row or a page (#712), so the follower derives the bar from it
 * (computeCurrentMeasure), loops it over its own chart and picks the row the
 * way the leader's paged viewer does. Null when there is no playhead, the
 * leader is paused (the leader shows no dot then either), or the chart has no
 * bars.
 */
export function followerPagedDot(
  playhead: Playhead | null,
  rowStarts: number[],
  total: number,
  now: Date = new Date(),
): FollowerPagedDot | null {
  if (!playhead || !playhead.playing) return null;
  const measure = loopedMeasure(0, Math.floor(computeCurrentMeasure(playhead, now)), total);
  if (measure === null) return null;
  return {
    measure,
    rowStart: rowStartForMeasure(rowStarts, measure),
    kind: countInBeatsRemaining(playhead, now) !== null ? 'armed' : 'playing',
  };
}
