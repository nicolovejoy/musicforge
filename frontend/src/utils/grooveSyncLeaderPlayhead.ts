import type { Playhead } from '@/services/grooveSyncService';

/**
 * Leader-side playhead decision, extracted pure for testing (#186 A4). The
 * BarstockViewer effect that owns the metronome is a thin shell over these:
 * `triggerChanged` decides WHEN to broadcast, `leaderPlayhead` decides WHAT.
 */

/** originAt placeholder — the leader's writer (writeLeaderSession) swaps in serverTimestamp() for
 *  exactly this sentinel value (the routine start/stop/jump/tempo-change
 *  case, where every follower's clock should read the same server-anchored
 *  "now"). Any OTHER originAt value on a Playhead this module builds is a
 *  genuine future timestamp the leader projected itself (a count-in-in-
 *  progress broadcast, #260) — a serverTimestamp() sentinel can't represent
 *  "in the future", so the writer writes that value through as-is. */
export const PLACEHOLDER_ORIGIN = new Date(0);

export interface LeaderPlayheadInputs {
  isLeading: boolean;
  leadingGroupId: string | null;
  /** Metronome session is armed (played at least once, not ended). */
  sessionActive: boolean;
  isPlaying: boolean;
  bpm: number;
  beatsPerMeasure: number;
  /** startMeasure + the live songMeasure, snapshotted at the trigger instant. */
  originMeasure: number;
  /** Count-in beats still to click before the song's real beat 1 — 0 once
   *  counted in, or immediately if there's no count-in configured (both
   *  callers pass the live remaining count: the retired iOS app from MetronomeEngine, web
   *  from metronomeReducer since #261). When > 0
   *  at a broadcast, `originAt` is projected to `now + remaining beats` so
   *  followers can render a count-in countdown — `computeCurrentMeasure`'s
   *  existing elapsed-clamp then keeps their dot parked at `originMeasure`
   *  for free until real time reaches that projected instant (#260). Defaults
   *  to 0 so existing call sites/tests that never exercise count-in don't
   *  need to thread it. */
  countInBeatsRemaining?: number;
  /** Wall clock at the broadcast instant. Defaults to `new Date()` so tests
   *  can pin it exactly; real callers normally omit it. */
  now?: Date;
}

/**
 * The playhead a leader should broadcast for the current metronome state, or
 * null to clear the field (not leading, or the metronome is idle). Rejects
 * bad tempo/meter the same way parsePlayhead would, so a malformed value never
 * reaches the wire.
 */
export function leaderPlayhead(i: LeaderPlayheadInputs): Playhead | null {
  if (!i.isLeading || !i.leadingGroupId || !i.sessionActive) return null;
  if (typeof i.bpm !== 'number' || !(i.bpm > 0)) return null;
  if (!Number.isInteger(i.beatsPerMeasure) || i.beatsPerMeasure <= 0) return null;

  const countInBeatsRemaining = Math.max(0, i.countInBeatsRemaining ?? 0);
  const originAt = countInBeatsRemaining > 0
    ? new Date((i.now ?? new Date()).getTime() + countInBeatsRemaining * (60_000 / i.bpm))
    : PLACEHOLDER_ORIGIN;

  return {
    bpm: i.bpm,
    beatsPerMeasure: i.beatsPerMeasure,
    playing: i.isPlaying,
    originMeasure: Math.max(0, i.originMeasure),
    originAt,
  };
}

/** The inputs whose change is a broadcast trigger. Deliberately EXCLUDES the
 *  live song measure / beat count: a per-beat advance moves originMeasure but
 *  is NOT a trigger — followers derive the live measure locally. A tap-to-jump
 *  shows up here as a `startMeasure` change, and a restart after an interruption
 *  as a `realignments` change. */
export interface LeaderPlayheadTrigger {
  isPlaying: boolean;
  bpm: number;
  beatsPerMeasure: number;
  startMeasure: number;
  /** How many times the metronome restarted its beat count while playing (an
   *  audio interruption). A realignment re-anchors the followers, whose
   *  wall-clock extrapolation ran on through the interruption. Optional: a
   *  missing count is 0. */
  realignments?: number;
}

/**
 * True when a fresh broadcast is warranted. `null` prev = first evaluation.
 * Two identical triggers (e.g. successive beats within a bar, which advance
 * songMeasure but touch none of these fields) return false — the guard that
 * keeps the leader from writing once per beat.
 */
export function triggerChanged(
  prev: LeaderPlayheadTrigger | null,
  next: LeaderPlayheadTrigger
): boolean {
  if (!prev) return true;
  return (
    prev.isPlaying !== next.isPlaying ||
    prev.bpm !== next.bpm ||
    prev.beatsPerMeasure !== next.beatsPerMeasure ||
    prev.startMeasure !== next.startMeasure ||
    (prev.realignments ?? 0) !== (next.realignments ?? 0)
  );
}
