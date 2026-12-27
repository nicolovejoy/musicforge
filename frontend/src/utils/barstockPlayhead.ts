/**
 * Pure math for tap-to-jump mid-play rebase (#186 phase A2 — ported from
 * the retired iOS app's bouncing ball). `isDownbeat` / `rebasedStartMeasure` are direct ports
 * of the retired iOS app's `BarstockLiveJump.swift` (#238): the click grid is
 * sacred — a mid-play tap never shifts it, it queues a jump that lands (by
 * rebasing the chart-side startMeasure offset) on the next downbeat. The
 * dot's row on the paged sheet is barstockPagedPlayhead.ts.
 */

/**
 * True when the click that just sounded is a bar's first beat — the moment a
 * queued jump lands. Counters advance at the click, so `songBeatsPlayed` is a
 * multiple of the bar length exactly on downbeats. Mirrors
 * `BarstockLiveJump.isDownbeat`.
 */
export function isDownbeat(songBeatsPlayed: number, beatsPerMeasure: number): boolean {
  return beatsPerMeasure > 0 && songBeatsPlayed % beatsPerMeasure === 0;
}

/**
 * The startMeasure that makes the dot's measure (startMeasure + songMeasure)
 * equal the tapped line's measure at a downbeat where the engine's
 * songMeasure is `songMeasure`. May be negative for backward jumps — only the
 * sum is ever displayed. Mirrors `BarstockLiveJump.rebasedStartMeasure`.
 */
export function rebasedStartMeasure(target: number, songMeasure: number): number {
  return target - songMeasure;
}
