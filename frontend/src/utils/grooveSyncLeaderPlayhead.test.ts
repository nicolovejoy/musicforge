import { describe, it, expect } from 'vitest';
import {
  leaderPlayhead,
  triggerChanged,
  PLACEHOLDER_ORIGIN,
  type LeaderPlayheadInputs,
  type LeaderPlayheadTrigger,
} from './grooveSyncLeaderPlayhead';
import {
  metronomeReducer,
  createInitialState,
  countInBeatsRemaining,
  type MetronomeState,
  type MetronomeAction,
} from '@/components/metronomeReducer';

const inputs = (over: Partial<LeaderPlayheadInputs> = {}): LeaderPlayheadInputs => ({
  isLeading: true,
  leadingGroupId: 'g1',
  sessionActive: true,
  isPlaying: true,
  bpm: 120,
  beatsPerMeasure: 4,
  originMeasure: 0,
  ...over,
});

describe('leaderPlayhead (#186 A4)', () => {
  it('returns null when not leading, no group, or session idle', () => {
    expect(leaderPlayhead(inputs({ isLeading: false }))).toBeNull();
    expect(leaderPlayhead(inputs({ leadingGroupId: null }))).toBeNull();
    expect(leaderPlayhead(inputs({ sessionActive: false }))).toBeNull();
  });

  it('rejects bad tempo / meter (same guard as parsePlayhead)', () => {
    expect(leaderPlayhead(inputs({ bpm: 0 }))).toBeNull();
    expect(leaderPlayhead(inputs({ bpm: -5 }))).toBeNull();
    expect(leaderPlayhead(inputs({ beatsPerMeasure: 0 }))).toBeNull();
    expect(leaderPlayhead(inputs({ beatsPerMeasure: 3.5 }))).toBeNull();
  });

  it('builds a playing playhead from the live state', () => {
    const p = leaderPlayhead(inputs({ isPlaying: true, bpm: 140, beatsPerMeasure: 3, originMeasure: 5 }));
    expect(p).toMatchObject({ bpm: 140, beatsPerMeasure: 3, playing: true, originMeasure: 5 });
  });

  it('carries playing:false through (a stop is still a broadcast, not a clear)', () => {
    expect(leaderPlayhead(inputs({ isPlaying: false }))?.playing).toBe(false);
  });

  it('clamps a negative origin (backward jump math) to 0', () => {
    expect(leaderPlayhead(inputs({ originMeasure: -3 }))?.originMeasure).toBe(0);
  });
});

// #260: count-in start broadcasts a future originAt so followers can render a
// countdown; every other trigger keeps the PLACEHOLDER_ORIGIN sentinel so
// the leader's writer still anchors to the server clock (no client-clock skew for
// the routine start/stop/jump/tempo-change case).
describe('leaderPlayhead originAt projection (#260)', () => {
  it('uses PLACEHOLDER_ORIGIN when countInBeatsRemaining is omitted (default 0)', () => {
    const p = leaderPlayhead(inputs());
    expect(p?.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
  });

  it('uses PLACEHOLDER_ORIGIN when countInBeatsRemaining is explicitly 0', () => {
    const p = leaderPlayhead(inputs({ countInBeatsRemaining: 0 }));
    expect(p?.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
  });

  it('clamps a negative countInBeatsRemaining to 0 (no projection)', () => {
    const p = leaderPlayhead(inputs({ countInBeatsRemaining: -5 }));
    expect(p?.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
  });

  it('projects originAt to now + remaining beats * beat duration', () => {
    const now = new Date('2026-07-22T12:00:00.000Z');
    const p = leaderPlayhead(inputs({ bpm: 120, countInBeatsRemaining: 8, now }));
    // 8 beats at 120bpm (500ms/beat) = 4000ms
    expect(p?.originAt.getTime()).toBe(now.getTime() + 4000);
  });

  it('projection scales with bpm', () => {
    const now = new Date('2026-07-22T12:00:00.000Z');
    const p = leaderPlayhead(inputs({ bpm: 90, countInBeatsRemaining: 3, now }));
    // 3 beats at 90bpm (666.667ms/beat) = 2000ms
    expect(p?.originAt.getTime()).toBe(now.getTime() + 2000);
  });

  it('a stop (playing:false) broadcast still uses PLACEHOLDER_ORIGIN', () => {
    const p = leaderPlayhead(inputs({ isPlaying: false, countInBeatsRemaining: 0 }));
    expect(p?.playing).toBe(false);
    expect(p?.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
  });
});

describe('triggerChanged (#186 A4)', () => {
  const t = (over: Partial<LeaderPlayheadTrigger> = {}): LeaderPlayheadTrigger => ({
    isPlaying: true,
    bpm: 120,
    beatsPerMeasure: 4,
    startMeasure: 0,
    ...over,
  });

  it('fires on the first evaluation (null prev)', () => {
    expect(triggerChanged(null, t())).toBe(true);
  });

  it('fires when the metronome realigned after an interruption, and treats a missing count as 0', () => {
    expect(triggerChanged(t({ realignments: 0 }), t({ realignments: 1 }))).toBe(true);
    expect(triggerChanged(t(), t({ realignments: 0 }))).toBe(false);
    expect(triggerChanged(t({ realignments: 2 }), t({ realignments: 2 }))).toBe(false);
  });

  // The anti-per-beat guard: a beat advances the SONG measure, which is not a
  // trigger field — so two consecutive beats produce identical triggers and NO
  // write. Only start/stop, tempo, meter, and a jump (startMeasure) fire.
  it('does NOT fire on a bare beat tick (identical trigger)', () => {
    expect(triggerChanged(t(), t())).toBe(false);
  });

  it('fires on start/stop, tempo, meter, and jump', () => {
    expect(triggerChanged(t({ isPlaying: true }), t({ isPlaying: false }))).toBe(true);
    expect(triggerChanged(t({ bpm: 120 }), t({ bpm: 130 }))).toBe(true);
    expect(triggerChanged(t({ beatsPerMeasure: 4 }), t({ beatsPerMeasure: 3 }))).toBe(true);
    expect(triggerChanged(t({ startMeasure: 0 }), t({ startMeasure: 8 }))).toBe(true);
  });
});

// #261 end-to-end: metronomeReducer -> countInBeatsRemaining -> leaderPlayhead.
// BarstockViewer wires these together via a ref (countInBeatsRemainingRef) so a
// per-beat state change is never a broadcast-effect dependency — this pins that
// the ref's *value* is genuinely non-zero at count-in START (not just that the
// plumbing type-checks), and that later count-in beats do NOT re-trigger a
// broadcast even though the value keeps changing underneath the ref.
describe('#261 web count-in end-to-end: metronomeReducer -> leaderPlayhead', () => {
  function dispatch(state: MetronomeState, action: MetronomeAction): MetronomeState {
    return metronomeReducer(state, action).state;
  }

  it('START with countInBars>0 produces a nonzero countInBeatsRemaining that leaderPlayhead projects into the future', () => {
    let state = createInitialState({ countInBars: 2, timeSignature: '4/4', bpm: 120 });
    state = dispatch(state, { type: 'START' });

    // What countInBeatsRemainingRef.current would read at the START broadcast.
    const remaining = countInBeatsRemaining(state);
    expect(remaining).toBe(8); // 2 bars * 4 beats

    const now = new Date('2026-07-22T12:00:00.000Z');
    const p = leaderPlayhead({
      isLeading: true,
      leadingGroupId: 'g1',
      sessionActive: true,
      isPlaying: state.isPlaying,
      bpm: state.bpm,
      beatsPerMeasure: 4,
      originMeasure: 0,
      countInBeatsRemaining: remaining,
      now,
    });

    // Non-placeholder: 8 beats at 120bpm = 4000ms projected into the future.
    expect(p?.originAt.getTime()).toBe(now.getTime() + 4000);
    expect(p?.originAt.getTime()).not.toBe(PLACEHOLDER_ORIGIN.getTime());
  });

  it('countInBars=0 (today\'s default) never projects — originAt stays the PLACEHOLDER_ORIGIN sentinel at START', () => {
    let state = createInitialState({ countInBars: 0, timeSignature: '4/4', bpm: 120 });
    state = dispatch(state, { type: 'START' });

    const remaining = countInBeatsRemaining(state);
    expect(remaining).toBe(0);

    const p = leaderPlayhead({
      isLeading: true,
      leadingGroupId: 'g1',
      sessionActive: true,
      isPlaying: state.isPlaying,
      bpm: state.bpm,
      beatsPerMeasure: 4,
      originMeasure: 0,
      countInBeatsRemaining: remaining,
    });
    expect(p?.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
  });

  it('a mid-count-in BEAT changes countInBeatsRemaining but does NOT change the broadcast trigger — no per-beat rebroadcast', () => {
    let state = createInitialState({ countInBars: 2, timeSignature: '4/4', bpm: 120 });
    state = dispatch(state, { type: 'START' });
    const trigger: LeaderPlayheadTrigger = { isPlaying: state.isPlaying, bpm: state.bpm, beatsPerMeasure: 4, startMeasure: 0 };
    const remainingAtStart = countInBeatsRemaining(state);

    // Several count-in beats click by.
    state = dispatch(state, { type: 'BEAT', beat: 1 });
    state = dispatch(state, { type: 'BEAT', beat: 2 });
    state = dispatch(state, { type: 'BEAT', beat: 3 });

    const remainingAfterBeats = countInBeatsRemaining(state);
    // The ref's value genuinely changed (still mid count-in, ticking down)...
    expect(remainingAfterBeats).toBeLessThan(remainingAtStart);
    expect(remainingAfterBeats).toBeGreaterThan(0);

    // ...but the trigger (isPlaying/bpm/beatsPerMeasure/startMeasure) — the
    // only thing that gates a rebroadcast — is unchanged, so BarstockViewer's
    // effect would not re-fire and re-broadcast per beat.
    const triggerAfterBeats: LeaderPlayheadTrigger = { isPlaying: state.isPlaying, bpm: state.bpm, beatsPerMeasure: 4, startMeasure: 0 };
    expect(triggerChanged(trigger, triggerAfterBeats)).toBe(false);
  });
});
