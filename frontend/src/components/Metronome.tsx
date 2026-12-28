import { choiceClasses } from '@/components/ui/choiceClasses';
/* eslint-disable react-refresh/only-export-components */
import { createPortal } from 'react-dom';
import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { PiPlayFill, PiPauseFill, PiMinusBold, PiPlusBold, PiXBold, PiCaretUpBold, PiCaretDownBold, PiSpeakerSimpleHighFill, PiSpeakerSimpleXFill } from 'react-icons/pi';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { ToggleSwitch } from './ToggleSwitch';
import { MetronomePreviewSettings } from './MetronomePreviewSettings';
import { METRONOME_PANEL_COPY as COPY } from './metronomeCopy';
import {
  SHOW_MORE_REMEMBERED,
  SHOW_MORE_SETTING,
  initialShowMore,
  metronomePanelLayout,
  timeSignatureControl,
  type MetronomePanelLayout,
  type TimeSignatureControl,
} from './metronomePanelLogic';
import { PANEL_BTN, PANEL_CHOICE, PANEL_ICON_BTN, PANEL_LABEL, PANEL_SWITCH_ROW } from './metronomePanelClasses';
import { floatingSurfaceHost, isMetronomeDismissTap, swallowNextClick } from './metronomeDismissLogic';
import {
  MetronomeEngine,
  SOUND_TYPES,
  SUBDIVISION_FEELS,
  VISUAL_INTENSITIES,
  TIME_SIGNATURES,
  type SoundType,
  type SubdivisionFeel,
  type VisualIntensity,
  type TimeSignature,
  type BeatEvent,
  type BeatLevel,
  isDefaultBeatLevels,
} from '@/lib/metronomeEngine';
import {
  metronomeReducer,
  createInitialState,
  beatsPerMeasure as computeBeatsPerMeasure,
  hasUserOverride as computeHasUserOverride,
  isCountingIn as computeIsCountingIn,
  songBeatsPlayed as computeSongBeatsPlayed,
  songMeasure as computeSongMeasure,
  countInBeatsRemaining as computeCountInBeatsRemaining,
  currentCountInBeat as computeCurrentCountInBeat,
  MIN_COUNT_IN_BARS,
  MAX_COUNT_IN_BARS,
  MIN_BPM,
  MAX_BPM,
  visualActive as computeVisualActive,
  effectiveVolume as computeEffectiveVolume,
  previewDeadlineMs,
  type PreviewRequest,
  type MetronomeAction,
  type MetronomeSideEffect,
} from './metronomeReducer';
import {
  METRONOME_CONTROL_COPY,
  bpmFromDrag,
  READOUT_HOLD_MS,
  RULER_WIDTH_PX,
  readoutHoldBegins,
  readoutRulerShown,
  rulerMarks,
  isReadoutTap,
  bpmStepForKey,
  floatingControlSurface,
  type FloatingControlGround,
  type FloatingControlSize,
} from './metronomeControlLogic';

// ---------------------------------------------------------------------------
// localStorage helpers for global settings
// ---------------------------------------------------------------------------

function loadSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`metronome.${key}`);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveSetting(key: string, value: unknown): void {
  try {
    localStorage.setItem(`metronome.${key}`, JSON.stringify(value));
  } catch { /* ignore quota errors */ }
}

// ---------------------------------------------------------------------------
// useMetronome hook — manages engine lifecycle and reactive state
// ---------------------------------------------------------------------------

export interface MetronomeState {
  // Engine-synced state
  isPlaying: boolean;
  currentBeat: number;
  /** #186 A2: total beats played since play started (resets on start/stop) —
   *  drives the barstock red-dot line indicator + auto-scroll. */
  totalBeatsPlayed: number;
  /** Restarted beats counted while playing (the count was realigned to the
   *  bar line). Optional so test doubles that build a full state literal
   *  need not set it. */
  realignments?: number;
  /** Beats elapsed within the song proper, after count-in. */
  songBeatsPlayed: number;
  /** Measure index within the song proper (0 during count-in). */
  songMeasure: number;
  /** True while still within the count-in window. */
  isCountingIn: boolean;
  /** Count-in beats still to click before the song's real beat 1 — 0 once
   *  counted in or when count-in is off; feeds the leader's Groove Sync
   *  broadcast (#260). */
  countInBeatsRemaining: number;
  /** 0-indexed count-in beat that just sounded (0..<countInBars*beatsPerMeasure),
   *  or -1 when not mid-count-in. Drives the count-in dot row (#261). */
  currentCountInBeat: number;
  /** Bars counted in before the song starts. Global setting only — no per-song
   *  override (#261). */
  countInBars: number;
  bpm: number;
  timeSignature: TimeSignature;
  beatsPerMeasure: number;
  soundType: SoundType;
  subdivisionFeel: SubdivisionFeel;
  volume: number;
  visualIntensity: VisualIntensity;
  beatLevels: BeatLevel[];

  // Song info (from props/catalog)
  tempoStyle: string | null;
  catalogBpm: number | null;
  catalogTimeSig: TimeSignature | null;
  hasUserOverride: boolean;
  tempoLoaded: boolean;

  // Session state
  sessionActive: boolean; // true when engine has been started at least once (even if paused)
  /** Features plan 2026-09-25: beat visuals should render: true while
   *  playing, or while a preview with the visual output runs. Viewers feed
   *  this (not isPlaying) to BeatPulseOverlay / BeatIndicatorDots. */
  visualActive: boolean;

  // Controls
  setBpm: (bpm: number) => void;
  adjustBpm: (delta: number) => void;
  setTimeSignature: (ts: TimeSignature) => void;
  setSoundType: (st: SoundType) => void;
  setSubdivisionFeel: (sf: SubdivisionFeel) => void;
  setVolume: (v: number) => void;
  setVisualIntensity: (vi: VisualIntensity) => void;
  /** #261: global count-in length (bars), persisted like sound/volume/visual. */
  setCountInBars: (bars: number) => void;
  /** #200: cycle one beat accent → normal → mute. */
  cycleBeatLevel: (index: number) => void;
  toggle: () => void;
  start: () => void;
  stop: () => void;
  tap: () => void;
  endSession: () => void;
  resetToDefaults: () => void;
  loadSongTempo: (bpm: number | null, timeSig: TimeSignature | null, style: string | null) => void;
  songChanged: () => void;
  /** R-2: push rendition tempo+timeSig into the metronome (called by viewer on open / rendition change). */
  syncFromRendition: (
    tempoBpm: number | null,
    timeSig: TimeSignature | null,
    baseline?: { catalogBpm: number | null; catalogTimeSig: TimeSignature | null },
  ) => void;
  /** Features plan 2026-09-25: start the chart-open preview (no-op while
   *  playing or already previewing). */
  startPreview: (request: PreviewRequest) => void;
}

/** R-2: viewer-side callbacks used to propagate metronome changes into viewer.rendition.
 *  Both are optional — consumers without a rendition (SongwriterView, etc.) simply omit them. */
export interface UseMetronomeOptions {
  /** Called after SET_BPM / ADJUST_BPM / TAP / RESET_TO_DEFAULTS settle (250ms debounce). */
  onBpmChange?: (bpm: number) => void;
  /** Called immediately on SET_TIME_SIGNATURE / RESET_TO_DEFAULTS (discrete user action). */
  onTimeSignatureChange?: (ts: TimeSignature) => void;
}

const BPM_PROPAGATE_DEBOUNCE_MS = 250;

export function useMetronome(options: UseMetronomeOptions = {}): MetronomeState {
  const engineRef = useRef<MetronomeEngine | null>(null);
  const optionsRef = useRef(options);
  // Sync the latest options into the ref outside of render so propagation
  // effects always read fresh callbacks without forcing dispatcher rebuilds.
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);
  const bpmDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // BEAT now goes through the reducer's effects (a preview's last beat emits
  // ENGINE_STOP). getEngine is declared before dispatchAction, so the engine's
  // callback reaches it through this ref, set in an effect below.
  const dispatchRef = useRef<(action: MetronomeAction) => void>(() => {});

  const [state, setState] = useState(() =>
    createInitialState({
      soundType: loadSetting('soundType', 'woodBlock'),
      volume: loadSetting('volume', 0.8),
      visualIntensity: loadSetting('visualIntensity', 'moderate'),
      // #261: default 0 (off) — preserves today's zero-ceremony start for
      // existing users; a global setting, not a per-song one.
      countInBars: loadSetting('countInBars', 0),
    })
  );

  // Ensure engine exists (declared first — used by executeSideEffects)
  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new MetronomeEngine();
      engineRef.current.onBeat = (event: BeatEvent) => {
        dispatchRef.current({ type: 'BEAT', beat: event.beat, restarted: event.restarted === true });
      };
    }
    return engineRef.current;
  }, []);

  // Execute side effects produced by the reducer
  const executeSideEffects = useCallback((effects: MetronomeSideEffect[]) => {
    for (const effect of effects) {
      switch (effect.type) {
        case 'SAVE_LOCAL_SETTING':
          saveSetting(effect.key, effect.value);
          break;
        case 'ENGINE_START': {
          const engine = getEngine();
          engine.start();
          break;
        }
        case 'ENGINE_STOP':
          engineRef.current?.stop();
          break;
        case 'ENGINE_CONFIGURE': {
          const engine = getEngine();
          engine.bpm = effect.bpm;
          engine.timeSignature = effect.timeSignature;
          engine.beatLevels = effect.beatLevels;
          engine.volume = effect.volume;
          break;
        }
        case 'ENGINE_RESUME':
          engineRef.current?.resume();
          break;
        case 'PROPAGATE_BPM_TO_RENDITION': {
          // Debounce 250ms — slider drags must not flood history.
          const bpm = effect.bpm;
          if (bpmDebounceRef.current) clearTimeout(bpmDebounceRef.current);
          bpmDebounceRef.current = setTimeout(() => {
            optionsRef.current.onBpmChange?.(bpm);
            bpmDebounceRef.current = null;
          }, BPM_PROPAGATE_DEBOUNCE_MS);
          break;
        }
        case 'PROPAGATE_TIME_SIGNATURE_TO_RENDITION':
          // Discrete action — no debounce.
          optionsRef.current.onTimeSignatureChange?.(effect.timeSignature);
          break;
      }
    }
  }, [getEngine]);

  // Dispatch an action through the reducer
  const dispatchAction = useCallback((action: MetronomeAction) => {
    setState(prev => {
      const { state: newState, effects } = metronomeReducer(prev, action);
      if (effects.length > 0) {
        queueMicrotask(() => executeSideEffects(effects));
      }
      return newState;
    });
  }, [executeSideEffects]);

  useEffect(() => {
    dispatchRef.current = dispatchAction;
  }, [dispatchAction]);

  // Preview tail + watchdog (features plan 2026-09-25): one beat after a
  // finished preview, or the whole preview plus slack if beats stop arriving.
  const preview = state.preview;
  const previewDeadline = previewDeadlineMs(state);
  useEffect(() => {
    if (!preview || previewDeadline == null) return;
    const id = setTimeout(() => dispatchAction({ type: 'END_PREVIEW' }), previewDeadline);
    return () => clearTimeout(id);
  }, [preview, previewDeadline, dispatchAction]);

  // Sync engine settings when React state changes. Volume is the effective
  // one: silent during an audio-off preview.
  const engineVolume = computeEffectiveVolume(state);
  useEffect(() => {
    const engine = getEngine();
    engine.bpm = state.bpm;
    engine.timeSignature = state.timeSignature;
    engine.soundType = state.soundType;
    engine.subdivisionFeel = state.subdivisionFeel;
    engine.volume = engineVolume;
    engine.beatLevels = state.beatLevels;
  }, [state.bpm, state.timeSignature, state.soundType, state.subdivisionFeel, engineVolume, state.beatLevels, getEngine]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      if (bpmDebounceRef.current) {
        clearTimeout(bpmDebounceRef.current);
        bpmDebounceRef.current = null;
      }
    };
  }, []);

  // Controls — thin wrappers dispatching actions
  const setBpm = useCallback((value: number) => dispatchAction({ type: 'SET_BPM', bpm: value }), [dispatchAction]);
  const adjustBpm = useCallback((delta: number) => dispatchAction({ type: 'ADJUST_BPM', delta }), [dispatchAction]);
  const setTimeSignature = useCallback((ts: TimeSignature) => dispatchAction({ type: 'SET_TIME_SIGNATURE', timeSignature: ts }), [dispatchAction]);
  const setSoundType = useCallback((st: SoundType) => dispatchAction({ type: 'SET_SOUND_TYPE', soundType: st }), [dispatchAction]);
  const setSubdivisionFeel = useCallback((sf: SubdivisionFeel) => dispatchAction({ type: 'SET_SUBDIVISION_FEEL', subdivisionFeel: sf }), [dispatchAction]);
  const setVolume = useCallback((v: number) => dispatchAction({ type: 'SET_VOLUME', volume: v }), [dispatchAction]);
  const setVisualIntensity = useCallback((vi: VisualIntensity) => dispatchAction({ type: 'SET_VISUAL_INTENSITY', visualIntensity: vi }), [dispatchAction]);
  const setCountInBars = useCallback((bars: number) => dispatchAction({ type: 'SET_COUNT_IN_BARS', countInBars: bars }), [dispatchAction]);
  const cycleBeatLevel = useCallback((index: number) => dispatchAction({ type: 'CYCLE_BEAT_LEVEL', index }), [dispatchAction]);
  const start = useCallback(() => dispatchAction({ type: 'START' }), [dispatchAction]);
  const stop = useCallback(() => dispatchAction({ type: 'STOP' }), [dispatchAction]);
  const toggle = useCallback(() => dispatchAction({ type: 'TOGGLE' }), [dispatchAction]);
  const endSession = useCallback(() => dispatchAction({ type: 'END_SESSION' }), [dispatchAction]);
  const resetToDefaults = useCallback(() => dispatchAction({ type: 'RESET_TO_DEFAULTS' }), [dispatchAction]);

  const tap = useCallback(() => {
    const engine = getEngine();
    engine.tap();
    dispatchAction({ type: 'TAP', detectedBpm: engine.bpm });
  }, [getEngine, dispatchAction]);

  const loadSongTempo = useCallback((newBpm: number | null, timeSig: TimeSignature | null, style: string | null) => {
    dispatchAction({ type: 'LOAD_SONG_TEMPO', bpm: newBpm, timeSig, style });
  }, [dispatchAction]);

  const songChanged = useCallback(() => dispatchAction({ type: 'SONG_CHANGED' }), [dispatchAction]);

  const syncFromRendition = useCallback((
    tempoBpm: number | null,
    timeSig: TimeSignature | null,
    baseline?: { catalogBpm: number | null; catalogTimeSig: TimeSignature | null },
  ) => {
    dispatchAction({
      type: 'SYNC_FROM_RENDITION',
      tempoBpm,
      timeSignature: timeSig,
      ...(baseline ? { catalogBpm: baseline.catalogBpm, catalogTimeSig: baseline.catalogTimeSig } : {}),
    });
  }, [dispatchAction]);

  const startPreview = useCallback((request: PreviewRequest) => {
    dispatchAction({ type: 'START_PREVIEW', ...request });
  }, [dispatchAction]);

  return {
    isPlaying: state.isPlaying,
    currentBeat: state.currentBeat,
    totalBeatsPlayed: state.totalBeatsPlayed,
    realignments: state.realignments,
    songBeatsPlayed: computeSongBeatsPlayed(state),
    songMeasure: computeSongMeasure(state),
    isCountingIn: computeIsCountingIn(state),
    countInBeatsRemaining: computeCountInBeatsRemaining(state),
    currentCountInBeat: computeCurrentCountInBeat(state),
    countInBars: state.countInBars,
    bpm: state.bpm,
    timeSignature: state.timeSignature,
    beatsPerMeasure: computeBeatsPerMeasure(state),
    soundType: state.soundType,
    subdivisionFeel: state.subdivisionFeel,
    volume: state.volume,
    visualIntensity: state.visualIntensity,
    beatLevels: state.beatLevels,
    tempoStyle: state.tempoStyle,
    catalogBpm: state.catalogBpm,
    catalogTimeSig: state.catalogTimeSig,
    hasUserOverride: computeHasUserOverride(state),
    tempoLoaded: state.tempoLoaded,
    sessionActive: state.sessionActive,
    visualActive: computeVisualActive(state),
    setBpm,
    adjustBpm,
    setTimeSignature,
    setSoundType,
    setSubdivisionFeel,
    setVolume,
    setVisualIntensity,
    setCountInBars,
    cycleBeatLevel,
    toggle,
    start,
    stop,
    tap,
    endSession,
    resetToDefaults,
    loadSongTempo,
    songChanged,
    syncFromRendition,
    startPreview,
  };
}

// ---------------------------------------------------------------------------
// The panel's parts: shared by the sheet, the docked column and the modal
// ---------------------------------------------------------------------------

/** A native range input, 44 px tall, with the metronome's ember (a raw colour
 *  kept as written, so it lives in this file's allowance). */
const PANEL_RANGE = 'min-w-0 flex-1 h-11 cursor-pointer accent-[rgb(255,128,0)]';

/** A captioned group of option buttons in a grid. The caption and the grid
 *  share one parent, which names the group. */
function ChoiceGroup({
  label,
  columns,
  children,
  note,
}: {
  label: string;
  /** The grid's column class, written out so Tailwind sees it. */
  columns: 'grid-cols-3' | 'grid-cols-4' | 'grid-cols-5' | 'grid-cols-6';
  children: React.ReactNode;
  /** A line under the options (Count-In's). */
  note?: React.ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className={PANEL_LABEL}>{label}</p>
      <div className={`grid ${columns} gap-1`}>{children}</div>
      {note}
    </div>
  );
}

function OptionGrid<T extends string>({
  options,
  value,
  onChange,
  label,
  columns,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  columns: 'grid-cols-3' | 'grid-cols-4';
}) {
  return (
    <ChoiceGroup label={label} columns={columns}>
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`${PANEL_CHOICE} ${choiceClasses(value === opt.value)}`}
        >
          {opt.label}
        </button>
      ))}
    </ChoiceGroup>
  );
}

function TempoSlider({ state }: { state: MetronomeState }) {
  return (
    <input
      type="range"
      aria-label={COPY.tempoSlider}
      min={MIN_BPM}
      max={MAX_BPM}
      value={state.bpm}
      onChange={(e) => state.setBpm(parseInt(e.target.value, 10))}
      className={PANEL_RANGE}
    />
  );
}

function StepButton({ state, delta, className = '' }: { state: MetronomeState; delta: -1 | 1; className?: string }) {
  return (
    <button
      type="button"
      aria-label={delta < 0 ? COPY.slower : COPY.faster}
      onClick={() => state.adjustBpm(delta)}
      className={`${PANEL_ICON_BTN} ${className}`}
    >
      {delta < 0 ? <PiMinusBold size={18} /> : <PiPlusBold size={18} />}
    </button>
  );
}

function VolumeRow({ state }: { state: MetronomeState }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={COPY.mute} onClick={() => state.setVolume(0)} className={PANEL_ICON_BTN}>
        <PiSpeakerSimpleXFill size={18} />
      </button>
      <input
        type="range"
        aria-label={COPY.volumeSlider}
        min={0}
        max={100}
        value={Math.round(state.volume * 100)}
        onChange={(e) => state.setVolume(parseInt(e.target.value, 10) / 100)}
        className={PANEL_RANGE}
      />
      <button type="button" aria-label={COPY.fullVolume} onClick={() => state.setVolume(1)} className={PANEL_ICON_BTN}>
        <PiSpeakerSimpleHighFill size={18} />
      </button>
    </div>
  );
}

function ResetButton({ state, className = '' }: { state: MetronomeState; className?: string }) {
  return (
    <button type="button" onClick={state.resetToDefaults} className={`${PANEL_BTN} text-sm ${className}`}>
      {COPY.reset}
    </button>
  );
}

/** The fold's button. It names the block it opens; the block itself is always
 *  in the document (`hidden` while folded) so the reference holds. */
function ShowMoreButton({
  open,
  controls,
  onToggle,
  className,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
  className: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={`${PANEL_BTN} gap-2 text-sm font-medium ${className}`}
    >
      {open ? COPY.showLess : COPY.showMore}
      {open ? <PiCaretUpBold size={16} aria-hidden /> : <PiCaretDownBold size={16} aria-hidden />}
    </button>
  );
}

/** The header of the column and of the modal: the song's title, "Metronome"
 *  beneath, Reset while the song's settings are overridden, and the X. It
 *  stays at the top while the body scrolls. The box it sits in has `p-6`. */
function PanelHeader({ state, songTitle, onClose }: { state: MetronomeState; songTitle?: string; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 bg-panel flex justify-between items-start gap-3 -mx-6 -mt-6 px-6 pt-6 pb-3 mb-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold text-ink-strong break-words">{songTitle || COPY.subtitle}</h2>
        {songTitle && <p className="text-sm text-ink-muted mt-1">{COPY.subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">
        {state.hasUserOverride && <ResetButton state={state} />}
        <button
          type="button"
          onClick={onClose}
          aria-label={COPY.close}
          className="h-11 w-11 shrink-0 -mr-2.5 flex items-center justify-center text-ink-muted hover:text-ink-strong transition-colors"
        >
          <PiXBold size={24} />
        </button>
      </div>
    </div>
  );
}

/** The round Play or Stop of the pill and of the sheet: the same green and
 *  grey, written once. */
const PLAY_ROUND = {
  stopped: 'bg-[rgb(51,179,77)] text-on-accent',
  playing: 'bg-[rgb(140,140,140)] text-on-accent',
} as const;

/** The sheet's tempo number: a slider like the pill's readout (`TempoReadout`). */
const SHEET_READOUT =
  'h-11 min-w-16 flex items-center justify-center text-3xl font-light text-ink-strong tabular-nums leading-none select-none touch-none cursor-ew-resize';

/** The time signature: a native menu where room is short (the sheet), the
 *  twelve buttons elsewhere (`timeSignatureControl`). */
function TimeSignatureField({ state, control }: { state: MetronomeState; control: TimeSignatureControl }) {
  if (control === 'menu') {
    return (
      <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-ink-muted uppercase tracking-wide">
        <span className="shrink-0">{COPY.timeSignature}</span>
        <select
          aria-label={COPY.timeSignature}
          value={state.timeSignature}
          onChange={(e) => state.setTimeSignature(e.target.value as TimeSignature)}
          className="min-h-11 px-2 bg-surface border-2 border-line text-ink-strong text-sm rounded-none normal-case"
        >
          {TIME_SIGNATURES.map(ts => (
            <option key={ts} value={ts}>{ts}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <ChoiceGroup label={COPY.timeSignature} columns="grid-cols-6">
      {TIME_SIGNATURES.map(ts => (
        <button
          key={ts}
          type="button"
          aria-pressed={state.timeSignature === ts}
          onClick={() => state.setTimeSignature(ts)}
          className={`${PANEL_CHOICE} ${choiceClasses(state.timeSignature === ts)}`}
        >
          {ts}
        </button>
      ))}
    </ChoiceGroup>
  );
}

interface EverydayProps {
  state: MetronomeState;
  timeSignature: TimeSignatureControl;
  showMore: boolean;
  advancedId: string;
  onToggleMore: () => void;
}

/** The sheet's everyday rows under its grab bar. Row one: Play or Stop, −, the
 *  tempo, +, Tap and the X. Row two: the tempo slider, with the song's default
 *  and Reset beside it when they apply. Then the volume row, and the time
 *  signature with "Show more"; from 640 px those two share a line. No header:
 *  the chart above the sheet names the song. */
function SheetEveryday({
  state,
  timeSignature,
  showMore,
  advancedId,
  onToggleMore,
  onClose,
}: EverydayProps & { onClose: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={state.toggle}
          aria-label={state.isPlaying ? COPY.stop : COPY.play}
          className={`h-11 w-11 shrink-0 flex items-center justify-center rounded-full transition-colors ${
            state.isPlaying ? PLAY_ROUND.playing : PLAY_ROUND.stopped
          }`}
        >
          {state.isPlaying ? <PiPauseFill size={20} /> : <PiPlayFill size={20} />}
        </button>
        <StepButton state={state} delta={-1} className="ml-1" />
        {/* The number slides like the pill's; a tap on it does nothing. The
            pill is not drawn while the sheet is, so its name stays unique. */}
        <TempoReadout state={state} className={SHEET_READOUT} />
        <StepButton state={state} delta={1} />
        <button type="button" onClick={state.tap} className={`${PANEL_BTN} ml-1 font-medium`}>
          {COPY.tap}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={COPY.close}
          className="h-11 w-11 shrink-0 ml-auto -mr-2 flex items-center justify-center text-ink-muted hover:text-ink-strong transition-colors"
        >
          <PiXBold size={22} />
        </button>
      </div>

      <div className="flex items-center gap-3">
        <TempoSlider state={state} />
        {/* #201: the current tempo and the song's default show together */}
        {state.catalogBpm != null && state.bpm !== state.catalogBpm && (
          <span className="shrink-0 text-xs text-ink-muted tabular-nums">{COPY.songDefault(state.catalogBpm)}</span>
        )}
        {state.hasUserOverride && <ResetButton state={state} className="shrink-0" />}
      </div>

      <div className="space-y-2 sm:flex sm:items-center sm:gap-4 sm:space-y-0">
        <div className="sm:min-w-0 sm:flex-1">
          <VolumeRow state={state} />
        </div>
        <div className="flex items-center gap-2">
          <TimeSignatureField state={state} control={timeSignature} />
          <ShowMoreButton open={showMore} controls={advancedId} onToggle={onToggleMore} className="shrink-0" />
        </div>
      </div>
    </div>
  );
}

/** The everyday controls of the column and the modal, in `EVERYDAY_SECTIONS`
 *  order, then the fold's button. The number is plain text here: the slider
 *  and − and + are beside it. */
function ColumnEveryday({ state, timeSignature, showMore, advancedId, onToggleMore }: EverydayProps) {
  return (
    <div className="space-y-4 pt-3">
      <div className="flex items-center justify-center gap-5">
        <StepButton state={state} delta={-1} />
        <div className="min-w-[7rem] text-center">
          <span className="block text-5xl leading-tight font-light text-ink-strong tabular-nums">{state.bpm}</span>
          {/* #201: the current tempo and the song's default show together */}
          <p className="text-xs text-ink-muted mt-1">
            {COPY.bpm}
            {state.catalogBpm != null && state.bpm !== state.catalogBpm && (
              <>
                {COPY.songDefaultJoin}
                <span className="tabular-nums">{COPY.songDefault(state.catalogBpm)}</span>
              </>
            )}
          </p>
        </div>
        <StepButton state={state} delta={1} />
      </div>

      <div className="flex">
        <TempoSlider state={state} />
      </div>

      <div className="flex items-stretch gap-3">
        <button
          type="button"
          onClick={state.toggle}
          className={`flex-1 min-h-12 flex items-center justify-center gap-2 rounded-none font-medium transition-colors ${
            state.isPlaying
              ? 'bg-[rgb(140,140,140)]/70 text-on-accent'
              : 'bg-[rgb(51,179,77)]/70 text-on-accent'
          }`}
        >
          {state.isPlaying ? <PiPauseFill size={18} aria-hidden /> : <PiPlayFill size={18} aria-hidden />}
          {state.isPlaying ? COPY.stop : COPY.play}
        </button>
        <button type="button" onClick={state.tap} className={`${PANEL_BTN} w-24 font-medium`}>
          {COPY.tap}
        </button>
      </div>

      <VolumeRow state={state} />

      <TimeSignatureField state={state} control={timeSignature} />

      <ShowMoreButton open={showMore} controls={advancedId} onToggle={onToggleMore} className="w-full" />
    </div>
  );
}

/** Everything behind "Show more", in `ADVANCED_SECTIONS` order, the same in
 *  all three layouts. */
function AdvancedSettings({ state, previewSettings }: { state: MetronomeState; previewSettings: boolean }) {
  const { metronomeAutoStart, setMetronomeAutoStart } = useUserProfile();
  const countInOptions = Array.from({ length: MAX_COUNT_IN_BARS - MIN_COUNT_IN_BARS + 1 }, (_, i) => MIN_COUNT_IN_BARS + i);
  return (
    <>
      <OptionGrid options={SUBDIVISION_FEELS} value={state.subdivisionFeel} onChange={state.setSubdivisionFeel} label={COPY.feel} columns="grid-cols-3" />
      <OptionGrid options={SOUND_TYPES} value={state.soundType} onChange={state.setSoundType} label={COPY.sound} columns="grid-cols-3" />
      <OptionGrid options={VISUAL_INTENSITIES} value={state.visualIntensity} onChange={state.setVisualIntensity} label={COPY.visual} columns="grid-cols-4" />

      {/* Count-In (#261): a global setting, not per-song. 0 = off (the song
          starts immediately). */}
      <ChoiceGroup
        label={COPY.countIn}
        columns="grid-cols-5"
        note={
          <p className="text-xs text-ink-muted mt-1">
            {state.countInBars === 0 ? COPY.countInOff : COPY.countInLine(state.countInBars)}
          </p>
        }
      >
        {countInOptions.map(bars => (
          <button
            key={bars}
            type="button"
            aria-pressed={state.countInBars === bars}
            onClick={() => state.setCountInBars(bars)}
            data-testid={`count-in-bars-${bars}`}
            aria-label={COPY.countInBarsName(bars)}
            className={`${PANEL_CHOICE} ${choiceClasses(state.countInBars === bars)}`}
          >
            {bars}
          </button>
        ))}
      </ChoiceGroup>

      {/* Beats (#200): each tap cycles accent → normal → silent; a muted beat
          stays hollow. */}
      <div>
        <p className={PANEL_LABEL}>{COPY.beats}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {state.beatLevels.map((level, i) => {
            const isCurrent = state.isPlaying && i === state.currentBeat;
            const base =
              level === 'accent'
                ? 'bg-[rgb(51,204,77)]/80'
                : level === 'normal'
                  ? 'bg-white/40'
                  : 'border border-white/40 bg-transparent';
            const pulse = isCurrent
              ? level === 'mute'
                ? 'scale-110 border-white/70'
                : 'scale-125 brightness-125'
              : '';
            return (
              <button
                key={i}
                type="button"
                onClick={() => state.cycleBeatLevel(i)}
                aria-label={COPY.beatName(i + 1, level)}
                title={COPY.beatLevel(level)}
                className="w-11 h-11 flex items-center justify-center border-2 border-line"
              >
                <span className={`w-4 h-4 rounded-full transition-all duration-75 ${base} ${pulse}`} />
              </button>
            );
          })}
        </div>
      </div>

      <label className={PANEL_SWITCH_ROW}>
        <ToggleSwitch checked={!!metronomeAutoStart} onChange={setMetronomeAutoStart} />
        <span className="text-sm text-ink">{COPY.autoStart}</span>
      </label>

      {previewSettings && <MetronomePreviewSettings />}
    </>
  );
}

// ---------------------------------------------------------------------------
// MetronomeOverlay — the metronome panel
// ---------------------------------------------------------------------------

interface MetronomeOverlayProps {
  state: MetronomeState;
  songTitle?: string;
  /** #223 Phase 1: songID-first per-song-prefs keying. */
  songID?: string | null;
  onClose: () => void;
  variant?: 'chart' | 'editor';
  /** #660: docked in a landscape split — a full-height column on the right
   *  beside the chart, not over it, headed by the song's title. Opaque, no
   *  scrim. It closes by its X, Escape, Play, the viewer's Close, or a tap on
   *  the chart: that tap is the viewer's to catch (`chartTapAction` in
   *  viewerSplitLogic, on the click), not this component's, so the column has
   *  no pointer-down rule of its own. Not docked, a chart viewer's panel is
   *  the bottom sheet, which a pointer-down outside it closes. The chart
   *  viewers decide when to dock; the editor never docks. */
  docked?: boolean;
  /** Show the "Preview on chart open" setting. Only the chart viewers that run
   *  the preview (PDFViewer, BarstockViewer) pass it; the Groove Sync follower
   *  never previews and the SongForge editor does not run it, so both leave it
   *  off. */
  previewSettings?: boolean;
}

/** The outer element and the box of each layout. The column's are the Chart
 *  Options column's; the modal's shell is SongForge's own (a scrim, the bottom
 *  of a phone, right-aligned from 640 px). The sheet is the one opaque surface
 *  over a chart: a recorded exception to the translucent-chrome rule
 *  (docs/decisions.md 2026-12-27). */
const PANEL_SHELL: Record<MetronomePanelLayout, { outer: string; box: string }> = {
  column: {
    outer: 'fixed inset-y-0 right-0 z-[90] flex',
    box: 'bg-panel border-l-2 border-line-strong p-6 w-[420px] max-w-[95vw] h-full overflow-y-auto',
  },
  modal: {
    outer: 'fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:justify-end sm:pr-6 bg-black/20',
    box: 'bg-panel p-6 max-h-[85vh] w-full sm:w-[420px] sm:max-w-[95vw] sm:rounded-xl overflow-y-auto',
  },
  // Opaque, at the bottom edge, no scrim: the chart above it stays live for
  // reading. Full width up to SHEET_MAX_WIDTH_PX, then centred; at most
  // SHEET_MAX_HEIGHT tall, then it scrolls inside. The paddings clear the home
  // indicator and a landscape phone's notch.
  sheet: {
    outer: 'fixed inset-x-0 bottom-0 z-[90] flex justify-center pointer-events-none',
    box: 'pointer-events-auto w-full max-w-[560px] max-h-[85dvh] overflow-y-auto bg-panel border-2 border-b-0 border-line-strong pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]',
  },
};

export function MetronomeOverlay({ state, songTitle, songID, onClose, variant = 'chart', docked = false, previewSettings = false }: MetronomeOverlayProps) {
  const { setSongMetronomeSettings } = useUserProfile();
  const layout = metronomePanelLayout({ variant, docked });

  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  // The fold: read once on mount, written on each change. `loadSetting` and
  // `saveSetting` swallow a failing localStorage.
  const advancedId = useId();
  const [showMore, setShowMore] = useState(() => initialShowMore(loadSetting<unknown>(SHOW_MORE_SETTING, undefined)));
  const toggleShowMore = () => {
    const next = !showMore;
    setShowMore(next);
    if (SHOW_MORE_REMEMBERED) saveSetting(SHOW_MORE_SETTING, next);
  };

  // The sheet: chart controls remain interactive; only a pointer on the chart
  // or outside closes it. Use the note panel's document-listener pattern. The
  // modal closes on its scrim; the docked column's chart tap is the viewer's
  // (`chartTapAction`).
  useEffect(() => {
    if (layout !== 'sheet') return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!isMetronomeDismissTap(event.target)) return;
      // #626: the dismissing tap is spent on the dismissal — its click must not
      // also land on the chart (a Barstock chord line would queue a jump).
      swallowNextClick(document);
      onCloseRef.current();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
    // Keep the listener registered across parent renders: another document
    // listener can close the overflow menu during this very pointer dispatch.
  }, [layout]);

  // Debounced save of per-song settings — only after user changes, not on mount
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasMountedRef = useRef(false);
  const prevSettingsRef = useRef({ bpm: state.bpm, timeSignature: state.timeSignature, subdivisionFeel: state.subdivisionFeel, beatLevelsKey: state.beatLevels.join() });

  useEffect(() => {
    // Skip initial render
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    // Skip if nothing actually changed
    const prev = prevSettingsRef.current;
    const beatLevelsKey = state.beatLevels.join();
    if (prev.bpm === state.bpm && prev.timeSignature === state.timeSignature && prev.subdivisionFeel === state.subdivisionFeel && prev.beatLevelsKey === beatLevelsKey) {
      return;
    }
    prevSettingsRef.current = { bpm: state.bpm, timeSignature: state.timeSignature, subdivisionFeel: state.subdivisionFeel, beatLevelsKey };

    if (!songTitle) return;
    const ref = { songID, title: songTitle };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (state.hasUserOverride) {
        const settings: Record<string, unknown> = {};
        if (state.bpm !== (state.catalogBpm ?? 120)) settings.bpm = state.bpm;
        if (state.timeSignature !== (state.catalogTimeSig ?? '4/4')) settings.timeSignature = state.timeSignature;
        if (state.subdivisionFeel !== 'straight') settings.subdivisionFeel = state.subdivisionFeel;
        if (!isDefaultBeatLevels(state.beatLevels)) settings.beatLevels = state.beatLevels;
        setSongMetronomeSettings(ref, Object.keys(settings).length > 0 ? settings as import('@/types/userProfile').SongMetronomeSettings : null).catch(console.error);
      } else {
        setSongMetronomeSettings(ref, null).catch(console.error);
      }
    }, 1000);
  }, [songTitle, songID, state.bpm, state.timeSignature, state.subdivisionFeel, state.beatLevels, state.hasUserOverride, state.catalogBpm, state.catalogTimeSig, setSongMetronomeSettings]);

  // Three presentations of one body (`metronomePanelLayout`). Sheet: an
  // opaque sheet at the bottom edge of a phone, a portrait tablet, a landscape
  // viewport under 1000 px and the Groove Sync follower; no scrim, no header,
  // closed by a pointer-down outside it. Column (#660): an opaque full-height
  // column on the right, the chart beside it, headed by the song's title.
  // Modal (SongForge): the column's header and body in a box over a scrim, on
  // paper. All three share the fold and the settings behind it.
  const shell = PANEL_SHELL[layout];
  const isSheet = layout === 'sheet';
  const everyday = {
    state,
    timeSignature: timeSignatureControl(layout),
    showMore,
    advancedId,
    onToggleMore: toggleShowMore,
  };

  return createPortal(
    <div
      data-metronome-overlay
      data-docked={layout === 'column' ? 'true' : undefined}
      role={layout === 'column' ? 'complementary' : undefined}
      aria-label={layout === 'column' ? COPY.panelName : undefined}
      data-ground={layout === 'modal' ? 'paper' : 'studio'}
      className={shell.outer}
      onClick={(e) => { if (layout === 'modal' && e.target === e.currentTarget) onClose(); }}
    >
      <div
        data-metronome-panel
        role={isSheet ? 'group' : undefined}
        aria-label={isSheet ? COPY.panelName : undefined}
        className={shell.box}
        onClick={(e) => e.stopPropagation()}
      >
        {isSheet ? (
          <>
            {/* The grab bar is drawn only: nothing drags or swipes the sheet. */}
            <div aria-hidden="true" className="flex justify-center py-2">
              <span className="h-1 w-10 rounded-full bg-line-strong" />
            </div>
            <SheetEveryday {...everyday} onClose={onClose} />
          </>
        ) : (
          <>
            <PanelHeader state={state} songTitle={songTitle} onClose={onClose} />
            <ColumnEveryday {...everyday} />
          </>
        )}
        {/* The settings behind the fold. Their contents mount only when open. */}
        <div id={advancedId} hidden={!showMore} className="space-y-4 pt-4">
          {showMore && <AdvancedSettings state={state} previewSettings={previewSettings} />}
        </div>
      </div>
    </div>,
    // Fullscreen promotes the viewer into the browser top layer; a body
    // sibling would disappear behind it. Otherwise escape its z-50 context
    // so this modal (90) sits above the body-level note panel (80).
    floatingSurfaceHost(document)
  );
}

// ---------------------------------------------------------------------------
// MetronomeFloatingControl — the pill on the chart while the panel is closed
// ---------------------------------------------------------------------------

interface FloatingControlProps {
  state: MetronomeState;
  onExpand: () => void;
  /** What the control floats over (#710 ruling 2): decides its wash and ink.
   *  See `floatingControlSurface` in metronomeControlLogic.ts. */
  ground: FloatingControlGround;
  /** `large` on a big landscape screen (`floatingControlSize`): 56px buttons
   *  and 26px type. Default `regular`: the phone dock, SongForge's editor and
   *  every smaller viewport pass nothing. */
  size?: FloatingControlSize;
  /** Where the scrub ruler rises while the tempo number is held or slid.
   *  Default `above`; the Groove Sync follower's pill is in its header at the
   *  top of the screen and passes `below`. */
  rulerPlacement?: RulerPlacement;
}

export type RulerPlacement = 'above' | 'below';

/** A 40px round button: the key chip's inner height (#710 ruling 1), so the
 *  pill stays inside the band the paged viewer reserves under a page. The
 *  large size is 56px, about 1.4 times. */
const CONTROL_BUTTON: Record<FloatingControlSize, string> = {
  regular: 'h-10 w-10 flex items-center justify-center rounded-full transition-colors',
  large: 'h-14 w-14 flex items-center justify-center rounded-full transition-colors',
};
/** The icons scale with the buttons. */
const CONTROL_ICON_PX: Record<FloatingControlSize, { main: number; small: number }> = {
  regular: { main: 18, small: 16 },
  large: { main: 26, small: 22 },
};

/** Readout: the key chip's 19px tabular type, as tall as the buttons. A
 *  slider for the keyboard and a drag surface for the pointer (ruling 3);
 *  `touch-none` so a finger drag is ours and not the page's scroll,
 *  `select-none` so a mouse drag selects no text. */
const READOUT: Record<FloatingControlSize, string> = {
  regular: 'h-10 min-w-10 px-1 flex items-center justify-center rounded-full text-ink-strong text-[19px] font-bold tabular-nums leading-none select-none touch-none cursor-ew-resize',
  large: 'h-14 min-w-14 px-1 flex items-center justify-center rounded-full text-ink-strong text-[26px] font-bold tabular-nums leading-none select-none touch-none cursor-ew-resize',
};
/** The beat dots, a little larger beside the large buttons. */
const BEAT_DOT: Record<FloatingControlSize, string> = { regular: 'w-1.5 h-1.5', large: 'w-2 h-2' };

/** The metronome's ember: the pill's sounding beat dot and the ruler's centre
 *  mark. Written once (the raw-colour guard counts each use). */
const EMBER_FILL = 'bg-[rgb(255,128,0)]';

const NO_TOUCH_CALLOUT: React.CSSProperties = { WebkitTouchCallout: 'none' };

interface ReadoutDrag {
  pointerId: number;
  startX: number;
  startY: number;
  startBpm: number;
  /** The last tempo this drag sent, so a move that lands on the same whole
   *  step sends nothing (the hook's debounce then writes once per settle). */
  lastBpm: number;
  /** Where the pointer last was: what the hold timer measures the slop from. */
  lastX: number;
  lastY: number;
  /** The tempo changed at some point in this press (it may have come back). */
  changed: boolean;
  /** The press became a hold (`readoutHoldBegins`): it is not a tap. */
  held: boolean;
}

/** The scrub ruler's box: translucent and on screen only while the pointer is
 *  down, so inside the translucent-chrome rule. Anchored to the pill's root
 *  (`relative`), right edges aligned, 8px clear, so the pill does not move. */
const RULER_BOX =
  'absolute right-0 z-10 pointer-events-none viewer-floating-ink-light bg-black/60 backdrop-blur-md rounded-xl px-3 py-2';
const RULER_PLACEMENT: Record<RulerPlacement, string> = { above: 'bottom-full mb-2', below: 'top-full mt-2' };
const RULER_NUMBER: Record<FloatingControlSize, string> = { regular: 'text-4xl', large: 'text-5xl' };

/**
 * The scrub ruler (P2): the tempo enlarged, "slower" and "faster" at the ends,
 * and a scale that moves under a fixed centre mark by the pointer's travel
 * (`rulerMarks`). Hidden from assistive tech: the readout is a slider and
 * already reports its value.
 */
function TempoRuler({ bpm, placement, size }: { bpm: number; placement: RulerPlacement; size: FloatingControlSize }) {
  const marks = rulerMarks(bpm);
  const scale = { width: RULER_WIDTH_PX };
  return (
    <div data-metronome-ruler aria-hidden="true" className={`${RULER_BOX} ${RULER_PLACEMENT[placement]}`}>
      <div className="flex items-end justify-between text-xs text-ink-muted" style={scale}>
        <span>‹ {COPY.rulerSlower}</span>
        <span
          data-metronome-ruler-bpm
          className={`${RULER_NUMBER[size]} font-bold text-ink-strong tabular-nums leading-none`}
        >
          {bpm}
        </span>
        <span>{COPY.rulerFaster} ›</span>
      </div>
      <div className="relative mt-2 h-5 text-ink-muted" style={scale}>
        {marks.map((mark) => (
          <span
            key={mark.bpm}
            className={`absolute bottom-0 w-px -translate-x-1/2 bg-current ${mark.major ? 'h-full' : 'h-2.5'}`}
            style={{ left: mark.x }}
          />
        ))}
        <span className={`absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 ${EMBER_FILL}`} />
      </div>
      <div className="relative h-4 text-[11px] text-ink-muted tabular-nums" style={scale}>
        {marks
          .filter((mark) => mark.major)
          .map((mark) => (
            <span key={mark.bpm} className="absolute top-0 -translate-x-1/2" style={{ left: mark.x }}>
              {mark.label}
            </span>
          ))}
      </div>
    </div>
  );
}

/**
 * The tempo number as a slider: the pill's readout and the sheet's number.
 *
 * It sets the tempo by a horizontal drag (1 BPM per `BPM_DRAG_PX_PER_STEP` px
 * from the pointer-down point, vertical travel ignored, under one step is a
 * tap) through `setBpm` on every move: the hook's 250 ms write-back debounce
 * keeps the rendition from flooding history. With focus, ArrowLeft/ArrowRight
 * step by 1 and Shift+Arrow by 10 through `adjustBpm`; those keys stop here so
 * the viewer's router does not also turn a page. Space is left to the router
 * (it toggles the metronome). A pointer interaction ends with the readout
 * blurred, so after a drag the arrows are the viewer's again.
 *
 * `onTap` is what a tap does: the pill opens the panel. The sheet passes none,
 * so a tap on its number does nothing.
 *
 * `ruler` is the pill's alone (the sheet passes none and raises nothing): a
 * press held still for `READOUT_HOLD_MS` raises the scrub ruler, and so does
 * the first tempo change of a slide; release or cancel lowers it. A hold is
 * never a tap. The ruler is drawn as a sibling of the slider, positioned
 * against the pill's root. `className` carries the size and type;
 * it must include `select-none touch-none` (a finger drag is ours, not the
 * page's scroll, and a mouse drag selects no text).
 */
function TempoReadout({
  state,
  className,
  onTap,
  ruler,
}: {
  state: MetronomeState;
  className: string;
  onTap?: () => void;
  ruler?: { placement: RulerPlacement; size: FloatingControlSize };
}) {
  const dragRef = useRef<ReadoutDrag | null>(null);
  /** The hold timer of the press in flight; cleared on up, cancel and unmount. */
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The press in flight, for the ruler; null at rest. */
  const [press, setPress] = useState<{ held: boolean; bpmChanged: boolean } | null>(null);
  const hasRuler = ruler !== undefined;
  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
  };
  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current);
    },
    [],
  );
  /** Set at pointer-up when the press was a tap; the click that follows reads
   *  and clears it. Opening the panel from pointer-up would unmount the pill
   *  before the browser sends that click, and on a touch screen the click
   *  would then land on whatever is under the finger. */
  const tapRef = useRef(false);
  const { setBpm, adjustBpm } = state;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current) return; // a second finger does not restart the drag
    tapRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startBpm: state.bpm,
      lastBpm: state.bpm,
      lastX: e.clientX,
      lastY: e.clientY,
      changed: false,
      held: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!hasRuler) return;
    setPress({ held: false, bpmChanged: false });
    clearHoldTimer();
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      const drag = dragRef.current;
      if (!drag) return;
      if (!readoutHoldBegins(READOUT_HOLD_MS, drag.lastX - drag.startX, drag.lastY - drag.startY, drag.changed)) return;
      drag.held = true;
      setPress({ held: true, bpmChanged: false });
    }, READOUT_HOLD_MS);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    const next = bpmFromDrag(drag.startBpm, e.clientX - drag.startX);
    if (next === drag.lastBpm) return;
    drag.lastBpm = next;
    if (!drag.changed) {
      drag.changed = true;
      if (hasRuler) setPress({ held: drag.held, bpmChanged: true });
    }
    setBpm(next);
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const isUp = e.type === 'pointerup';
    dragRef.current = null;
    clearHoldTimer();
    setPress(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // A cancelled pointer may no longer be active; the capture is gone either way.
    }
    // A pointer-down focused the readout (it is tabbable). Left there, the
    // next ArrowRight would nudge the tempo instead of turning the page, with
    // nothing to show why; so a pointer interaction gives focus back. A Tab
    // arrival never comes through here, so keyboard focus is untouched.
    e.currentTarget.blur();
    // A tap acts from the click that follows (onClick). A cancelled pointer,
    // a drag (even one slid back to where it began) and a hold never mark a tap.
    tapRef.current =
      isUp && isReadoutTap(e.clientX - drag.startX, e.clientY - drag.startY, drag.changed, drag.held);
  };
  const onClick = () => {
    if (!tapRef.current) return;
    tapRef.current = false;
    onTap?.();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = bpmStepForKey(e.key, e.shiftKey);
    if (step === null) return;
    e.preventDefault();
    e.stopPropagation();
    adjustBpm(step);
  };

  // A long press on a touch screen must not raise the system's menu or callout
  // on the number.
  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => e.preventDefault();

  return (
    <>
    <div
      role="slider"
      tabIndex={0}
      aria-label={METRONOME_CONTROL_COPY.readout(state.bpm)}
      aria-valuemin={MIN_BPM}
      aria-valuemax={MAX_BPM}
      aria-valuenow={state.bpm}
      aria-orientation="horizontal"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      style={NO_TOUCH_CALLOUT}
      className={className}
    >
      {state.bpm}
    </div>
    {ruler && press && readoutRulerShown(press) && (
      <TempoRuler bpm={state.bpm} placement={ruler.placement} size={ruler.size} />
    )}
    </>
  );
}

/**
 * The control that stays on the chart while a metronome session is live and
 * its panel is closed: Play/Pause, the tempo readout, the beat dots while
 * playing, the caret that opens the panel and, while stopped, the X that ends
 * the session. Both chart viewers, SongForge and the Groove Sync follower
 * render it; each says what it floats over. It renders nothing without a
 * session (#710 ruling 6).
 *
 * The readout is `TempoReadout`: a drag or the arrow keys set the tempo, and a
 * tap on it opens the panel.
 */
export function MetronomeFloatingControl({
  state,
  onExpand,
  ground,
  size = 'regular',
  rulerPlacement = 'above',
}: FloatingControlProps) {
  const button = CONTROL_BUTTON[size];
  const icon = CONTROL_ICON_PX[size];

  if (!state.sessionActive) return null;

  return (
    <div data-metronome-floating-control className={`relative ${floatingControlSurface(ground)}`}>
      {/* Play / Pause */}
      <button
        type="button"
        onClick={state.toggle}
        aria-label={state.isPlaying ? METRONOME_CONTROL_COPY.pause : METRONOME_CONTROL_COPY.play}
        className={`${button} ${state.isPlaying ? PLAY_ROUND.playing : PLAY_ROUND.stopped}`}
      >
        {state.isPlaying ? <PiPauseFill size={icon.main} /> : <PiPlayFill size={icon.main} />}
      </button>

      {/* BPM readout: drag or arrow keys to change (#710 ruling 3); a tap
          opens the panel, as the caret does */}
      <TempoReadout
        state={state}
        className={READOUT[size]}
        onTap={onExpand}
        ruler={{ placement: rulerPlacement, size }}
      />

      {/* Beat dots (inline) */}
      {state.isPlaying && (
        <div className="flex gap-0.5 mx-1">
          {Array.from({ length: Math.min(state.beatsPerMeasure, 7) }, (_, i) => (
            <div
              key={i}
              className={`${BEAT_DOT[size]} rounded-full transition-all duration-75 ${
                state.beatLevels[i] === 'mute'
                  ? i === state.currentBeat
                    ? 'border border-white/60 bg-transparent'
                    : 'border border-white/25 bg-transparent'
                  : i === state.currentBeat
                    ? state.beatLevels[i] === 'accent'
                      ? 'bg-[rgb(51,204,77)]'
                      : EMBER_FILL
                    : 'bg-surface-active'
              }`}
            />
          ))}
        </div>
      )}

      {/* Expand: opens the metronome panel */}
      <button
        type="button"
        onClick={onExpand}
        aria-label={METRONOME_CONTROL_COPY.options}
        className={`${button} text-ink-muted hover:text-ink-strong hover:bg-surface-raised`}
      >
        <PiCaretUpBold size={icon.small} />
      </button>

      {/* End session (only when stopped) */}
      {!state.isPlaying && (
        <button
          type="button"
          onClick={state.endSession}
          aria-label={METRONOME_CONTROL_COPY.end}
          className={`${button} text-ink-muted hover:text-ink-strong hover:bg-surface-raised`}
        >
          <PiXBold size={icon.small} />
        </button>
      )}
    </div>
  );
}
