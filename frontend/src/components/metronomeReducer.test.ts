import { describe, it, expect } from 'vitest';
import {
  metronomeReducer,
  createInitialState,
  beatsPerMeasure,
  hasUserOverride,
  countInBeats,
  isCountingIn,
  songBeatsPlayed,
  songMeasure,
  countInBeatsRemaining,
  currentCountInBeat,
  DEFAULT_BPM,
  MIN_BPM,
  MAX_BPM,
  MIN_COUNT_IN_BARS,
  MAX_COUNT_IN_BARS,
  resolveMetronomePreviewPrefs,
  clampPreviewMeasures,
  DEFAULT_METRONOME_PREVIEW,
  DEFAULT_PREVIEW_MEASURES,
  MIN_PREVIEW_MEASURES,
  MAX_PREVIEW_MEASURES,
  visualActive,
  effectiveVolume,
  previewDeadlineMs,
  previewStartForOpen,
  PREVIEW_WATCHDOG_SLACK_MS,
  realignedBeatCount,
  beatCountAfterMeterChange,
  type MetronomeState,
  type MetronomeAction,
  type MetronomeSideEffect,
  type PreviewRequest,
} from './metronomeReducer';

// --- Test Helpers ---

function dispatch(state: MetronomeState, action: MetronomeAction): MetronomeState {
  return metronomeReducer(state, action).state;
}

function dispatchWithEffects(state: MetronomeState, action: MetronomeAction) {
  return metronomeReducer(state, action);
}

function effectTypes(effects: MetronomeSideEffect[]): string[] {
  return effects.map(e => e.type);
}

// ============================================================================
// SET_BPM
// ============================================================================

describe('SET_BPM', () => {
  it('sets bpm to given value', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SET_BPM', bpm: 140 });
    expect(result.bpm).toBe(140);
  });

  it('rounds fractional bpm', () => {
    const state = createInitialState();
    expect(dispatch(state, { type: 'SET_BPM', bpm: 99.7 }).bpm).toBe(100);
    expect(dispatch(state, { type: 'SET_BPM', bpm: 99.3 }).bpm).toBe(99);
  });

  it('clamps to minimum', () => {
    const state = createInitialState();
    expect(dispatch(state, { type: 'SET_BPM', bpm: 5 }).bpm).toBe(MIN_BPM);
    expect(dispatch(state, { type: 'SET_BPM', bpm: -100 }).bpm).toBe(MIN_BPM);
  });

  it('clamps to maximum', () => {
    const state = createInitialState();
    expect(dispatch(state, { type: 'SET_BPM', bpm: 500 }).bpm).toBe(MAX_BPM);
  });

  it('emits PROPAGATE_BPM_TO_RENDITION effect', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_BPM', bpm: 140 });
    expect(effectTypes(effects)).toContain('PROPAGATE_BPM_TO_RENDITION');
    const propagate = effects.find(e => e.type === 'PROPAGATE_BPM_TO_RENDITION');
    expect(propagate && 'bpm' in propagate ? propagate.bpm : null).toBe(140);
  });

  it('emits clamped value in PROPAGATE_BPM_TO_RENDITION', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_BPM', bpm: 500 });
    const propagate = effects.find(e => e.type === 'PROPAGATE_BPM_TO_RENDITION');
    expect(propagate && 'bpm' in propagate ? propagate.bpm : null).toBe(MAX_BPM);
  });
});

// ============================================================================
// ADJUST_BPM
// ============================================================================

describe('ADJUST_BPM', () => {
  it('increments bpm by delta', () => {
    const state = createInitialState({ bpm: 100 });
    expect(dispatch(state, { type: 'ADJUST_BPM', delta: 5 }).bpm).toBe(105);
  });

  it('decrements bpm by negative delta', () => {
    const state = createInitialState({ bpm: 100 });
    expect(dispatch(state, { type: 'ADJUST_BPM', delta: -10 }).bpm).toBe(90);
  });

  it('clamps at boundaries', () => {
    const low = createInitialState({ bpm: MIN_BPM });
    expect(dispatch(low, { type: 'ADJUST_BPM', delta: -5 }).bpm).toBe(MIN_BPM);

    const high = createInitialState({ bpm: MAX_BPM });
    expect(dispatch(high, { type: 'ADJUST_BPM', delta: 5 }).bpm).toBe(MAX_BPM);
  });

  it('emits PROPAGATE_BPM_TO_RENDITION with the new (post-delta) bpm', () => {
    const { effects } = dispatchWithEffects(createInitialState({ bpm: 100 }), { type: 'ADJUST_BPM', delta: 5 });
    const propagate = effects.find(e => e.type === 'PROPAGATE_BPM_TO_RENDITION');
    expect(propagate && 'bpm' in propagate ? propagate.bpm : null).toBe(105);
  });
});

// ============================================================================
// SET_TIME_SIGNATURE
// ============================================================================

describe('SET_TIME_SIGNATURE', () => {
  it('updates time signature', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SET_TIME_SIGNATURE', timeSignature: '3/4' });
    expect(result.timeSignature).toBe('3/4');
  });

  it('emits PROPAGATE_TIME_SIGNATURE_TO_RENDITION effect', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_TIME_SIGNATURE', timeSignature: '3/4' });
    const propagate = effects.find(e => e.type === 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION');
    expect(propagate && 'timeSignature' in propagate ? propagate.timeSignature : null).toBe('3/4');
  });
});

// ============================================================================
// SYNC_FROM_RENDITION (R-2: rendition.tempoBpm/timeSignature → metronome state)
// ============================================================================

describe('SYNC_FROM_RENDITION', () => {
  it('updates bpm and timeSignature from rendition values', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 132, timeSignature: '3/4' });
    expect(result.bpm).toBe(132);
    expect(result.timeSignature).toBe('3/4');
  });

  it('sets tempoLoaded=true when tempoBpm is present', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 100, timeSignature: '4/4' });
    expect(result.tempoLoaded).toBe(true);
  });

  it('writes the Reset baseline from the explicit catalog fields, never from the rendition values (leak 9)', () => {
    const result = dispatch(createInitialState(), {
      type: 'SYNC_FROM_RENDITION', tempoBpm: 150, timeSignature: '4/4', catalogBpm: 100, catalogTimeSig: '3/4',
    });
    expect(result.bpm).toBe(150);
    expect(result.timeSignature).toBe('4/4');
    expect(result.catalogBpm).toBe(100);
    expect(result.catalogTimeSig).toBe('3/4');
  });

  it('leaves the baseline untouched when the action carries no catalog fields', () => {
    let state = dispatch(createInitialState(), { type: 'LOAD_SONG_TEMPO', bpm: 100, timeSig: '3/4', style: null });
    state = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 150, timeSignature: '4/4' });
    expect(state.catalogBpm).toBe(100);
    expect(state.catalogTimeSig).toBe('3/4');
  });

  it('falls back to the catalog values when the rendition has no tempo', () => {
    const result = dispatch(createInitialState({ bpm: 110 }), {
      type: 'SYNC_FROM_RENDITION', tempoBpm: null, timeSignature: null, catalogBpm: 96, catalogTimeSig: '6/8',
    });
    expect(result.bpm).toBe(96);
    expect(result.timeSignature).toBe('6/8');
    expect(result.catalogBpm).toBe(96);
  });

  it('keeps current bpm when tempoBpm is null (catalog song without tempo)', () => {
    const state = createInitialState({ bpm: 110 });
    const result = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: null, timeSignature: null });
    expect(result.bpm).toBe(110);
    expect(result.timeSignature).toBe('4/4');
    expect(result.tempoLoaded).toBe(true); // open completed, even with no tempo
  });

  it('does not emit propagation effects (rendition is the source, not the sink)', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SYNC_FROM_RENDITION', tempoBpm: 132, timeSignature: '3/4' });
    expect(effectTypes(effects)).not.toContain('PROPAGATE_BPM_TO_RENDITION');
    expect(effectTypes(effects)).not.toContain('PROPAGATE_TIME_SIGNATURE_TO_RENDITION');
  });

  it('clamps out-of-range bpm', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 500, timeSignature: '4/4' });
    expect(result.bpm).toBe(MAX_BPM);
  });
});

// Rendition propagation review, leak 9: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 9: Reset to defaults returns to the catalog tempo, not the last user tempo', () => {
  it('LOAD_SONG_TEMPO 120, SET_BPM 180, SYNC_FROM_RENDITION 180, RESET_TO_DEFAULTS -> bpm 120', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 120, timeSig: '4/4', style: null });
    expect(state.bpm).toBe(120);
    state = dispatch(state, { type: 'SET_BPM', bpm: 180 });
    // The viewer echoes the user's tempo back through the rendition sync.
    state = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 180, timeSignature: '4/4' });
    state = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(
      state.bpm,
      'LEAK 9: RESET_TO_DEFAULTS restored the last user tempo because SYNC_FROM_RENDITION overwrote the catalog baseline',
    ).toBe(120);
  });
});

// ============================================================================
// SET_SOUND_TYPE
// ============================================================================

describe('SET_SOUND_TYPE', () => {
  it('updates sound type and saves to localStorage', () => {
    const state = createInitialState();
    const { state: newState, effects } = dispatchWithEffects(state, { type: 'SET_SOUND_TYPE', soundType: 'cowbell' });
    expect(newState.soundType).toBe('cowbell');
    expect(effects).toContainEqual({ type: 'SAVE_LOCAL_SETTING', key: 'soundType', value: 'cowbell' });
  });
});

// ============================================================================
// SET_SUBDIVISION_FEEL
// ============================================================================

describe('SET_SUBDIVISION_FEEL', () => {
  it('updates subdivision feel', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'SET_SUBDIVISION_FEEL', subdivisionFeel: 'swing' });
    expect(result.subdivisionFeel).toBe('swing');
  });

  it('does not produce side effects', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_SUBDIVISION_FEEL', subdivisionFeel: 'swing' });
    expect(effects).toHaveLength(0);
  });
});

// ============================================================================
// SET_VOLUME
// ============================================================================

describe('SET_VOLUME', () => {
  it('sets volume and saves to localStorage', () => {
    const { state, effects } = dispatchWithEffects(createInitialState(), { type: 'SET_VOLUME', volume: 0.5 });
    expect(state.volume).toBe(0.5);
    expect(effects).toContainEqual({ type: 'SAVE_LOCAL_SETTING', key: 'volume', value: 0.5 });
  });

  it('clamps to 0-1 range', () => {
    expect(dispatch(createInitialState(), { type: 'SET_VOLUME', volume: -0.5 }).volume).toBe(0);
    expect(dispatch(createInitialState(), { type: 'SET_VOLUME', volume: 1.5 }).volume).toBe(1);
  });
});

// ============================================================================
// SET_VISUAL_INTENSITY
// ============================================================================

describe('SET_VISUAL_INTENSITY', () => {
  it('sets visual intensity and saves to localStorage', () => {
    const { state, effects } = dispatchWithEffects(createInitialState(), { type: 'SET_VISUAL_INTENSITY', visualIntensity: 'dramatic' });
    expect(state.visualIntensity).toBe('dramatic');
    expect(effects).toContainEqual({ type: 'SAVE_LOCAL_SETTING', key: 'visualIntensity', value: 'dramatic' });
  });
});

// ============================================================================
// SET_COUNT_IN_BARS (#261) — global setting, persisted like sound/volume/visual
// ============================================================================

describe('SET_COUNT_IN_BARS', () => {
  it('sets countInBars and saves to localStorage', () => {
    const { state, effects } = dispatchWithEffects(createInitialState(), { type: 'SET_COUNT_IN_BARS', countInBars: 2 });
    expect(state.countInBars).toBe(2);
    expect(effects).toContainEqual({ type: 'SAVE_LOCAL_SETTING', key: 'countInBars', value: 2 });
  });

  it('clamps to the MIN_COUNT_IN_BARS..MAX_COUNT_IN_BARS range', () => {
    expect(dispatch(createInitialState(), { type: 'SET_COUNT_IN_BARS', countInBars: -3 }).countInBars).toBe(MIN_COUNT_IN_BARS);
    expect(dispatch(createInitialState(), { type: 'SET_COUNT_IN_BARS', countInBars: 99 }).countInBars).toBe(MAX_COUNT_IN_BARS);
  });

  it('rounds fractional values', () => {
    expect(dispatch(createInitialState(), { type: 'SET_COUNT_IN_BARS', countInBars: 1.6 }).countInBars).toBe(2);
  });

  it('0 turns count-in off', () => {
    const state = createInitialState({ countInBars: 2 });
    expect(dispatch(state, { type: 'SET_COUNT_IN_BARS', countInBars: 0 }).countInBars).toBe(0);
  });
});

// ============================================================================
// #261 — count-in sourcing: global setting only, no per-song/rendition
// override (as in the retired iOS app's MetronomeStore.loadFromSong). SONG_CHANGED and
// LOAD_SONG_TEMPO must never touch countInBars, and countInBars=0 must behave
// exactly like web's pre-#261 behavior (no count-in, ever).
// ============================================================================

describe('countInBars sourcing (#261)', () => {
  it('SONG_CHANGED does not reset countInBars (it is a global setting, not song state)', () => {
    const state = createInitialState({ countInBars: 3 });
    expect(dispatch(state, { type: 'SONG_CHANGED' }).countInBars).toBe(3);
  });

  it('LOAD_SONG_TEMPO does not reset countInBars', () => {
    const state = createInitialState({ countInBars: 3 });
    const result = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 140, timeSig: '3/4', style: 'Waltz' });
    expect(result.countInBars).toBe(3);
  });

  it('SYNC_FROM_RENDITION does not reset countInBars', () => {
    const state = createInitialState({ countInBars: 3 });
    const result = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 100, timeSignature: '3/4' });
    expect(result.countInBars).toBe(3);
  });

  it('APPLY_PER_SONG_SETTINGS has no countInBars field to apply — count-in is never a per-song override', () => {
    const state = createInitialState({ countInBars: 3 });
    const result = dispatch(state, { type: 'APPLY_PER_SONG_SETTINGS', settings: { bpm: 140 } });
    expect(result.countInBars).toBe(3);
  });

  it('countInBars=0 (today\'s default): START goes straight to song beats, isCountingIn is always false, dot overlay derivations are all inert', () => {
    let state = createInitialState({ countInBars: 0 });
    state = dispatch(state, { type: 'START' });
    expect(state.isPlaying).toBe(true);
    expect(isCountingIn(state)).toBe(false);
    expect(countInBeatsRemaining(state)).toBe(0);
    expect(currentCountInBeat(state)).toBe(-1);
    expect(songBeatsPlayed(state)).toBe(0);

    state = dispatch(state, { type: 'BEAT', beat: 0 });
    expect(isCountingIn(state)).toBe(false);
    expect(songBeatsPlayed(state)).toBe(state.totalBeatsPlayed); // no count-in subtracted
  });

  it('overlay auto-dismiss fires at count-in START, not completion: isPlaying flips true on the very first START dispatch regardless of countInBars', () => {
    // Ported from the retired iOS app's MetronomeOverlayDismissLogic: isPlaying is true the instant
    // START is dispatched (count-in beat 1), never delayed until count-in ends.
    const withCountIn = createInitialState({ countInBars: 2 });
    const result = dispatch(withCountIn, { type: 'START' });
    expect(result.isPlaying).toBe(true);
    expect(isCountingIn(result)).toBe(true); // still counting in, but isPlaying is already true
  });
});

// ============================================================================
// START / STOP / TOGGLE
// ============================================================================

describe('START', () => {
  it('sets isPlaying and sessionActive', () => {
    const state = createInitialState();
    const { state: newState, effects } = dispatchWithEffects(state, { type: 'START' });
    expect(newState.isPlaying).toBe(true);
    expect(newState.sessionActive).toBe(true);
    expect(effectTypes(effects)).toContain('ENGINE_START');
  });
});

describe('STOP', () => {
  it('clears isPlaying and resets beat, keeps sessionActive', () => {
    const state = createInitialState({ isPlaying: true, sessionActive: true, currentBeat: 3 });
    const { state: newState, effects } = dispatchWithEffects(state, { type: 'STOP' });
    expect(newState.isPlaying).toBe(false);
    expect(newState.currentBeat).toBe(0);
    expect(newState.sessionActive).toBe(true);
    expect(effectTypes(effects)).toContain('ENGINE_STOP');
  });
});

describe('TOGGLE', () => {
  it('starts when stopped', () => {
    const state = createInitialState({ isPlaying: false });
    const result = dispatch(state, { type: 'TOGGLE' });
    expect(result.isPlaying).toBe(true);
    expect(result.sessionActive).toBe(true);
  });

  it('stops when playing', () => {
    const state = createInitialState({ isPlaying: true, sessionActive: true });
    const result = dispatch(state, { type: 'TOGGLE' });
    expect(result.isPlaying).toBe(false);
  });
});

// ============================================================================
// TAP
// ============================================================================

describe('TAP', () => {
  it('sets bpm from detected tap tempo', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'TAP', detectedBpm: 132 });
    expect(result.bpm).toBe(132);
  });

  it('clamps detected bpm', () => {
    const state = createInitialState();
    expect(dispatch(state, { type: 'TAP', detectedBpm: 10 }).bpm).toBe(MIN_BPM);
    expect(dispatch(state, { type: 'TAP', detectedBpm: 500 }).bpm).toBe(MAX_BPM);
  });

  it('emits PROPAGATE_BPM_TO_RENDITION', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'TAP', detectedBpm: 132 });
    const propagate = effects.find(e => e.type === 'PROPAGATE_BPM_TO_RENDITION');
    expect(propagate && 'bpm' in propagate ? propagate.bpm : null).toBe(132);
  });
});

// ============================================================================
// BEAT
// ============================================================================

describe('BEAT', () => {
  it('updates current beat', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'BEAT', beat: 2 });
    expect(result.currentBeat).toBe(2);
  });

  it('increments totalBeatsPlayed on every beat (#186 A2)', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'BEAT', beat: 0 });
    expect(state.totalBeatsPlayed).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 1 });
    expect(state.totalBeatsPlayed).toBe(2);
  });
});

describe('BEAT after the engine restarts the measure (interruption realignment)', () => {
  const playing = (over: Partial<MetronomeState> = {}) =>
    dispatch(createInitialState({ timeSignature: '4/4', ...over }), { type: 'START' });
  const beatsFrom = (state: MetronomeState, beats: number[]) =>
    beats.reduce((s, beat) => dispatch(s, { type: 'BEAT', beat }), state);

  it('realignedBeatCount rounds down to the bar line', () => {
    expect(realignedBeatCount(0, 4)).toBe(0);
    expect(realignedBeatCount(6, 4)).toBe(4);
    expect(realignedBeatCount(8, 4)).toBe(8);
    expect(realignedBeatCount(5, 3)).toBe(3);
    expect(realignedBeatCount(5, 0)).toBe(5);
  });

  it('mid-bar: the restarted beat is beat one of the bar in progress, and the ball stays on that bar', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1]); // bar 2, two beats in
    expect(songMeasure(state)).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(5);
    expect(songMeasure(state)).toBe(1);
    state = beatsFrom(state, [1, 2, 3]);
    expect(state.totalBeatsPlayed).toBe(8);
    state = beatsFrom(state, [0]);
    expect(songMeasure(state)).toBe(2);
  });

  it('on a bar line the count goes on as usual', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(5);
  });

  it('during the count-in: relights from the first dot of the count-in bar in progress, still counting in', () => {
    let state = beatsFrom(playing({ countInBars: 2 }), [0, 1, 2, 3, 0, 1]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(isCountingIn(state)).toBe(true);
    expect(currentCountInBeat(state)).toBe(4);
    expect(countInBeatsRemaining(state)).toBe(3);
  });

  it('in the song never lands back in the count-in', () => {
    let state = beatsFrom(playing({ countInBars: 1 }), [0, 1, 2, 3, 0, 1]);
    expect(isCountingIn(state)).toBe(false);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(isCountingIn(state)).toBe(false);
    expect(songBeatsPlayed(state)).toBe(1);
  });

  it('bumps realignments while playing, on every restarted beat, even on a bar line', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3]);
    expect(state.realignments).toBe(0);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.realignments).toBe(1);
    state = beatsFrom(state, [1, 2]);
    expect(state.realignments).toBe(1);
  });

  it('a preview: rounds down, never bumps realignments, and still finishes after its full count', () => {
    let state = dispatchWithEffects(createInitialState(), {
      type: 'START_PREVIEW', measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4',
    }).state;
    state = beatsFrom(state, [0, 1, 2, 0]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(4);
    expect(state.realignments).toBe(0);
    state = beatsFrom(state, [1]);
    expect(state.preview?.finished).toBe(false);
    const last = dispatchWithEffects(state, { type: 'BEAT', beat: 2 });
    expect(last.state.preview?.finished).toBe(true);
  });

  it('a beat without the flag never realigns', () => {
    let state = beatsFrom(playing(), [0, 1]);
    state = dispatch(state, { type: 'BEAT', beat: 0 });
    expect(state.totalBeatsPlayed).toBe(3);
  });
});

describe('a time signature change while playing keeps the ball on its bar', () => {
  const playing = (over: Partial<MetronomeState> = {}) =>
    dispatch(createInitialState({ timeSignature: '4/4', ...over }), { type: 'START' });
  const beatsFrom = (state: MetronomeState, beats: number[]) =>
    beats.reduce((s, beat) => dispatch(s, { type: 'BEAT', beat }), state);
  const setMeter = (state: MetronomeState, timeSignature: '3/4' | '4/4' | '6/4' | '2/4') =>
    dispatch(state, { type: 'SET_TIME_SIGNATURE', timeSignature });

  it('beatCountAfterMeterChange keeps the bars played and drops the part bar', () => {
    expect(beatCountAfterMeterChange(0, 4, 3)).toBe(0);
    expect(beatCountAfterMeterChange(6, 4, 3)).toBe(3);
    expect(beatCountAfterMeterChange(9, 4, 3)).toBe(6);
    expect(beatCountAfterMeterChange(11, 4, 3)).toBe(6);
    expect(beatCountAfterMeterChange(9, 4, 6)).toBe(12);
    expect(beatCountAfterMeterChange(8, 4, 3)).toBe(6);
    expect(beatCountAfterMeterChange(5, 0, 3)).toBe(15);
  });

  it.each([5, 6, 7])('4/4 to 3/4 in bar two (%i beats played): stays on bar two and moves on when the restarted bar ends', (played) => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1, 2].slice(0, played));
    expect(songMeasure(state)).toBe(1);
    state = setMeter(state, '3/4');
    expect(songMeasure(state)).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(songMeasure(state)).toBe(1);
    state = beatsFrom(state, [1]);
    expect(songMeasure(state)).toBe(1);
    state = beatsFrom(state, [2]); // the restarted bar's last click: the ball moves as in any bar
    expect(songMeasure(state)).toBe(2);
  });

  it.each([9, 10, 11])('4/4 to 3/4 in bar three (%i beats played): stays on bar three, then bar four, never further', (played) => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2].slice(0, played));
    expect(songMeasure(state)).toBe(2);
    state = setMeter(state, '3/4');
    expect(songMeasure(state)).toBe(2);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    state = beatsFrom(state, [1]);
    expect(songMeasure(state)).toBe(2);
    state = beatsFrom(state, [2]);
    expect(songMeasure(state)).toBe(3);
    state = beatsFrom(state, [0, 1]);
    expect(songMeasure(state)).toBe(3);
  });

  it('4/4 to 6/4 in bar three: stays on bar three, never moves back', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1, 2, 3, 0]);
    expect(songMeasure(state)).toBe(2);
    state = setMeter(state, '6/4');
    expect(songMeasure(state)).toBe(2);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    state = beatsFrom(state, [1, 2, 3, 4]);
    expect(songMeasure(state)).toBe(2);
    state = beatsFrom(state, [5]);
    expect(songMeasure(state)).toBe(3);
  });

  it('a click already on its way when the signature changes does not move the ball', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1, 2]);
    state = setMeter(state, '3/4');
    state = beatsFrom(state, [3]); // scheduled in the old signature, sounds after the change
    expect(songMeasure(state)).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(songMeasure(state)).toBe(1);
    expect(songBeatsPlayed(state)).toBe(4);
  });

  it('with a count-in, in the song: stays on its bar and does not go back into the count-in', () => {
    let state = beatsFrom(playing({ countInBars: 1 }), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
    expect(songMeasure(state)).toBe(1);
    state = setMeter(state, '3/4');
    expect(isCountingIn(state)).toBe(false);
    expect(songMeasure(state)).toBe(1);
    state = setMeter(state, '6/4');
    expect(isCountingIn(state)).toBe(false);
    expect(songMeasure(state)).toBe(1);
  });

  it('during the count-in: the count-in bar in progress starts again and the song does not start early', () => {
    let state = beatsFrom(playing({ countInBars: 2 }), [0, 1, 2, 3, 0, 1, 2]);
    expect(isCountingIn(state)).toBe(true);
    state = setMeter(state, '2/4');
    expect(isCountingIn(state)).toBe(true);
    expect(countInBeatsRemaining(state)).toBe(2);
    expect(songMeasure(state)).toBe(0);
  });

  it('Reset and a signature arriving from the chart while playing keep the bar too', () => {
    const inBarThree = beatsFrom(playing({ timeSignature: '4/4' }), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
    const synced = dispatch(inBarThree, { type: 'SYNC_FROM_RENDITION', tempoBpm: null, timeSignature: '3/4' });
    expect(synced.timeSignature).toBe('3/4');
    expect(songMeasure(synced)).toBe(2);
    const reset = dispatch({ ...inBarThree, catalogTimeSig: '3/4' }, { type: 'RESET_TO_DEFAULTS' });
    expect(reset.timeSignature).toBe('3/4');
    expect(songMeasure(reset)).toBe(2);
  });

  it('a signature from the song\'s saved settings or its loaded tempo while playing keeps the bar too', () => {
    const inBarThree = beatsFrom(playing({ timeSignature: '4/4' }), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
    const applied = dispatch(inBarThree, { type: 'APPLY_PER_SONG_SETTINGS', settings: { timeSignature: '3/4' } });
    expect(applied.timeSignature).toBe('3/4');
    expect(songMeasure(applied)).toBe(2);
    const loaded = dispatch(inBarThree, { type: 'LOAD_SONG_TEMPO', bpm: 100, timeSig: '6/4', style: null });
    expect(loaded.timeSignature).toBe('6/4');
    expect(songMeasure(loaded)).toBe(2);
  });

  it('the same signature again changes nothing', () => {
    const state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1]);
    expect(setMeter(state, '4/4').totalBeatsPlayed).toBe(6);
    expect(dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 100, timeSignature: '4/4' }).totalBeatsPlayed).toBe(6);
  });

  it('not playing: the count is left alone (stopped, and a preview keeps its length)', () => {
    const stopped = createInitialState({ timeSignature: '4/4' });
    expect(setMeter({ ...stopped, totalBeatsPlayed: 5 }, '3/4').totalBeatsPlayed).toBe(5);
    let preview = dispatchWithEffects(createInitialState(), {
      type: 'START_PREVIEW', measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '4/4',
    }).state;
    preview = beatsFrom(preview, [0, 1, 2, 3, 0]);
    expect(setMeter(preview, '3/4').totalBeatsPlayed).toBe(5);
  });
});

// ============================================================================
// totalBeatsPlayed / countInBars / songBeatsPlayed / songMeasure (#186 A2)
//
// Ported from the retired iOS app's MetronomeEngineCountInTests.swift, fixture-for-fixture
// so the ball/auto-scroll math agrees with the retired iOS app's bouncing ball.
// ============================================================================

describe('countInBeats', () => {
  it('countInBars x beatsPerMeasure', () => {
    expect(countInBeats(createInitialState({ countInBars: 2, timeSignature: '4/4' }))).toBe(8);
    expect(countInBeats(createInitialState({ countInBars: 1, timeSignature: '4/4' }))).toBe(4);
    expect(countInBeats(createInitialState({ countInBars: 0, timeSignature: '4/4' }))).toBe(0);
    expect(countInBeats(createInitialState({ countInBars: 2, timeSignature: '3/4' }))).toBe(6);
  });
});

describe('isCountingIn', () => {
  it('requires isPlaying', () => {
    const state = createInitialState({ countInBars: 2, totalBeatsPlayed: 3, isPlaying: false });
    expect(isCountingIn(state)).toBe(false);
  });

  it('flips false once totalBeatsPlayed reaches countInBeats', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(isCountingIn(createInitialState({ ...base, totalBeatsPlayed: 0 }))).toBe(true);
    expect(isCountingIn(createInitialState({ ...base, totalBeatsPlayed: 7 }))).toBe(true);
    expect(isCountingIn(createInitialState({ ...base, totalBeatsPlayed: 8 }))).toBe(false);
    expect(isCountingIn(createInitialState({ ...base, totalBeatsPlayed: 9 }))).toBe(false);
  });
});

// #260: feeds the leader's Groove Sync broadcast — a non-zero value at the
// START trigger means originAt should be a projected future timestamp.
describe('countInBeatsRemaining', () => {
  it('is the full count-in at the instant play starts (totalBeatsPlayed=0)', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 2, timeSignature: '4/4', totalBeatsPlayed: 0 });
    expect(countInBeatsRemaining(state)).toBe(8);
  });

  it('counts down beat by beat through the count-in window', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(countInBeatsRemaining(createInitialState({ ...base, totalBeatsPlayed: 1 }))).toBe(7);
    expect(countInBeatsRemaining(createInitialState({ ...base, totalBeatsPlayed: 7 }))).toBe(1);
  });

  it('is 0 once counted in (isCountingIn false)', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(countInBeatsRemaining(createInitialState({ ...base, totalBeatsPlayed: 8 }))).toBe(0);
    expect(countInBeatsRemaining(createInitialState({ ...base, totalBeatsPlayed: 20 }))).toBe(0);
  });

  it('is 0 when not playing, regardless of countInBars', () => {
    const state = createInitialState({ isPlaying: false, countInBars: 2, timeSignature: '4/4', totalBeatsPlayed: 0 });
    expect(countInBeatsRemaining(state)).toBe(0);
  });

  it('is 0 when there is no count-in configured (countInBars=0, matches web today)', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 0, timeSignature: '4/4', totalBeatsPlayed: 0 });
    expect(countInBeatsRemaining(state)).toBe(0);
  });
});

// #261: drives the count-in dot row's illumination — ported from the retired iOS app's
// MetronomeEngine.currentCountInBeat fixture-for-fixture.
describe('currentCountInBeat', () => {
  it('is -1 before any beat has sounded (totalBeatsPlayed=0)', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 2, timeSignature: '4/4', totalBeatsPlayed: 0 });
    expect(currentCountInBeat(state)).toBe(-1);
  });

  it('is the 0-indexed beat that just sounded, spanning the whole count-in (not modulo beatsPerMeasure)', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 1 }))).toBe(0);
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 4 }))).toBe(3);
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 5 }))).toBe(4);
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 8 }))).toBe(7);
  });

  it('is -1 once the count-in has finished (totalBeatsPlayed beyond countInBeats)', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 9 }))).toBe(-1);
    expect(currentCountInBeat(createInitialState({ ...base, totalBeatsPlayed: 20 }))).toBe(-1);
  });

  it('is -1 when not playing', () => {
    const state = createInitialState({ isPlaying: false, countInBars: 2, timeSignature: '4/4', totalBeatsPlayed: 2 });
    expect(currentCountInBeat(state)).toBe(-1);
  });

  it('is -1 whenever count-in is off (countInBars=0), regardless of totalBeatsPlayed', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 0, timeSignature: '4/4', totalBeatsPlayed: 3 });
    expect(currentCountInBeat(state)).toBe(-1);
  });

  // Documents a genuine (and intentional, carried over from the retired iOS app) edge: isCountingIn uses
  // `<` while currentCountInBeat's upper guard uses `<=`, so at the exact beat
  // where totalBeatsPlayed reaches countInBeats, isCountingIn has ALREADY
  // flipped false even though currentCountInBeat still resolves to the final
  // index. A UI that gates the whole count-in display on isCountingIn (as
  // CountInOverlay does) therefore never visibly lights the last dot of a
  // count-in — the overlay retires in the same render. See
  // e2e/metronome-autostart-countin.spec.ts's count-in test for the visible consequence.
  it('at the exact beat count-in completes, isCountingIn is already false while currentCountInBeat still resolves to the final index', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 1, timeSignature: '4/4', totalBeatsPlayed: 4 });
    expect(isCountingIn(state)).toBe(false);
    expect(currentCountInBeat(state)).toBe(3);
  });
});

describe('songBeatsPlayed / songMeasure', () => {
  it('subtract count-in before deriving the song measure', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '4/4' as const };
    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 0 }))).toBe(0);
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 0 }))).toBe(0);

    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 4 }))).toBe(0); // mid count-in
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 4 }))).toBe(0);

    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 8 }))).toBe(0); // count-in just ended
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 8 }))).toBe(0);

    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 12 }))).toBe(4);
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 12 }))).toBe(1);

    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 16 }))).toBe(8);
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 16 }))).toBe(2);
  });

  it('countInBars=0 behaves as a no-op (songMeasure tracks totalBeatsPlayed)', () => {
    const state = createInitialState({ isPlaying: true, countInBars: 0, timeSignature: '4/4', totalBeatsPlayed: 5 });
    expect(isCountingIn(state)).toBe(false);
    expect(songBeatsPlayed(state)).toBe(5);
    expect(songMeasure(state)).toBe(1);
  });

  it('3/4 time counts 3 beats per bar', () => {
    const base = { isPlaying: true, countInBars: 2, timeSignature: '3/4' as const };
    expect(countInBeats(createInitialState(base))).toBe(6);

    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 6 }))).toBe(0);
    expect(songBeatsPlayed(createInitialState({ ...base, totalBeatsPlayed: 9 }))).toBe(3);
    expect(songMeasure(createInitialState({ ...base, totalBeatsPlayed: 9 }))).toBe(1);
  });
});

describe('START / STOP reset totalBeatsPlayed', () => {
  it('START zeroes totalBeatsPlayed', () => {
    const state = createInitialState({ totalBeatsPlayed: 12 });
    expect(dispatch(state, { type: 'START' }).totalBeatsPlayed).toBe(0);
  });

  it('STOP zeroes totalBeatsPlayed', () => {
    const state = createInitialState({ isPlaying: true, totalBeatsPlayed: 12 });
    expect(dispatch(state, { type: 'STOP' }).totalBeatsPlayed).toBe(0);
  });
});

// ============================================================================
// END_SESSION
// ============================================================================

describe('END_SESSION', () => {
  it('stops playback and clears sessionActive', () => {
    const state = createInitialState({ isPlaying: true, sessionActive: true, currentBeat: 2 });
    const { state: newState, effects } = dispatchWithEffects(state, { type: 'END_SESSION' });
    expect(newState.isPlaying).toBe(false);
    expect(newState.sessionActive).toBe(false);
    expect(newState.currentBeat).toBe(0);
    expect(effectTypes(effects)).toContain('ENGINE_STOP');
  });
});

// ============================================================================
// RESET_TO_DEFAULTS
// ============================================================================

describe('RESET_TO_DEFAULTS', () => {
  it('resets bpm to catalog default', () => {
    const state = createInitialState({ bpm: 200, catalogBpm: 160, catalogTimeSig: '3/4', subdivisionFeel: 'swing' });
    const result = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(result.bpm).toBe(160);
    expect(result.timeSignature).toBe('3/4');
    expect(result.subdivisionFeel).toBe('straight');
  });

  it('falls back to 120 when no catalog bpm', () => {
    const state = createInitialState({ bpm: 200, catalogBpm: null, catalogTimeSig: null });
    const result = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(result.bpm).toBe(DEFAULT_BPM);
    expect(result.timeSignature).toBe('4/4');
  });

  it('preserves other state (volume, sound type, etc.)', () => {
    const state = createInitialState({ bpm: 200, volume: 0.5, soundType: 'cowbell', catalogBpm: 100 });
    const result = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(result.volume).toBe(0.5);
    expect(result.soundType).toBe('cowbell');
  });

  it('emits PROPAGATE_BPM_TO_RENDITION + PROPAGATE_TIME_SIGNATURE_TO_RENDITION (reset is a user intent to overwrite)', () => {
    const state = createInitialState({ bpm: 200, catalogBpm: 160, catalogTimeSig: '3/4' });
    const { effects } = dispatchWithEffects(state, { type: 'RESET_TO_DEFAULTS' });
    const bpmEffect = effects.find(e => e.type === 'PROPAGATE_BPM_TO_RENDITION');
    const tsEffect = effects.find(e => e.type === 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION');
    expect(bpmEffect && 'bpm' in bpmEffect ? bpmEffect.bpm : null).toBe(160);
    expect(tsEffect && 'timeSignature' in tsEffect ? tsEffect.timeSignature : null).toBe('3/4');
  });
});

// ============================================================================
// LOAD_SONG_TEMPO — the core of the 120 BPM bug investigation
// ============================================================================

describe('LOAD_SONG_TEMPO', () => {
  it('sets catalog defaults and applies them as active bpm/timeSig', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'LOAD_SONG_TEMPO',
      bpm: 160,
      timeSig: '3/4',
      style: 'Medium Swing',
    });
    expect(result.catalogBpm).toBe(160);
    expect(result.catalogTimeSig).toBe('3/4');
    expect(result.tempoStyle).toBe('Medium Swing');
    expect(result.bpm).toBe(160);
    expect(result.timeSignature).toBe('3/4');
  });

  it('falls back to 120 BPM when catalog bpm is null', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'LOAD_SONG_TEMPO',
      bpm: null,
      timeSig: null,
      style: null,
    });
    expect(result.bpm).toBe(DEFAULT_BPM);
    expect(result.timeSignature).toBe('4/4');
    expect(result.catalogBpm).toBeNull();
    expect(result.catalogTimeSig).toBeNull();
  });

  it('preserves user settings that are not tempo-related', () => {
    const state = createInitialState({ volume: 0.3, soundType: 'hiHat', subdivisionFeel: 'swing' });
    const result = dispatch(state, {
      type: 'LOAD_SONG_TEMPO',
      bpm: 200,
      timeSig: '6/8',
      style: 'Fast',
    });
    expect(result.volume).toBe(0.3);
    expect(result.soundType).toBe('hiHat');
    // subdivisionFeel gets overwritten to catalog default only on RESET_TO_DEFAULTS,
    // not on LOAD_SONG_TEMPO (preserves user's feel preference across songs)
    expect(result.subdivisionFeel).toBe('swing');
  });

  it('overwrites previous catalog defaults when switching songs', () => {
    let state = createInitialState();
    // Song 1: 140 BPM, 4/4
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 140, timeSig: '4/4', style: 'Bossa' });
    expect(state.bpm).toBe(140);

    // Song 2: 200 BPM, 3/4
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 200, timeSig: '3/4', style: 'Waltz' });
    expect(state.bpm).toBe(200);
    expect(state.timeSignature).toBe('3/4');
    expect(state.catalogBpm).toBe(200);
    expect(state.catalogTimeSig).toBe('3/4');
  });
});

// ============================================================================
// APPLY_PER_SONG_SETTINGS
// ============================================================================

describe('APPLY_PER_SONG_SETTINGS', () => {
  it('overrides bpm from user per-song settings', () => {
    const state = createInitialState({ bpm: 120, catalogBpm: 120 });
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { bpm: 135 },
    });
    expect(result.bpm).toBe(135);
  });

  it('overrides time signature', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { timeSignature: '6/8' },
    });
    expect(result.timeSignature).toBe('6/8');
  });

  it('overrides subdivision feel', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { subdivisionFeel: 'swing' },
    });
    expect(result.subdivisionFeel).toBe('swing');
  });

  it('applies the eighths feel (#200)', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { subdivisionFeel: 'eighths' },
    });
    expect(result.subdivisionFeel).toBe('eighths');
  });

  it('normalizes the legacy iOS shuffle spelling (#206)', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { subdivisionFeel: 'shuffle16' },
    });
    expect(result.subdivisionFeel).toBe('shuffle16ths');
  });

  it('ignores an unknown persisted feel instead of feeding it to the engine (#206)', () => {
    const state = createInitialState({ subdivisionFeel: 'swing' });
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { subdivisionFeel: 'polyrhythm-7-over-5' },
    });
    expect(result.subdivisionFeel).toBe('swing');
  });

  it('applies multiple overrides at once', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { bpm: 160, timeSignature: '3/4', subdivisionFeel: 'triplets' },
    });
    expect(result.bpm).toBe(160);
    expect(result.timeSignature).toBe('3/4');
    expect(result.subdivisionFeel).toBe('triplets');
  });

  it('does not change fields not in settings', () => {
    const state = createInitialState({ bpm: 100, timeSignature: '6/8', subdivisionFeel: 'swing' });
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { bpm: 140 },
    });
    expect(result.bpm).toBe(140);
    expect(result.timeSignature).toBe('6/8');
    expect(result.subdivisionFeel).toBe('swing');
  });

  it('clamps out-of-range bpm from stored settings', () => {
    const state = createInitialState();
    const result = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { bpm: 999 },
    });
    expect(result.bpm).toBe(MAX_BPM);
  });
});

// ============================================================================
// Computed: beatsPerMeasure
// ============================================================================

describe('beatsPerMeasure', () => {
  it('returns numerator from time signature', () => {
    expect(beatsPerMeasure(createInitialState({ timeSignature: '4/4' }))).toBe(4);
    expect(beatsPerMeasure(createInitialState({ timeSignature: '3/4' }))).toBe(3);
    expect(beatsPerMeasure(createInitialState({ timeSignature: '6/8' }))).toBe(6);
    expect(beatsPerMeasure(createInitialState({ timeSignature: '12/8' }))).toBe(12);
    expect(beatsPerMeasure(createInitialState({ timeSignature: '5/4' }))).toBe(5);
  });
});

// ============================================================================
// Computed: hasUserOverride
// ============================================================================

describe('hasUserOverride', () => {
  it('returns false at initial state with no catalog', () => {
    // Initial: bpm=120, catalogBpm=null → 120 === (null ?? 120) → no override
    expect(hasUserOverride(createInitialState())).toBe(false);
  });

  it('returns false when bpm matches catalog default', () => {
    const state = createInitialState({ bpm: 140, catalogBpm: 140 });
    expect(hasUserOverride(state)).toBe(false);
  });

  it('returns true when bpm differs from catalog', () => {
    const state = createInitialState({ bpm: 150, catalogBpm: 140 });
    expect(hasUserOverride(state)).toBe(true);
  });

  it('returns true when time signature differs from catalog', () => {
    const state = createInitialState({ timeSignature: '3/4', catalogTimeSig: '4/4' });
    expect(hasUserOverride(state)).toBe(true);
  });

  it('returns true when subdivision feel is not straight', () => {
    const state = createInitialState({ subdivisionFeel: 'swing' });
    expect(hasUserOverride(state)).toBe(true);
  });

  it('returns false after reset to defaults', () => {
    const state = createInitialState({ bpm: 200, catalogBpm: 160, subdivisionFeel: 'swing' });
    const reset = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(hasUserOverride(reset)).toBe(false);
  });
});

// ============================================================================
// 120 BPM Bug — race condition scenarios
// ============================================================================

describe('120 BPM bug scenarios', () => {
  it('initial state starts at 120 before any song loads', () => {
    // This is the root cause: before LOAD_SONG_TEMPO is dispatched,
    // the metronome sits at the default 120 BPM
    const state = createInitialState();
    expect(state.bpm).toBe(120);
    expect(state.catalogBpm).toBeNull();
  });

  it('START before LOAD_SONG_TEMPO plays at default 120', () => {
    // Simulates: auto-start fires before metadata loads
    let state = createInitialState();
    state = dispatch(state, { type: 'START' });
    expect(state.isPlaying).toBe(true);
    expect(state.bpm).toBe(120); // wrong — should be song's tempo
  });

  it('LOAD_SONG_TEMPO with null bpm keeps 120 (song has no tempo data)', () => {
    // Songs without tempo_bpm in catalog will always get 120
    let state = createInitialState();
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: null, timeSig: null, style: null });
    expect(state.bpm).toBe(120);
    expect(state.catalogBpm).toBeNull();
    // hasUserOverride should be false since 120 === (null ?? 120)
    expect(hasUserOverride(state)).toBe(false);
  });

  it('correct flow: LOAD_SONG_TEMPO then START uses correct bpm', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 168, timeSig: '4/4', style: 'Up Tempo' });
    state = dispatch(state, { type: 'START' });
    expect(state.isPlaying).toBe(true);
    expect(state.bpm).toBe(168);
  });

  it('wrong flow: START then LOAD_SONG_TEMPO corrects bpm while playing', () => {
    // If auto-start fires first, then metadata arrives, bpm updates mid-play
    let state = createInitialState();
    state = dispatch(state, { type: 'START' });
    expect(state.bpm).toBe(120); // initially wrong

    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 168, timeSig: '4/4', style: 'Up Tempo' });
    expect(state.bpm).toBe(168); // corrected — but user heard 120 first
    expect(state.isPlaying).toBe(true);
  });

  it('song change: STOP + LOAD new song tempo works correctly', () => {
    let state = createInitialState();
    // Song 1 at 140
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 140, timeSig: '4/4', style: 'Bossa' });
    state = dispatch(state, { type: 'START' });
    expect(state.bpm).toBe(140);

    // Navigate to song 2
    state = dispatch(state, { type: 'STOP' });
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 88, timeSig: '3/4', style: 'Ballad' });
    expect(state.bpm).toBe(88);
    expect(state.timeSignature).toBe('3/4');
  });

  it('per-song settings override catalog bpm after load', () => {
    let state = createInitialState();
    // Load catalog tempo
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 120, timeSig: '4/4', style: null });
    expect(state.bpm).toBe(120);

    // Apply user's saved preference for this song
    state = dispatch(state, { type: 'APPLY_PER_SONG_SETTINGS', settings: { bpm: 130 } });
    expect(state.bpm).toBe(130);
    expect(hasUserOverride(state)).toBe(true);
  });

  it('per-song settings applied before LOAD_SONG_TEMPO get overwritten', () => {
    // Another race: if per-song settings load before catalog metadata
    let state = createInitialState();
    state = dispatch(state, { type: 'APPLY_PER_SONG_SETTINGS', settings: { bpm: 130 } });
    expect(state.bpm).toBe(130);

    // Then catalog loads and overwrites
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 120, timeSig: '4/4', style: null });
    expect(state.bpm).toBe(120); // per-song override was lost
  });
});

// ============================================================================
// Multi-step scenarios
// ============================================================================

describe('multi-step scenarios', () => {
  it('full lifecycle: load → start → adjust → stop → end session', () => {
    let state = createInitialState();

    // 1. Load song
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 132, timeSig: '4/4', style: 'Swing' });
    expect(state.bpm).toBe(132);
    expect(state.sessionActive).toBe(false);

    // 2. Start
    state = dispatch(state, { type: 'START' });
    expect(state.isPlaying).toBe(true);
    expect(state.sessionActive).toBe(true);

    // 3. User adjusts tempo
    state = dispatch(state, { type: 'ADJUST_BPM', delta: 8 });
    expect(state.bpm).toBe(140);
    expect(hasUserOverride(state)).toBe(true);

    // 4. Reset to defaults
    state = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(state.bpm).toBe(132);
    expect(hasUserOverride(state)).toBe(false);

    // 5. Stop
    state = dispatch(state, { type: 'STOP' });
    expect(state.isPlaying).toBe(false);
    expect(state.sessionActive).toBe(true);

    // 6. End session
    state = dispatch(state, { type: 'END_SESSION' });
    expect(state.sessionActive).toBe(false);
  });

  it('load song → apply per-song settings → reset → bpm returns to catalog', () => {
    let state = createInitialState();

    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 160, timeSig: '3/4', style: 'Waltz' });
    state = dispatch(state, { type: 'APPLY_PER_SONG_SETTINGS', settings: { bpm: 170, subdivisionFeel: 'swing' } });
    expect(state.bpm).toBe(170);
    expect(state.subdivisionFeel).toBe('swing');
    expect(hasUserOverride(state)).toBe(true);

    state = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(state.bpm).toBe(160);
    expect(state.timeSignature).toBe('3/4');
    expect(state.subdivisionFeel).toBe('straight');
    expect(hasUserOverride(state)).toBe(false);
  });

  it('switching songs clears previous catalog state', () => {
    let state = createInitialState();

    // Song 1
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 140, timeSig: '4/4', style: 'Bossa' });
    state = dispatch(state, { type: 'ADJUST_BPM', delta: 10 }); // user tweaks to 150
    expect(hasUserOverride(state)).toBe(true);

    // Song 2 — LOAD_SONG_TEMPO replaces everything
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 88, timeSig: '3/4', style: 'Ballad' });
    expect(state.bpm).toBe(88);
    expect(state.catalogBpm).toBe(88);
    expect(hasUserOverride(state)).toBe(false);
  });

  it('tap tempo during playback updates bpm', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 120, timeSig: '4/4', style: null });
    state = dispatch(state, { type: 'START' });
    state = dispatch(state, { type: 'TAP', detectedBpm: 128 });
    expect(state.bpm).toBe(128);
    expect(state.isPlaying).toBe(true);
    expect(hasUserOverride(state)).toBe(true);
  });

  it('beat events cycle through beats during playback', () => {
    let state = createInitialState({ timeSignature: '3/4' });
    state = dispatch(state, { type: 'START' });
    state = dispatch(state, { type: 'BEAT', beat: 0 });
    expect(state.currentBeat).toBe(0);
    state = dispatch(state, { type: 'BEAT', beat: 1 });
    expect(state.currentBeat).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 2 });
    expect(state.currentBeat).toBe(2);
    // Stop resets beat
    state = dispatch(state, { type: 'STOP' });
    expect(state.currentBeat).toBe(0);
  });

  it('volume and sound type persist across song changes', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'SET_VOLUME', volume: 0.3 });
    state = dispatch(state, { type: 'SET_SOUND_TYPE', soundType: 'hiHat' });

    // Song change
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 200, timeSig: '6/8', style: 'Fast' });
    expect(state.volume).toBe(0.3);
    expect(state.soundType).toBe('hiHat');
    expect(state.bpm).toBe(200);
  });
});

// ============================================================================
// Side effects correctness
// ============================================================================

describe('side effects', () => {
  it('START emits ENGINE_START', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'START' });
    expect(effectTypes(effects)).toEqual(['ENGINE_START']);
  });

  it('STOP emits ENGINE_STOP', () => {
    const { effects } = dispatchWithEffects(createInitialState({ isPlaying: true }), { type: 'STOP' });
    expect(effectTypes(effects)).toEqual(['ENGINE_STOP']);
  });

  it('END_SESSION emits ENGINE_STOP', () => {
    const { effects } = dispatchWithEffects(createInitialState({ isPlaying: true }), { type: 'END_SESSION' });
    expect(effectTypes(effects)).toEqual(['ENGINE_STOP']);
  });

  it('TOGGLE when playing emits ENGINE_STOP', () => {
    const { effects } = dispatchWithEffects(createInitialState({ isPlaying: true }), { type: 'TOGGLE' });
    expect(effectTypes(effects)).toEqual(['ENGINE_STOP']);
  });

  it('TOGGLE when stopped emits ENGINE_START', () => {
    const { effects } = dispatchWithEffects(createInitialState({ isPlaying: false }), { type: 'TOGGLE' });
    expect(effectTypes(effects)).toEqual(['ENGINE_START']);
  });

  it('SET_SOUND_TYPE emits SAVE_LOCAL_SETTING', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_SOUND_TYPE', soundType: 'click' });
    expect(effects).toEqual([{ type: 'SAVE_LOCAL_SETTING', key: 'soundType', value: 'click' }]);
  });

  it('SET_VOLUME emits SAVE_LOCAL_SETTING with clamped value', () => {
    const { effects } = dispatchWithEffects(createInitialState(), { type: 'SET_VOLUME', volume: 1.5 });
    expect(effects).toEqual([{ type: 'SAVE_LOCAL_SETTING', key: 'volume', value: 1 }]);
  });

  it('pure state actions emit no side effects', () => {
    const state = createInitialState();
    expect(dispatchWithEffects(state, { type: 'SET_SUBDIVISION_FEEL', subdivisionFeel: 'swing' }).effects).toHaveLength(0);
    expect(dispatchWithEffects(state, { type: 'BEAT', beat: 1 }).effects).toHaveLength(0);
    expect(dispatchWithEffects(state, { type: 'LOAD_SONG_TEMPO', bpm: 120, timeSig: '4/4', style: null }).effects).toHaveLength(0);
    expect(dispatchWithEffects(state, { type: 'SONG_CHANGED' }).effects).toHaveLength(0);
    expect(dispatchWithEffects(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 100, timeSignature: '4/4' }).effects).toHaveLength(0);
  });
});

// ============================================================================
// SONG_CHANGED — clears stale catalog state on song switch
// ============================================================================

describe('SONG_CHANGED', () => {
  it('resets catalog state and sets tempoLoaded to false', () => {
    const state = createInitialState({
      catalogBpm: 160,
      catalogTimeSig: '3/4',
      tempoStyle: 'Swing',
      tempoLoaded: true,
      bpm: 160,
      timeSignature: '3/4',
    });
    const result = dispatch(state, { type: 'SONG_CHANGED' });
    expect(result.catalogBpm).toBeNull();
    expect(result.catalogTimeSig).toBeNull();
    expect(result.tempoStyle).toBeNull();
    expect(result.tempoLoaded).toBe(false);
    expect(result.bpm).toBe(DEFAULT_BPM);
    expect(result.timeSignature).toBe('4/4');
  });

  it('preserves user settings (volume, sound type, etc.)', () => {
    const state = createInitialState({
      volume: 0.3,
      soundType: 'cowbell',
      catalogBpm: 140,
      tempoLoaded: true,
    });
    const result = dispatch(state, { type: 'SONG_CHANGED' });
    expect(result.volume).toBe(0.3);
    expect(result.soundType).toBe('cowbell');
  });
});

// ============================================================================
// tempoLoaded flag
// ============================================================================

describe('tempoLoaded', () => {
  it('is false in initial state', () => {
    expect(createInitialState().tempoLoaded).toBe(false);
  });

  it('is set to true by LOAD_SONG_TEMPO', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 140, timeSig: '4/4', style: null });
    expect(result.tempoLoaded).toBe(true);
  });

  it('is set to true even when bpm is null', () => {
    const state = createInitialState();
    const result = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: null, timeSig: null, style: null });
    expect(result.tempoLoaded).toBe(true);
  });

  it('SONG_CHANGED → LOAD_SONG_TEMPO → START works correctly', () => {
    let state = createInitialState({ catalogBpm: 100, tempoLoaded: true, bpm: 100 });

    // Song changes — resets tempoLoaded
    state = dispatch(state, { type: 'SONG_CHANGED' });
    expect(state.tempoLoaded).toBe(false);
    expect(state.bpm).toBe(DEFAULT_BPM);

    // New song's tempo loads
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 168, timeSig: '4/4', style: 'Up Tempo' });
    expect(state.tempoLoaded).toBe(true);
    expect(state.bpm).toBe(168);

    // Now safe to start
    state = dispatch(state, { type: 'START' });
    expect(state.isPlaying).toBe(true);
    expect(state.bpm).toBe(168);
  });

  it('SONG_CHANGED prevents auto-start at stale tempo', () => {
    // Song A loaded at 140
    let state = createInitialState({ catalogBpm: 140, tempoLoaded: true, bpm: 140 });

    // Switch to song B
    state = dispatch(state, { type: 'SONG_CHANGED' });
    expect(state.tempoLoaded).toBe(false);
    // At this point, auto-start should be gated — tempoLoaded is false
    // Starting here would use DEFAULT_BPM (120), not song A's 140
    expect(state.bpm).toBe(DEFAULT_BPM);
  });

  it('LOAD_SONG_TEMPO with null bpm: tempoLoaded true but catalogBpm null', () => {
    // Song has no tempo data in catalog — auto-start should NOT fire
    // because PDFViewer gates on catalogBpm !== null
    const state = createInitialState();
    const result = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: null, timeSig: null, style: null });
    expect(result.tempoLoaded).toBe(true);
    expect(result.catalogBpm).toBeNull();
    // BPM falls back to 120 default — but auto-start won't use it
    expect(result.bpm).toBe(DEFAULT_BPM);
  });

  it('SONG_CHANGED → null-tempo LOAD → catalogBpm stays null', () => {
    // Song A had real tempo
    let state = createInitialState({ catalogBpm: 140, tempoLoaded: true, bpm: 140 });

    // Switch to song B (no tempo in catalog)
    state = dispatch(state, { type: 'SONG_CHANGED' });
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: null, timeSig: null, style: null });

    expect(state.tempoLoaded).toBe(true);
    expect(state.catalogBpm).toBeNull();
    // Auto-start gate: tempoLoaded=true BUT catalogBpm=null → should show overlay
  });
});

// ============================================================================
// CYCLE_BEAT_LEVEL / beatLevels (#200 beat silencing)
// ============================================================================

describe('beatLevels', () => {
  it('initial state: beat 1 accented, rest normal, sized to time signature', () => {
    expect(createInitialState().beatLevels).toEqual(['accent', 'normal', 'normal', 'normal']);
    expect(createInitialState({ timeSignature: '3/4' }).beatLevels).toEqual(['accent', 'normal', 'normal']);
  });

  it('CYCLE_BEAT_LEVEL cycles accent → normal → mute → accent', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 0 });
    expect(state.beatLevels[0]).toBe('normal');
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 0 });
    expect(state.beatLevels[0]).toBe('mute');
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 0 });
    expect(state.beatLevels[0]).toBe('accent');
  });

  it('CYCLE_BEAT_LEVEL only touches the tapped beat and emits no effects', () => {
    const state = createInitialState();
    const result = dispatchWithEffects(state, { type: 'CYCLE_BEAT_LEVEL', index: 2 });
    expect(result.state.beatLevels).toEqual(['accent', 'normal', 'mute', 'normal']);
    expect(result.effects).toEqual([]);
  });

  it('CYCLE_BEAT_LEVEL ignores out-of-range indices', () => {
    const state = createInitialState();
    expect(dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 4 }).beatLevels).toEqual(state.beatLevels);
    expect(dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: -1 }).beatLevels).toEqual(state.beatLevels);
  });

  it('SET_TIME_SIGNATURE keeps the prefix when shrinking and pads with normal when growing', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 1 }); // beat 2: normal → mute

    state = dispatch(state, { type: 'SET_TIME_SIGNATURE', timeSignature: '3/4' });
    expect(state.beatLevels).toEqual(['accent', 'mute', 'normal']);

    state = dispatch(state, { type: 'SET_TIME_SIGNATURE', timeSignature: '5/4' });
    expect(state.beatLevels).toEqual(['accent', 'mute', 'normal', 'normal', 'normal']);
  });

  it('hasUserOverride flags a non-default pattern', () => {
    let state = createInitialState({ catalogBpm: 120, catalogTimeSig: '4/4' });
    expect(hasUserOverride(state)).toBe(false);
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 3 });
    expect(hasUserOverride(state)).toBe(true);
  });

  it('RESET_TO_DEFAULTS restores the default pattern for the catalog time signature', () => {
    let state = createInitialState({ catalogBpm: 100, catalogTimeSig: '3/4', timeSignature: '3/4', beatLevels: ['mute', 'mute', 'accent'] });
    state = dispatch(state, { type: 'RESET_TO_DEFAULTS' });
    expect(state.beatLevels).toEqual(['accent', 'normal', 'normal']);
  });

  it('SONG_CHANGED and LOAD_SONG_TEMPO reset the pattern to the new song default', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 0 });

    state = dispatch(state, { type: 'SONG_CHANGED' });
    expect(state.beatLevels).toEqual(['accent', 'normal', 'normal', 'normal']);

    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 0 });
    state = dispatch(state, { type: 'LOAD_SONG_TEMPO', bpm: 90, timeSig: '6/8', style: null });
    expect(state.beatLevels).toEqual(['accent', 'normal', 'normal', 'normal', 'normal', 'normal']);
  });

  it('APPLY_PER_SONG_SETTINGS restores a persisted pattern, sanitizing junk and fitting the time signature', () => {
    let state = createInitialState();
    state = dispatch(state, {
      type: 'APPLY_PER_SONG_SETTINGS',
      settings: { timeSignature: '3/4', beatLevels: ['mute', 'banana', 'accent', 'accent'] },
    });
    expect(state.timeSignature).toBe('3/4');
    expect(state.beatLevels).toEqual(['mute', 'normal', 'accent']);
  });

  it('APPLY_PER_SONG_SETTINGS without beatLevels leaves the pattern alone', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 2 });
    state = dispatch(state, { type: 'APPLY_PER_SONG_SETTINGS', settings: { bpm: 140 } });
    expect(state.beatLevels).toEqual(['accent', 'normal', 'mute', 'normal']);
  });

  it('SYNC_FROM_RENDITION refits the pattern when the time signature changes', () => {
    let state = createInitialState();
    state = dispatch(state, { type: 'CYCLE_BEAT_LEVEL', index: 1 }); // beat 2: normal → mute
    state = dispatch(state, { type: 'SYNC_FROM_RENDITION', tempoBpm: 100, timeSignature: '2/4' });
    expect(state.beatLevels).toEqual(['accent', 'mute']);
  });
});

describe('resolveMetronomePreviewPrefs (features plan 2026-09-25)', () => {
  it('defaults: measures 2, both outputs off', () => {
    expect(DEFAULT_PREVIEW_MEASURES).toBe(2);
    expect(resolveMetronomePreviewPrefs(undefined)).toEqual({ audio: false, visual: false, measures: 2 });
    expect(resolveMetronomePreviewPrefs(null)).toEqual(DEFAULT_METRONOME_PREVIEW);
  });

  it('keeps stored values and fills the gaps from the defaults', () => {
    expect(resolveMetronomePreviewPrefs({ audio: true })).toEqual({ audio: true, visual: false, measures: 2 });
    expect(resolveMetronomePreviewPrefs({ visual: true, measures: 0 })).toEqual({ audio: false, visual: true, measures: 0 });
  });

  it('tolerates junk on the wire', () => {
    const junk = { audio: 'yes', visual: 1, measures: 'two' } as unknown as Parameters<typeof resolveMetronomePreviewPrefs>[0];
    expect(resolveMetronomePreviewPrefs(junk)).toEqual(DEFAULT_METRONOME_PREVIEW);
  });

  it('clamps measures to 0..4 and rounds', () => {
    expect(MIN_PREVIEW_MEASURES).toBe(0);
    expect(MAX_PREVIEW_MEASURES).toBe(4);
    expect(resolveMetronomePreviewPrefs({ measures: 9 }).measures).toBe(4);
    expect(resolveMetronomePreviewPrefs({ measures: -1 }).measures).toBe(0);
    expect(clampPreviewMeasures(2.6)).toBe(3);
  });
});

describe('metronome preview on chart open (features plan 2026-09-25)', () => {
  const req: PreviewRequest = { measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4' };
  const start = (state = createInitialState(), r: PreviewRequest = req) =>
    dispatchWithEffects(state, { type: 'START_PREVIEW', ...r });

  it('START_PREVIEW runs at the song tempo and time signature without starting a play session', () => {
    const { state, effects } = start(createInitialState({ catalogBpm: 120 }));
    expect(state.bpm).toBe(132);
    expect(state.timeSignature).toBe('3/4');
    expect(state.beatLevels).toHaveLength(3);
    expect(state.preview).toEqual({ totalBeats: 6, audio: true, visual: false, finished: false });
    expect(state.isPlaying).toBe(false);
    expect(state.sessionActive).toBe(false);
    expect(state.catalogBpm).toBe(120);
    expect(effectTypes(effects)).toEqual(['ENGINE_CONFIGURE', 'ENGINE_START']);
  });

  it('configures the engine muted, at the new tempo, before it starts when audio is off', () => {
    const { effects } = start(createInitialState({ volume: 0.7, bpm: 100 }), { ...req, audio: false, visual: true });
    expect(effects[0]).toMatchObject({ type: 'ENGINE_CONFIGURE', bpm: 132, timeSignature: '3/4', volume: 0 });
  });

  it('never propagates the preview tempo back into the rendition', () => {
    const { effects } = start();
    expect(effectTypes(effects)).not.toContain('PROPAGATE_BPM_TO_RENDITION');
    expect(effectTypes(effects)).not.toContain('PROPAGATE_TIME_SIGNATURE_TO_RENDITION');
  });

  it('measures 0 is off: no preview, no effects', () => {
    const { state, effects } = start(createInitialState(), { ...req, measures: 0 });
    expect(state.preview).toBeNull();
    expect(effects).toEqual([]);
  });

  it('both outputs off: no preview', () => {
    const { state, effects } = start(createInitialState(), { ...req, audio: false, visual: false });
    expect(state.preview).toBeNull();
    expect(effects).toEqual([]);
  });

  it('clamps measures to 4', () => {
    expect(start(createInitialState(), { ...req, measures: 9 }).state.preview?.totalBeats).toBe(12);
  });

  it('does nothing while the user is already playing', () => {
    const playing = createInitialState({ isPlaying: true, sessionActive: true });
    const { state, effects } = start(playing);
    expect(state).toBe(playing);
    expect(effects).toEqual([]);
  });

  it('keeps the current tempo when the request has none', () => {
    const { state } = start(createInitialState({ bpm: 100 }), { ...req, bpm: null, timeSignature: null });
    expect(state.bpm).toBe(100);
    expect(state.timeSignature).toBe('4/4');
  });

  it('BEAT counts the preview and stops the engine on its last beat, keeping the last flash', () => {
    let state = start().state;
    for (let i = 0; i < 5; i++) state = dispatch(state, { type: 'BEAT', beat: i % 3 });
    expect(state.preview?.finished).toBe(false);
    const last = dispatchWithEffects(state, { type: 'BEAT', beat: 2 });
    expect(last.state.preview).toMatchObject({ finished: true });
    expect(last.state.currentBeat).toBe(2);
    expect(effectTypes(last.effects)).toEqual(['ENGINE_STOP']);
  });

  it('END_PREVIEW clears a (finished) preview', () => {
    let state = start().state;
    for (let i = 0; i < 6; i++) state = dispatch(state, { type: 'BEAT', beat: i % 3 });
    const { state: ended, effects } = dispatchWithEffects(state, { type: 'END_PREVIEW' });
    expect(ended.preview).toBeNull();
    expect(ended.totalBeatsPlayed).toBe(0);
    expect(ended.currentBeat).toBe(0);
    expect(effectTypes(effects)).toEqual(['ENGINE_STOP']);
  });

  it('END_PREVIEW is a no-op without a preview', () => {
    const idle = createInitialState();
    const { state, effects } = dispatchWithEffects(idle, { type: 'END_PREVIEW' });
    expect(state).toBe(idle);
    expect(effects).toEqual([]);
  });

  it('START mid-preview hands off to normal play without restarting the engine', () => {
    let state = start(createInitialState({ volume: 0.6 }), { ...req, audio: false, visual: true }).state;
    for (let i = 0; i < 5; i++) state = dispatch(state, { type: 'BEAT', beat: i % 3 });
    const { state: playing, effects } = dispatchWithEffects(state, { type: 'START' });
    expect(playing.preview).toBeNull();
    expect(playing.isPlaying).toBe(true);
    expect(playing.sessionActive).toBe(true);
    expect(playing.totalBeatsPlayed).toBe(2); // 5 % 3: counted from the downbeat in progress
    // No ENGINE_START (no restart). ENGINE_RESUME wakes an AudioContext that
    // iOS Safari left suspended; without it, play here would be silent and stuck.
    expect(effectTypes(effects)).toEqual(['ENGINE_CONFIGURE', 'ENGINE_RESUME']);
    expect(effects[0]).toMatchObject({ volume: 0.6 }); // unmuted at once
  });

  it('TOGGLE mid-preview (the overlay Play button) is the same hand-off', () => {
    const state = start().state;
    const { state: playing, effects } = dispatchWithEffects(state, { type: 'TOGGLE' });
    expect(playing.isPlaying).toBe(true);
    expect(playing.preview).toBeNull();
    expect(effectTypes(effects)).toEqual(['ENGINE_CONFIGURE', 'ENGINE_RESUME']);
  });

  it('START after a finished preview starts fresh (the engine was stopped)', () => {
    let state = start().state;
    for (let i = 0; i < 6; i++) state = dispatch(state, { type: 'BEAT', beat: i % 3 });
    const { state: playing, effects } = dispatchWithEffects(state, { type: 'START' });
    expect(playing.preview).toBeNull();
    expect(playing.totalBeatsPlayed).toBe(0);
    expect(effectTypes(effects)).toEqual(['ENGINE_CONFIGURE', 'ENGINE_START']);
  });

  it('STOP mid-preview ends it', () => {
    const { state, effects } = dispatchWithEffects(start().state, { type: 'STOP' });
    expect(state.preview).toBeNull();
    expect(effectTypes(effects)).toEqual(['ENGINE_STOP']);
  });

  it('SONG_CHANGED mid-preview stops it; without a preview it still emits nothing', () => {
    let state = start().state;
    state = dispatch(state, { type: 'BEAT', beat: 0 });
    const changed = dispatchWithEffects(state, { type: 'SONG_CHANGED' });
    expect(changed.state.preview).toBeNull();
    expect(changed.state.totalBeatsPlayed).toBe(0);
    expect(effectTypes(changed.effects)).toEqual(['ENGINE_STOP']);
    expect(dispatchWithEffects(createInitialState(), { type: 'SONG_CHANGED' }).effects).toEqual([]);
  });

  it('visualActive: playing, or previewing with the visual output', () => {
    expect(visualActive(createInitialState())).toBe(false);
    expect(visualActive(createInitialState({ isPlaying: true }))).toBe(true);
    expect(visualActive(start().state)).toBe(false);
    expect(visualActive(start(createInitialState(), { ...req, visual: true }).state)).toBe(true);
  });

  it('effectiveVolume is 0 only during an audio-off preview', () => {
    expect(effectiveVolume(createInitialState({ volume: 0.5 }))).toBe(0.5);
    expect(effectiveVolume(start(createInitialState({ volume: 0.5 })).state)).toBe(0.5);
    expect(effectiveVolume(start(createInitialState({ volume: 0.5 }), { ...req, audio: false, visual: true }).state)).toBe(0);
  });

  it('previewDeadlineMs: whole preview plus slack while running, one beat once finished, null when idle', () => {
    expect(previewDeadlineMs(createInitialState())).toBeNull();
    let state = start(createInitialState(), { ...req, bpm: 120, timeSignature: '4/4', measures: 1 }).state;
    expect(previewDeadlineMs(state)).toBe(4 * 500 + PREVIEW_WATCHDOG_SLACK_MS);
    for (let i = 0; i < 4; i++) state = dispatch(state, { type: 'BEAT', beat: i });
    expect(previewDeadlineMs(state)).toBe(500);
  });
});

describe('previewStartForOpen (features plan 2026-09-25)', () => {
  const prefs = { audio: true, visual: false, measures: 2 };

  it('builds the request from the prefs and the song tempo', () => {
    expect(previewStartForOpen({ prefs, tempoBpm: 132, timeSignature: '3/4', isFollowing: false })).toEqual({
      measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4',
    });
  });

  it('is null when measures is 0, both outputs are off, following, or the song has no tempo', () => {
    expect(previewStartForOpen({ prefs: { ...prefs, measures: 0 }, tempoBpm: 132, timeSignature: '3/4', isFollowing: false })).toBeNull();
    expect(previewStartForOpen({ prefs: { ...prefs, audio: false }, tempoBpm: 132, timeSignature: '3/4', isFollowing: false })).toBeNull();
    expect(previewStartForOpen({ prefs, tempoBpm: 132, timeSignature: '3/4', isFollowing: true })).toBeNull();
    expect(previewStartForOpen({ prefs, tempoBpm: null, timeSignature: '3/4', isFollowing: false })).toBeNull();
    expect(previewStartForOpen({ prefs, tempoBpm: 0, timeSignature: '3/4', isFollowing: false })).toBeNull();
  });

  it('passes a missing time signature as null (the metronome keeps its own)', () => {
    expect(previewStartForOpen({ prefs, tempoBpm: 100, timeSignature: undefined, isFollowing: false })?.timeSignature).toBeNull();
  });
});

describe('START with no tempo loaded (#735 item 1: Space on a chart with no tempo)', () => {
  it('runs at the default 120 BPM in 4/4', () => {
    const state = createInitialState();
    expect(state.tempoLoaded).toBe(false);
    const { state: next, effects } = metronomeReducer(state, { type: 'TOGGLE' });
    expect(effects).toContainEqual({ type: 'ENGINE_START' });
    expect(next.isPlaying).toBe(true);
    expect(next.sessionActive).toBe(true);
    expect(DEFAULT_BPM).toBe(120);
    expect(next.bpm).toBe(120);
    expect(next.timeSignature).toBe('4/4');
  });

  it('a song with no tempo in its header loads as 120 in 4/4', () => {
    const loaded = metronomeReducer(createInitialState({ bpm: 90 }), { type: 'LOAD_SONG_TEMPO', bpm: null, timeSig: null, style: null }).state;
    const { state: next } = metronomeReducer(loaded, { type: 'TOGGLE' });
    expect(next.bpm).toBe(120);
    expect(next.timeSignature).toBe('4/4');
  });
});
