import { choiceClasses } from '@/components/ui/choiceClasses';
/* eslint-disable react-refresh/only-export-components */
import { createPortal } from 'react-dom';
import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { PiPlayFill, PiPauseFill, PiMinusBold, PiPlusBold, PiXBold, PiCaretUpBold, PiSpeakerSimpleHighFill, PiSpeakerSimpleXFill } from 'react-icons/pi';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { ToggleSwitch } from './ToggleSwitch';
import { MetronomePreviewSettings } from './MetronomePreviewSettings';
import { METRONOME_PANEL_COPY as COPY } from './metronomeCopy';
import { SHOW_MORE_REMEMBERED, SHOW_MORE_SETTING, initialShowMore } from './metronomePanelLogic';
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
// Pill selector helper
// ---------------------------------------------------------------------------

function PillRow<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="mb-4">
      <label className="block text-xs text-ink-muted mb-1.5 uppercase tracking-wide">{label}</label>
      <div className="flex flex-wrap gap-1">
        {options.map(opt => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={value === opt.value}
            onClick={() => onChange(opt.value)}
            className={`px-3 py-1.5 text-xs rounded-full border transition-all ${
              choiceClasses(value === opt.value)
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// MetronomeOverlay — the full settings modal
// ---------------------------------------------------------------------------

interface MetronomeOverlayProps {
  state: MetronomeState;
  songTitle?: string;
  /** #223 Phase 1: songID-first per-song-prefs keying. */
  songID?: string | null;
  onClose: () => void;
  variant?: 'chart' | 'editor';
  /** #660: docked in a landscape split — a full-height column on the right
   *  beside the chart, not over it. Opaque (the chart is not under it, so the
   *  translucency rule does not apply), no scrim, and no tap-outside dismissal
   *  (ruling 2): it closes by its own X, Escape or the viewer Close. The chart
   *  viewers decide when (viewerSplitLogic). */
  docked?: boolean;
  /** Show the "Preview on chart open" setting. Only the chart viewers that run
   *  the preview (PDFViewer, BarstockViewer) pass it; the Groove Sync follower
   *  never previews and the SongForge editor does not run it, so both leave it
   *  off. */
  previewSettings?: boolean;
}

export function MetronomeOverlay({ state, songTitle, songID, onClose, variant = 'chart', docked = false, previewSettings = false }: MetronomeOverlayProps) {
  const { metronomeAutoStart, setMetronomeAutoStart, setSongMetronomeSettings } = useUserProfile();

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

  // Chart controls remain interactive; only a pointer on the chart/outside
  // closes this floating panel. Use the note panel's document-listener pattern.
  // A docked panel sits beside the chart, so a tap on the chart is a page turn,
  // never a dismissal.
  useEffect(() => {
    if (variant === 'editor' || docked) return;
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
  }, [variant, docked]);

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

  // Three presentations. Floating (chart): a translucent panel over the chart,
  // right-aligned, no scrim. Docked (#660): the same panel as an opaque
  // full-height column on the right, the chart beside it. Editor: a centred
  // modal over a scrim on paper.
  const overlayClass = docked
    ? 'fixed inset-y-0 right-0 z-[90] flex'
    : `fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:justify-end sm:pr-6 ${variant === 'editor' ? 'bg-black/20' : 'pointer-events-none pt-40'}`;
  const panelClass = docked
    ? 'bg-panel border-l-2 border-line-strong h-full w-[420px] max-w-[95vw] overflow-y-auto'
    : `${variant === 'editor' ? 'bg-panel max-h-[85vh]' : 'viewer-floating-ink-light bg-black/60 backdrop-blur-md pointer-events-auto max-h-[calc(100dvh-10rem)]'} w-full sm:w-[420px] sm:max-w-[95vw] sm:rounded-xl overflow-y-auto`;

  return createPortal(
    <div
      data-metronome-overlay
      data-docked={docked ? 'true' : undefined}
      role={docked ? 'complementary' : undefined}
      aria-label={docked ? 'Metronome' : undefined}
      data-ground={variant === 'editor' ? 'paper' : 'studio'}
      className={overlayClass}
      onClick={(e) => { if (variant === 'editor' && e.target === e.currentTarget) onClose(); }}
    >
      <div
        data-metronome-panel
        className={panelClass}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <div className="flex-1 min-w-0">
            {state.tempoStyle && (
              <p className={`text-sm truncate ${variant === 'editor' ? 'text-accent-ink' : 'text-ink'}`}>{state.tempoStyle}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {state.hasUserOverride && (
              <button
                type="button"
                onClick={state.resetToDefaults}
                className={`text-xs hover:text-ink-strong px-2 py-1 rounded transition-colors ${variant === 'editor' ? 'text-accent-ink' : 'text-ink'}`}
              >
                {COPY.reset}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={COPY.close}
              className="p-1.5 text-ink-muted hover:text-ink-strong rounded-full hover:bg-black/20 transition-colors"
            >
              <PiXBold size={18} />
            </button>
          </div>
        </div>

        <div className="px-5 pb-5">
          {/* Tempo Section */}
          <div className="flex items-center justify-center gap-4 mb-5">
            <button
              type="button"
              aria-label={COPY.slower}
              onClick={() => state.adjustBpm(-1)}
              className={`w-9 h-9 flex items-center justify-center rounded-full bg-black/30 hover:bg-black/50 transition-colors ${variant === 'editor' ? 'text-on-accent' : 'text-ink'}`}
            >
              <PiMinusBold size={16} />
            </button>
            <div className="text-center">
              <span className="text-5xl font-light text-ink-strong tabular-nums drop-shadow-lg">{state.bpm}</span>
              <p className="text-xs text-ink-muted mt-0.5">{COPY.bpm}</p>
              {/* #201: first tap must show current + song default together */}
              {state.catalogBpm != null && state.bpm !== state.catalogBpm && (
                <p className={`text-[11px] mt-0.5 tabular-nums ${variant === 'editor' ? 'text-accent-ink' : 'text-ink-muted'}`}>{COPY.songDefault(state.catalogBpm)}</p>
              )}
            </div>
            <button
              type="button"
              aria-label={COPY.faster}
              onClick={() => state.adjustBpm(1)}
              className={`w-9 h-9 flex items-center justify-center rounded-full bg-black/30 hover:bg-black/50 transition-colors ${variant === 'editor' ? 'text-on-accent' : 'text-ink'}`}
            >
              <PiPlusBold size={16} />
            </button>
          </div>

          {/* BPM Slider */}
          <div className="mb-5">
            <input
              type="range"
              aria-label={COPY.tempoSlider}
              min={MIN_BPM}
              max={MAX_BPM}
              value={state.bpm}
              onChange={(e) => state.setBpm(parseInt(e.target.value, 10))}
              className="w-full h-1.5 bg-black/30 rounded-full appearance-none cursor-pointer accent-[rgb(255,128,0)]"
            />
          </div>

          {/* Transport: Play or Stop, and Tap */}
          <div className="flex items-center gap-3 mb-5">
            {/* Play / Stop */}
            <button
              type="button"
              onClick={state.toggle}
              className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-lg font-medium text-sm transition-colors ${
                state.isPlaying
                  ? 'bg-[rgb(140,140,140)]/70 text-on-accent'
                  : 'bg-[rgb(51,179,77)]/70 text-on-accent'
              }`}
            >
              {state.isPlaying ? <PiPauseFill size={18} /> : <PiPlayFill size={18} />}
              {state.isPlaying ? COPY.stop : COPY.play}
            </button>

            {/* Tap Tempo */}
            <button
              type="button"
              onClick={state.tap}
              className="relative w-16 h-16 flex flex-col items-center justify-center rounded-full border-2 border-line-hover bg-black/20 hover:bg-black/30 transition-colors"
            >
              {/* Concentric circles */}
              <div className="absolute w-14 h-14 rounded-full border border-line" />
              <div className="absolute w-10 h-10 rounded-full border border-white/8" />
              <div className="absolute w-5 h-5 rounded-full bg-surface-raised" />
              <span className="relative text-xs text-ink-hover font-medium mt-auto mb-2.5">{COPY.tap}</span>
            </button>
          </div>

          {/* Volume Row */}
          <div className="flex items-center gap-3 mb-5">
            <button
              type="button"
              aria-label={COPY.mute}
              onClick={() => state.setVolume(0)}
              className="text-ink-muted hover:text-ink-strong transition-colors"
            >
              <PiSpeakerSimpleXFill size={16} />
            </button>
            <input
              type="range"
              aria-label={COPY.volumeSlider}
              min={0}
              max={100}
              value={Math.round(state.volume * 100)}
              onChange={(e) => state.setVolume(parseInt(e.target.value, 10) / 100)}
              className="flex-1 h-1.5 bg-black/30 rounded-full appearance-none cursor-pointer accent-[rgb(255,128,0)]"
            />
            <button
              type="button"
              aria-label={COPY.fullVolume}
              onClick={() => state.setVolume(1)}
              className="text-ink-muted hover:text-ink-strong transition-colors"
            >
              <PiSpeakerSimpleHighFill size={16} />
            </button>
          </div>

          {/* Time Signature */}
          <div className="mb-4">
            <label className="block text-xs text-ink-muted mb-1.5 uppercase tracking-wide">{COPY.timeSignature}</label>
            <div className="flex flex-wrap gap-1">
              {TIME_SIGNATURES.map(ts => (
                <button
                  key={ts}
                  type="button"
                  aria-pressed={state.timeSignature === ts}
                  onClick={() => state.setTimeSignature(ts)}
                  className={`px-2.5 py-1.5 text-xs rounded-full border transition-all ${
                    choiceClasses(state.timeSignature === ts)
                  }`}
                >
                  {ts}
                </button>
              ))}
            </div>
          </div>

          {/* The fold: the everyday controls are above, the settings below
              open with this button (EVERYDAY_SECTIONS, then ADVANCED_SECTIONS,
              in metronomePanelLogic.ts). */}
          <button
            type="button"
            aria-expanded={showMore}
            aria-controls={advancedId}
            onClick={toggleShowMore}
            className="w-full min-h-11 px-3 text-sm rounded-lg border border-line text-ink hover:text-ink-strong transition-colors"
          >
            {showMore ? COPY.showLess : COPY.showMore}
          </button>

          <div id={advancedId} hidden={!showMore} className="mt-4 [&>*:last-child]:mb-0">
            {showMore && (
              <>
              {/* Feel */}
              <PillRow
                options={SUBDIVISION_FEELS}
                value={state.subdivisionFeel}
                onChange={state.setSubdivisionFeel}
                label={COPY.feel}
              />

              {/* Sound */}
              <PillRow
                options={SOUND_TYPES}
                value={state.soundType}
                onChange={state.setSoundType}
                label={COPY.sound}
              />

              {/* Visual Intensity */}
              <PillRow
                options={VISUAL_INTENSITIES}
                value={state.visualIntensity}
                onChange={state.setVisualIntensity}
                label={COPY.visual}
              />

              {/* Count-In (#261) — global setting, not per-song, as in the retired iOS app's
                  MetronomeSettingsView. 0 = off (song starts immediately). */}
              <div className="mb-4">
                <label className="block text-xs text-ink-muted mb-1.5 uppercase tracking-wide">
                  {COPY.countIn}
                </label>
                <div className="flex flex-wrap gap-1 mb-1">
                  {Array.from({ length: MAX_COUNT_IN_BARS - MIN_COUNT_IN_BARS + 1 }, (_, i) => MIN_COUNT_IN_BARS + i).map(bars => (
                    <button
                      key={bars}
                      type="button"
                      aria-pressed={state.countInBars === bars}
                      onClick={() => state.setCountInBars(bars)}
                      data-testid={`count-in-bars-${bars}`}
                      aria-label={COPY.countInBarsName(bars)}
                      className={`px-3 py-1.5 text-xs rounded-full border transition-all ${
                        choiceClasses(state.countInBars === bars)
                      }`}
                    >
                      {bars}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-ink-muted">
                  {state.countInBars === 0
                    ? COPY.countInOff
                    : COPY.countInLine(state.countInBars)}
                </p>
              </div>

              {/* Beats — tappable per-beat accent/normal/mute (#200). Each tap
                  cycles accent → normal → silent; muted beats stay hollow. */}
              <div className="mb-5">
                <label className="block text-xs text-ink-muted mb-1.5 uppercase tracking-wide text-center">
                  {COPY.beats}
                </label>
                <div className="flex justify-center gap-2">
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
                        className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/20 transition-colors"
                      >
                        <span className={`w-4 h-4 rounded-full transition-all duration-75 ${base} ${pulse}`} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Auto-Start Toggle */}
              <label className="flex items-center gap-2.5 mb-5 cursor-pointer select-none">
                <ToggleSwitch
                  checked={!!metronomeAutoStart}
                  onChange={setMetronomeAutoStart}
                  onClass="bg-[rgb(255,128,0)]/70"
                  offClass="bg-black/30"
                />
                <span className="text-sm text-ink">{COPY.autoStart}</span>
              </label>

              {previewSettings && <MetronomePreviewSettings />}
              </>
            )}
          </div>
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
}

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

interface ReadoutDrag {
  pointerId: number;
  startX: number;
  startY: number;
  startBpm: number;
  /** The last tempo this drag sent, so a move that lands on the same whole
   *  step sends nothing (the hook's debounce then writes once per settle). */
  lastBpm: number;
}

/**
 * The control that stays on the chart while a metronome session is live and
 * its panel is closed: Play/Pause, the tempo readout, the beat dots while
 * playing, the caret that opens the panel and, while stopped, the X that ends
 * the session. Both chart viewers, SongForge and the Groove Sync follower
 * render it; each says what it floats over. It renders nothing without a
 * session (#710 ruling 6).
 *
 * The readout sets the tempo by a horizontal drag (1 BPM per
 * `BPM_DRAG_PX_PER_STEP` px from the pointer-down point, vertical travel
 * ignored, under one step is a tap) through `setBpm` on every move: the
 * hook's 250 ms write-back debounce keeps the rendition from flooding
 * history. With focus, ArrowLeft/ArrowRight step by 1 and Shift+Arrow by 10
 * through `adjustBpm`; those keys stop here so the viewer's router does not
 * also turn a page. Space is left to the router (it toggles the metronome).
 * A pointer interaction ends with the readout blurred, so after a drag the
 * arrows are the viewer's again.
 */
export function MetronomeFloatingControl({ state, onExpand, ground, size = 'regular' }: FloatingControlProps) {
  const dragRef = useRef<ReadoutDrag | null>(null);
  /** Set at pointer-up when the press was a tap; the click that follows reads
   *  and clears it. Opening the panel from pointer-up would unmount this
   *  control before the browser sends that click, and on a touch screen the
   *  click would then land on whatever is under the finger. */
  const tapRef = useRef(false);
  const { setBpm, adjustBpm } = state;
  const button = CONTROL_BUTTON[size];
  const icon = CONTROL_ICON_PX[size];

  if (!state.sessionActive) return null;

  const onReadoutPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current) return; // a second finger does not restart the drag
    tapRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startBpm: state.bpm,
      lastBpm: state.bpm,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onReadoutPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = bpmFromDrag(drag.startBpm, e.clientX - drag.startX);
    if (next === drag.lastBpm) return;
    drag.lastBpm = next;
    setBpm(next);
  };
  const endReadoutDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const isUp = e.type === 'pointerup';
    dragRef.current = null;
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
    // A tap on the number opens the panel, as the caret does, but from the
    // click that follows (onReadoutClick). A cancelled pointer and a drag
    // never mark a tap.
    tapRef.current =
      isUp && isReadoutTap(e.clientX - drag.startX, e.clientY - drag.startY, drag.lastBpm !== drag.startBpm);
  };
  const onReadoutClick = () => {
    if (!tapRef.current) return;
    tapRef.current = false;
    onExpand();
  };
  const onReadoutKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = bpmStepForKey(e.key, e.shiftKey);
    if (step === null) return;
    e.preventDefault();
    e.stopPropagation();
    adjustBpm(step);
  };

  return (
    <div data-metronome-floating-control className={floatingControlSurface(ground)}>
      {/* Play / Pause */}
      <button
        type="button"
        onClick={state.toggle}
        aria-label={state.isPlaying ? METRONOME_CONTROL_COPY.pause : METRONOME_CONTROL_COPY.play}
        className={`${button} ${
          state.isPlaying
            ? 'bg-[rgb(140,140,140)] text-on-accent'
            : 'bg-[rgb(51,179,77)] text-on-accent'
        }`}
      >
        {state.isPlaying ? <PiPauseFill size={icon.main} /> : <PiPlayFill size={icon.main} />}
      </button>

      {/* BPM readout: drag or arrow keys to change (#710 ruling 3) */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={METRONOME_CONTROL_COPY.readout(state.bpm)}
        aria-valuemin={MIN_BPM}
        aria-valuemax={MAX_BPM}
        aria-valuenow={state.bpm}
        aria-orientation="horizontal"
        onPointerDown={onReadoutPointerDown}
        onPointerMove={onReadoutPointerMove}
        onPointerUp={endReadoutDrag}
        onPointerCancel={endReadoutDrag}
        onClick={onReadoutClick}
        onKeyDown={onReadoutKeyDown}
        className={READOUT[size]}
      >
        {state.bpm}
      </div>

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
                      : 'bg-[rgb(255,128,0)]'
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
