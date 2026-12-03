import type { Playhead } from '@/services/grooveSyncService';

/**
 * Derive the current song measure a follower should display, given the
 * leader's playhead and the current wall-clock time (#186 A1 schema; A4
 * wires this into the follower render loop).
 *
 * While playing:
 *   currentMeasure = originMeasure + (now - originAt) * bpm / 60 / beatsPerMeasure
 *
 * While paused (`playing: false`): frozen at `originMeasure` — elapsed time
 * since the pause is ignored.
 *
 * Elapsed time is clamped to >= 0 so clock skew that puts `now` slightly
 * before `originAt` (follower clock behind the server, or a snapshot
 * delivered before the local clock catches up) never derives a measure
 * earlier than `originMeasure`.
 */
export function computeCurrentMeasure(playhead: Playhead, now: Date = new Date()): number {
  if (!playhead.playing) return playhead.originMeasure;

  const elapsedSeconds = Math.max(0, (now.getTime() - playhead.originAt.getTime()) / 1000);
  const beatsElapsed = elapsedSeconds * (playhead.bpm / 60);
  const measuresElapsed = beatsElapsed / playhead.beatsPerMeasure;
  return playhead.originMeasure + measuresElapsed;
}

/** Follower-side count-in derivation (#260). A leader now broadcasts at
 *  count-in START with `originAt` projected to the song's real first beat
 *  (`now + countInBeats * beatDuration`) rather than "now" — so while
 *  `originAt` is still meaningfully in the future, the follower is in a
 *  count-in, not a stalled/skewed "now". `computeCurrentMeasure` above needs
 *  no changes for this: its existing `elapsedSeconds` clamp already parks the
 *  derived measure at `originMeasure` for as long as `now < originAt`, which
 *  is exactly "hold the dot at the start line through the count-in". This
 *  function only adds the countdown NUMBER for display. */
export const COUNT_IN_CLOCK_SKEW_TOLERANCE_MS = 300;

/** Whole beats remaining before `originAt`, or `null` when not in a count-in
 *  — either paused, or `originAt` is at/before now within the clock-skew
 *  tolerance (the same ~300ms slack `computeCurrentMeasure`'s clamp already
 *  tolerates elsewhere). `Math.ceil` so "3.2 beats left" reads as a "3" that
 *  ticks down through whole numbers rather than jumping straight to 2. */
export function countInBeatsRemaining(playhead: Playhead, now: Date = new Date()): number | null {
  if (!playhead.playing) return null;
  const msRemaining = playhead.originAt.getTime() - now.getTime();
  if (msRemaining <= COUNT_IN_CLOCK_SKEW_TOLERANCE_MS) return null;
  const beatMs = 60_000 / playhead.bpm;
  return Math.ceil(msRemaining / beatMs);
}
