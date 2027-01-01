import type { BeatLevel, SoundType, SubdivisionFeel, VisualIntensity, TimeSignature } from '@/lib/metronomeEngine';
import { BEAT_LEVEL_CYCLE, defaultBeatLevels, isDefaultBeatLevels, normalizeSubdivisionFeel } from '@/lib/metronomeEngine';
import type { MetronomePreviewPrefs, SongMetronomeSettings } from '@/types/userProfile';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface MetronomeState {
  bpm: number;
  timeSignature: TimeSignature;
  soundType: SoundType;
  subdivisionFeel: SubdivisionFeel;
  volume: number;
  visualIntensity: VisualIntensity;
  /** Per-beat accent/normal/mute (#200); length always equals beatsPerMeasure. */
  beatLevels: BeatLevel[];
  isPlaying: boolean;
  currentBeat: number;
  sessionActive: boolean;
  /** Total beats played since the current play started (resets on START/STOP).
   *  #186 A2: drives the barstock red-dot line indicator, ported from the retired iOS app's
   *  MetronomeEngine.totalBeatsPlayed. */
  totalBeatsPlayed: number;
  /** Restarted beats counted while playing (the engine restarted the measure
   *  by itself and the count was realigned to the bar line). A Groove Sync
   *  broadcast trigger; never reset. */
  realignments: number;
  /** Bars counted in before the song starts. Global setting only (#261) —
   *  as in the retired iOS app: no per-song/rendition override exists,
   *  MetronomeStore.loadFromSong re-applies MetronomeSettings.shared.defaultCountInBars
   *  fresh on every song load. Persisted to localStorage like soundType/volume/
   *  visualIntensity (SET_COUNT_IN_BARS below), so SONG_CHANGED/LOAD_SONG_TEMPO
   *  deliberately never touch it. 0 = off, song starts immediately. */
  countInBars: number;

  // Song catalog defaults (set by loadSongTempo)
  catalogBpm: number | null;
  catalogTimeSig: TimeSignature | null;
  tempoStyle: string | null;
  tempoLoaded: boolean;

  /** Features plan 2026-09-25: the metronome preview on chart open. Non-null
   *  while a preview is sounding/flashing. The engine runs but `isPlaying`
   *  stays false: a preview is not a play session (no floating control, no
   *  Groove Sync playhead, no barstock ball). `finished` = its last beat has
   *  sounded and the engine is stopped; the hook clears it one beat later so
   *  the final flash stays visible. */
  preview: MetronomePreview | null;
}

// Computed from state, not stored
export function beatsPerMeasure(state: MetronomeState): number {
  return parseInt(state.timeSignature.split('/')[0], 10);
}

/** The beat count at the start of the bar in progress: where the count goes
 *  back to when the engine restarts the measure mid-play. Never crosses the
 *  count-in, which is a whole number of bars in the same meter. */
export function realignedBeatCount(totalBeatsPlayed: number, beatsPerMeasure: number): number {
  const n = Math.max(beatsPerMeasure, 1);
  return Math.floor(totalBeatsPlayed / n) * n;
}

/** The beat count after the bar length changes mid-play: the bars already
 *  played, counted in the new bar length, with the bar in progress back at
 *  its start. The engine restarts the measure on a time signature change, so
 *  the ball stays on its bar and moves on when the restarted bar ends. The
 *  old count divided by a shorter bar put the ball a bar or more ahead, and
 *  by a longer bar put it back. The count-in is whole bars, so a change
 *  during it keeps the count-in bars already clicked the same way. */
export function beatCountAfterMeterChange(
  totalBeatsPlayed: number,
  oldBeatsPerMeasure: number,
  newBeatsPerMeasure: number,
): number {
  const barsPlayed = Math.floor(totalBeatsPlayed / Math.max(oldBeatsPerMeasure, 1));
  return barsPlayed * Math.max(newBeatsPerMeasure, 1);
}

/** `totalBeatsPlayed` for a state about to take `timeSignature`. Only a play
 *  session is recounted: a preview counts down a fixed number of beats. */
function beatCountForMeter(state: MetronomeState, timeSignature: TimeSignature): number {
  if (!state.isPlaying || timeSignature === state.timeSignature) return state.totalBeatsPlayed;
  return beatCountAfterMeterChange(state.totalBeatsPlayed, beatsPerMeasure(state), beatsOf(timeSignature));
}

/** Total count-in beats configured for the current run. Ported from the retired iOS app's
 *  MetronomeEngine.countInBeats. */
export function countInBeats(state: MetronomeState): number {
  return state.countInBars * beatsPerMeasure(state);
}

/** True while still within the count-in window. Ported from the retired iOS app's
 *  MetronomeEngine.isCountingIn. */
export function isCountingIn(state: MetronomeState): boolean {
  return state.isPlaying && state.totalBeatsPlayed < countInBeats(state);
}

/** Beats elapsed within the song proper (after count-in). Ported from the retired iOS app's
 *  MetronomeEngine.songBeatsPlayed. */
export function songBeatsPlayed(state: MetronomeState): number {
  return Math.max(0, state.totalBeatsPlayed - countInBeats(state));
}

/** Measure index within the song proper (0 during count-in). Ported from the retired iOS app's
 *  MetronomeEngine.songMeasure — drives the barstock ball/auto-scroll. */
export function songMeasure(state: MetronomeState): number {
  return Math.floor(songBeatsPlayed(state) / Math.max(beatsPerMeasure(state), 1));
}

/** Count-in beats still to click before the song's real beat 1 — 0 once
 *  counted in (or immediately, if there's no count-in configured). Feeds the
 *  leader's Groove Sync broadcast (#260): a non-zero value at the moment of
 *  broadcast means originAt should be projected into the future rather than
 *  "now", so followers can render a countdown. */
export function countInBeatsRemaining(state: MetronomeState): number {
  return isCountingIn(state) ? countInBeats(state) - state.totalBeatsPlayed : 0;
}

/** 0-indexed count-in beat that has just sounded (0..<countInBeats), or -1
 *  when not currently mid-count-in. Ported from the retired iOS app's MetronomeEngine.currentCountInBeat
 *  — drives the count-in dot row's illumination (#261). */
export function currentCountInBeat(state: MetronomeState): number {
  const total = countInBeats(state);
  if (!state.isPlaying || state.totalBeatsPlayed <= 0 || state.totalBeatsPlayed > total) return -1;
  return state.totalBeatsPlayed - 1;
}

/** Features plan 2026-09-25. */
export interface MetronomePreview {
  totalBeats: number;
  audio: boolean;
  visual: boolean;
  finished: boolean;
}

export interface PreviewRequest {
  measures: number;
  audio: boolean;
  visual: boolean;
  bpm: number | null;
  timeSignature: TimeSignature | null;
}

/** Beat visuals render while playing, or while a preview with the visual
 *  output runs. Viewers feed this, not isPlaying, to the beat overlays. */
export function visualActive(state: MetronomeState): boolean {
  return state.isPlaying || (state.preview?.visual ?? false);
}

/** The engine's gain: silent during an audio-off preview, else the user's. */
export function effectiveVolume(state: MetronomeState): number {
  return state.preview && !state.preview.audio ? 0 : state.volume;
}

export const PREVIEW_WATCHDOG_SLACK_MS = 1000;

/** When the hook should dispatch END_PREVIEW: one beat after a finished
 *  preview (lets the last flash show), or the whole preview plus slack as a
 *  watchdog (a suspended AudioContext on a cold deep link delivers one beat
 *  and then none). Null when no preview runs. */
export function previewDeadlineMs(state: MetronomeState): number | null {
  if (!state.preview) return null;
  const beatMs = 60000 / state.bpm;
  if (state.preview.finished) return Math.round(beatMs);
  return Math.ceil(state.preview.totalBeats * beatMs) + PREVIEW_WATCHDOG_SLACK_MS;
}

export function hasUserOverride(state: MetronomeState): boolean {
  return (
    state.bpm !== (state.catalogBpm ?? 120) ||
    state.timeSignature !== (state.catalogTimeSig ?? '4/4') ||
    state.subdivisionFeel !== 'straight' ||
    !isDefaultBeatLevels(state.beatLevels)
  );
}

/** Fit a levels array to a new beat count: keep the prefix, pad with 'normal'. */
function resizeBeatLevels(levels: BeatLevel[], beats: number): BeatLevel[] {
  if (levels.length === beats) return levels;
  if (levels.length > beats) return levels.slice(0, beats);
  return [...levels, ...Array.from({ length: beats - levels.length }, () => 'normal' as BeatLevel)];
}

function beatsOf(timeSignature: TimeSignature): number {
  return parseInt(timeSignature.split('/')[0], 10);
}

export const DEFAULT_BPM = 120;
export const MIN_BPM = 20;
export const MAX_BPM = 420;

/** Count-in range (#261) — the same range as the retired iOS app's MetronomeDefaultsRange.countInBars (0...4). */
export const MIN_COUNT_IN_BARS = 0;
export const MAX_COUNT_IN_BARS = 4;

/** Metronome preview on chart open (features plan 2026-09-25). */
export const MIN_PREVIEW_MEASURES = 0;
export const MAX_PREVIEW_MEASURES = 4;
export const DEFAULT_PREVIEW_MEASURES = 2;

/** Both outputs default OFF: measures defaults to 2 as specified, but an
 *  existing user opts in before a chart open makes any click or flash. */
export const DEFAULT_METRONOME_PREVIEW: MetronomePreviewPrefs = {
  audio: false,
  visual: false,
  measures: DEFAULT_PREVIEW_MEASURES,
};

export function clampPreviewMeasures(measures: number): number {
  return Math.max(MIN_PREVIEW_MEASURES, Math.min(MAX_PREVIEW_MEASURES, Math.round(measures)));
}

/** Sparse stored prefs → a full, sane set. Tolerates junk on the wire. */
export function resolveMetronomePreviewPrefs(
  stored: Partial<MetronomePreviewPrefs> | null | undefined,
): MetronomePreviewPrefs {
  const measures = stored?.measures;
  return {
    audio: typeof stored?.audio === 'boolean' ? stored.audio : DEFAULT_METRONOME_PREVIEW.audio,
    visual: typeof stored?.visual === 'boolean' ? stored.visual : DEFAULT_METRONOME_PREVIEW.visual,
    measures: typeof measures === 'number' && Number.isFinite(measures)
      ? clampPreviewMeasures(measures)
      : DEFAULT_PREVIEW_MEASURES,
  };
}

/** The preview to start when a chart opens, or null. Once per song open,
 *  only with a known song tempo, never while following a Groove Sync leader,
 *  never with measures 0 or both outputs off. Deliberately independent of
 *  metronomeAutoStart, which on web changes only what the toolbar button does. */
export function previewStartForOpen(input: {
  prefs: MetronomePreviewPrefs;
  tempoBpm: number | null | undefined;
  timeSignature: string | null | undefined;
  isFollowing: boolean;
}): PreviewRequest | null {
  const measures = clampPreviewMeasures(input.prefs.measures);
  if (measures === 0) return null;
  if (!input.prefs.audio && !input.prefs.visual) return null;
  if (input.isFollowing) return null;
  if (input.tempoBpm == null || !(input.tempoBpm > 0)) return null;
  return {
    measures,
    audio: input.prefs.audio,
    visual: input.prefs.visual,
    bpm: input.tempoBpm,
    timeSignature: (input.timeSignature ?? null) as TimeSignature | null,
  };
}

export function createInitialState(overrides?: Partial<MetronomeState>): MetronomeState {
  const timeSignature = overrides?.timeSignature ?? '4/4';
  return {
    bpm: DEFAULT_BPM,
    timeSignature,
    beatLevels: defaultBeatLevels(beatsOf(timeSignature)),
    soundType: 'woodBlock',
    subdivisionFeel: 'straight',
    volume: 0.8,
    visualIntensity: 'moderate',
    isPlaying: false,
    currentBeat: 0,
    sessionActive: false,
    totalBeatsPlayed: 0,
    realignments: 0,
    countInBars: 0,
    catalogBpm: null,
    catalogTimeSig: null,
    tempoStyle: null,
    tempoLoaded: false,
    preview: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type MetronomeAction =
  | { type: 'SET_BPM'; bpm: number }
  | { type: 'ADJUST_BPM'; delta: number }
  | { type: 'SET_TIME_SIGNATURE'; timeSignature: TimeSignature }
  | { type: 'SET_SOUND_TYPE'; soundType: SoundType }
  | { type: 'SET_SUBDIVISION_FEEL'; subdivisionFeel: SubdivisionFeel }
  /** #200: tap a beat dot — cycle that beat accent → normal → mute. */
  | { type: 'CYCLE_BEAT_LEVEL'; index: number }
  | { type: 'SET_VOLUME'; volume: number }
  | { type: 'SET_VISUAL_INTENSITY'; visualIntensity: VisualIntensity }
  /** #261: global count-in length (bars), persisted like sound/volume/visual. */
  | { type: 'SET_COUNT_IN_BARS'; countInBars: number }
  | { type: 'START' }
  | { type: 'STOP' }
  | { type: 'TOGGLE' }
  | { type: 'TAP'; detectedBpm: number }
  | { type: 'BEAT'; beat: number; restarted?: boolean }
  | { type: 'END_SESSION' }
  | { type: 'RESET_TO_DEFAULTS' }
  | { type: 'SONG_CHANGED' }
  | { type: 'LOAD_SONG_TEMPO'; bpm: number | null; timeSig: TimeSignature | null; style: string | null }
  | { type: 'APPLY_PER_SONG_SETTINGS'; settings: SongMetronomeSettings }
  /** R-2: rendition.tempoBpm/timeSignature pushed into metronome on open or remote change.
   *  Does NOT emit PROPAGATE_* effects (rendition is the source, not the sink). */
  /** Rendition → metronome. `tempoBpm`/`timeSignature` are the live values
   *  (the rendition's); `catalogBpm`/`catalogTimeSig` are the song's defaults
   *  as opened — the Reset baseline. Absent (undefined) baseline fields leave
   *  the current baseline untouched. */
  | { type: 'SYNC_FROM_RENDITION'; tempoBpm: number | null; timeSignature: TimeSignature | null; catalogBpm?: number | null; catalogTimeSig?: TimeSignature | null }
  /** Features plan 2026-09-25: play `measures` bars at the song's tempo, then stop. */
  | ({ type: 'START_PREVIEW' } & PreviewRequest)
  /** Ends a preview (the hook's one-beat tail / watchdog). No-op without one. */
  | { type: 'END_PREVIEW' };

// ---------------------------------------------------------------------------
// Side effects (executed by the hook/context, not the reducer)
// ---------------------------------------------------------------------------

export type MetronomeSideEffect =
  | { type: 'SAVE_LOCAL_SETTING'; key: string; value: unknown }
  | { type: 'ENGINE_START' }
  | { type: 'ENGINE_STOP' }
  /** R-2: BPM change should flow into viewer.rendition.tempoBpm (debounced at the hook). */
  | { type: 'PROPAGATE_BPM_TO_RENDITION'; bpm: number }
  /** R-2: time signature change should flow into viewer.rendition.timeSignature. */
  | { type: 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION'; timeSignature: TimeSignature }
  /** Features plan 2026-09-25: push settings into the engine synchronously,
   *  before an ENGINE_START in the same batch. The hook's settings effect runs
   *  after commit, which can be after the start microtask. */
  | { type: 'ENGINE_CONFIGURE'; bpm: number; timeSignature: TimeSignature; volume: number; beatLevels: BeatLevel[] }
  /** Features plan 2026-09-25: resume a suspended AudioContext without
   *  restarting the scheduler (tap-play hand-off from a preview). */
  | { type: 'ENGINE_RESUME' };

export interface ReducerResult {
  state: MetronomeState;
  effects: MetronomeSideEffect[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function clampBpm(bpm: number): number {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
}

function clampVolume(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clampCountInBars(bars: number): number {
  return Math.max(MIN_COUNT_IN_BARS, Math.min(MAX_COUNT_IN_BARS, Math.round(bars)));
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export function metronomeReducer(state: MetronomeState, action: MetronomeAction): ReducerResult {
  switch (action.type) {
    case 'SET_BPM': {
      const bpm = clampBpm(action.bpm);
      return {
        state: { ...state, bpm },
        effects: [{ type: 'PROPAGATE_BPM_TO_RENDITION', bpm }],
      };
    }

    case 'ADJUST_BPM': {
      const bpm = clampBpm(state.bpm + action.delta);
      return {
        state: { ...state, bpm },
        effects: [{ type: 'PROPAGATE_BPM_TO_RENDITION', bpm }],
      };
    }

    case 'SET_TIME_SIGNATURE':
      return {
        state: {
          ...state,
          timeSignature: action.timeSignature,
          beatLevels: resizeBeatLevels(state.beatLevels, beatsOf(action.timeSignature)),
          totalBeatsPlayed: beatCountForMeter(state, action.timeSignature),
        },
        effects: [{ type: 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION', timeSignature: action.timeSignature }],
      };

    case 'CYCLE_BEAT_LEVEL': {
      if (action.index < 0 || action.index >= state.beatLevels.length) {
        return { state, effects: [] };
      }
      const beatLevels = state.beatLevels.map((level, i) =>
        i === action.index ? BEAT_LEVEL_CYCLE[level] : level,
      );
      return { state: { ...state, beatLevels }, effects: [] };
    }

    case 'SET_SOUND_TYPE':
      return {
        state: { ...state, soundType: action.soundType },
        effects: [{ type: 'SAVE_LOCAL_SETTING', key: 'soundType', value: action.soundType }],
      };

    case 'SET_SUBDIVISION_FEEL':
      return {
        state: { ...state, subdivisionFeel: action.subdivisionFeel },
        effects: [],
      };

    case 'SET_VOLUME': {
      const clamped = clampVolume(action.volume);
      return {
        state: { ...state, volume: clamped },
        effects: [{ type: 'SAVE_LOCAL_SETTING', key: 'volume', value: clamped }],
      };
    }

    case 'SET_VISUAL_INTENSITY':
      return {
        state: { ...state, visualIntensity: action.visualIntensity },
        effects: [{ type: 'SAVE_LOCAL_SETTING', key: 'visualIntensity', value: action.visualIntensity }],
      };

    case 'SET_COUNT_IN_BARS': {
      const countInBars = clampCountInBars(action.countInBars);
      return {
        state: { ...state, countInBars },
        effects: [{ type: 'SAVE_LOCAL_SETTING', key: 'countInBars', value: countInBars }],
      };
    }

    case 'START': {
      const configure: MetronomeSideEffect = {
        type: 'ENGINE_CONFIGURE',
        bpm: state.bpm,
        timeSignature: state.timeSignature,
        volume: state.volume,
        beatLevels: state.beatLevels,
      };
      if (state.preview && !state.preview.finished) {
        // Tap play mid-preview: keep the engine running (no restart, no gap),
        // unmute at once, and count the song from the downbeat of the measure
        // in progress so count-in and the barstock ball stay on the click.
        // ENGINE_RESUME: engine.start() is the only other path that resumes a
        // suspended AudioContext, and it returns early while the engine runs.
        // Without this, a preview on an iPad's still-suspended context would
        // hand off to a silent, stuck "playing" metronome. The watchdog cannot
        // catch that case because the hand-off has already cleared `preview`.
        return {
          state: {
            ...state,
            preview: null,
            isPlaying: true,
            sessionActive: true,
            totalBeatsPlayed: state.totalBeatsPlayed % Math.max(beatsPerMeasure(state), 1),
          },
          effects: [configure, { type: 'ENGINE_RESUME' }],
        };
      }
      return {
        state: { ...state, preview: null, isPlaying: true, sessionActive: true, totalBeatsPlayed: 0 },
        // After a finished preview the engine may still hold the preview's
        // muted gain; configure before starting. Plain START is unchanged.
        effects: state.preview ? [configure, { type: 'ENGINE_START' }] : [{ type: 'ENGINE_START' }],
      };
    }

    case 'STOP':
      return {
        state: { ...state, isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, preview: null },
        effects: [{ type: 'ENGINE_STOP' }],
      };

    case 'TOGGLE':
      if (state.isPlaying) {
        return metronomeReducer(state, { type: 'STOP' });
      }
      return metronomeReducer(state, { type: 'START' });

    case 'TAP': {
      const bpm = clampBpm(action.detectedBpm);
      return {
        state: { ...state, bpm },
        effects: [{ type: 'PROPAGATE_BPM_TO_RENDITION', bpm }],
      };
    }

    case 'BEAT': {
      const base = action.restarted
        ? realignedBeatCount(state.totalBeatsPlayed, beatsPerMeasure(state))
        : state.totalBeatsPlayed;
      const totalBeatsPlayed = base + 1;
      const realignments = action.restarted && state.isPlaying
        ? state.realignments + 1
        : state.realignments;
      const next = { ...state, currentBeat: action.beat, totalBeatsPlayed, realignments };
      if (state.preview && !state.preview.finished && totalBeatsPlayed >= state.preview.totalBeats) {
        // Last preview beat: it has already sounded; stop before the next one
        // is scheduled. The flash stays until the hook's one-beat END_PREVIEW.
        return {
          state: { ...next, preview: { ...state.preview, finished: true } },
          effects: [{ type: 'ENGINE_STOP' }],
        };
      }
      return { state: next, effects: [] };
    }

    case 'END_SESSION': {
      const stopped = metronomeReducer(state, { type: 'STOP' });
      return {
        state: { ...stopped.state, sessionActive: false },
        effects: stopped.effects,
      };
    }

    case 'RESET_TO_DEFAULTS': {
      const bpm = state.catalogBpm ?? DEFAULT_BPM;
      const timeSignature: TimeSignature = state.catalogTimeSig ?? '4/4';
      return {
        state: {
          ...state,
          bpm,
          timeSignature,
          subdivisionFeel: 'straight',
          beatLevels: defaultBeatLevels(beatsOf(timeSignature)),
          totalBeatsPlayed: beatCountForMeter(state, timeSignature),
        },
        effects: [
          { type: 'PROPAGATE_BPM_TO_RENDITION', bpm },
          { type: 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION', timeSignature },
        ],
      };
    }

    case 'SONG_CHANGED': {
      const endingPreview = state.preview !== null;
      return {
        state: {
          ...state,
          catalogBpm: null,
          catalogTimeSig: null,
          tempoStyle: null,
          tempoLoaded: false,
          bpm: DEFAULT_BPM,
          timeSignature: '4/4',
          beatLevels: defaultBeatLevels(4),
          preview: null,
          ...(endingPreview ? { currentBeat: 0, totalBeatsPlayed: 0 } : {}),
        },
        effects: endingPreview ? [{ type: 'ENGINE_STOP' }] : [],
      };
    }

    case 'LOAD_SONG_TEMPO': {
      const timeSignature: TimeSignature = action.timeSig ?? '4/4';
      return {
        state: {
          ...state,
          catalogBpm: action.bpm,
          catalogTimeSig: action.timeSig,
          tempoStyle: action.style,
          tempoLoaded: true,
          bpm: action.bpm ?? DEFAULT_BPM,
          timeSignature,
          beatLevels: defaultBeatLevels(beatsOf(timeSignature)),
          totalBeatsPlayed: beatCountForMeter(state, timeSignature),
        },
        effects: [],
      };
    }

    case 'APPLY_PER_SONG_SETTINGS': {
      const s = action.settings;
      const newState = { ...state };
      if (s.bpm != null) newState.bpm = clampBpm(s.bpm);
      if (s.timeSignature) {
        newState.totalBeatsPlayed = beatCountForMeter(state, s.timeSignature as TimeSignature);
        newState.timeSignature = s.timeSignature as TimeSignature;
      }
      if (s.subdivisionFeel) {
        // Persisted strings may carry legacy spellings (the retired iOS app's "shuffle16", #206)
        // or values from newer clients — never feed an unknown key to the engine.
        const feel = normalizeSubdivisionFeel(s.subdivisionFeel);
        if (feel) newState.subdivisionFeel = feel;
      }
      if (s.beatLevels) {
        // Sanitize persisted strings (unknown values → 'normal') and fit to
        // the beat count that results from this same settings application.
        const sanitized = s.beatLevels.map((raw): BeatLevel =>
          raw === 'accent' || raw === 'mute' ? raw : 'normal',
        );
        newState.beatLevels = resizeBeatLevels(sanitized, beatsOf(newState.timeSignature));
      }
      return { state: newState, effects: [] };
    }

    case 'SYNC_FROM_RENDITION': {
      // Leak 9: the Reset baseline comes only from the explicit catalog
      // fields, never from the rendition values — otherwise every sync after
      // a user tempo change moved the baseline and Reset returned to the last
      // user tempo. The live tempo falls back to the baseline when the
      // rendition has none.
      const catalogBpm = action.catalogBpm !== undefined ? action.catalogBpm : state.catalogBpm;
      const catalogTimeSig = action.catalogTimeSig !== undefined ? action.catalogTimeSig : state.catalogTimeSig;
      const liveBpm = action.tempoBpm ?? action.catalogBpm ?? null;
      const bpm = liveBpm != null ? clampBpm(liveBpm) : state.bpm;
      const timeSignature: TimeSignature = action.timeSignature ?? action.catalogTimeSig ?? state.timeSignature;
      return {
        state: {
          ...state,
          bpm,
          timeSignature,
          beatLevels: resizeBeatLevels(state.beatLevels, beatsOf(timeSignature)),
          totalBeatsPlayed: beatCountForMeter(state, timeSignature),
          catalogBpm,
          catalogTimeSig,
          tempoLoaded: true,
        },
        effects: [],
      };
    }

    case 'START_PREVIEW': {
      const measures = clampPreviewMeasures(action.measures);
      if (measures === 0 || (!action.audio && !action.visual)) return { state, effects: [] };
      if (state.isPlaying || state.preview) return { state, effects: [] };
      const bpm = action.bpm != null ? clampBpm(action.bpm) : state.bpm;
      const timeSignature: TimeSignature = action.timeSignature ?? state.timeSignature;
      const beatLevels = resizeBeatLevels(state.beatLevels, beatsOf(timeSignature));
      const preview: MetronomePreview = {
        totalBeats: measures * beatsOf(timeSignature),
        audio: action.audio,
        visual: action.visual,
        finished: false,
      };
      return {
        state: { ...state, bpm, timeSignature, beatLevels, currentBeat: 0, totalBeatsPlayed: 0, preview },
        effects: [
          {
            type: 'ENGINE_CONFIGURE',
            bpm,
            timeSignature,
            volume: action.audio ? state.volume : 0,
            beatLevels,
          },
          { type: 'ENGINE_START' },
        ],
      };
    }

    case 'END_PREVIEW':
      if (!state.preview) return { state, effects: [] };
      return {
        state: { ...state, preview: null, currentBeat: 0, totalBeatsPlayed: 0 },
        effects: [{ type: 'ENGINE_STOP' }],
      };

    default:
      return { state, effects: [] };
  }
}
