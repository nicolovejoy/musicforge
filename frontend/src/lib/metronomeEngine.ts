/**
 * MetronomeEngine — Web Audio API metronome ported from the retired iOS app's feature set.
 *
 * Features:
 *   - 5 sound types (Wood Block, Cowbell, Hi-Hat, Click, Silent)
 *   - 5 subdivision feels (Straight, Swing, Triplets, 16ths, Shuffle 16ths)
 *   - Volume control (0–1)
 *   - Tap tempo (last 4 taps, 2-second window)
 *   - Pre-generated AudioBuffers per sound type
 *   - All 12 time signatures
 *   - Downbeat accent
 *   - currentBeat callback for visual sync
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SoundType = 'woodBlock' | 'cowbell' | 'hiHat' | 'click' | 'silent';
export type SubdivisionFeel = 'straight' | 'eighths' | 'swing' | 'triplets' | '16ths' | 'shuffle16ths';
export type VisualIntensity = 'off' | 'subtle' | 'moderate' | 'dramatic';

export const SOUND_TYPES: { value: SoundType; label: string }[] = [
  { value: 'woodBlock', label: 'Wood Block' },
  { value: 'cowbell', label: 'Cowbell' },
  { value: 'hiHat', label: 'Hi-Hat' },
  { value: 'click', label: 'Click' },
  { value: 'silent', label: 'Silent' },
];

export const SUBDIVISION_FEELS: { value: SubdivisionFeel; label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'eighths', label: '8ths' },
  { value: 'swing', label: 'Swing' },
  { value: 'triplets', label: 'Triplets' },
  { value: '16ths', label: '16ths' },
  { value: 'shuffle16ths', label: 'Shuffle 16ths' },
];

export const VISUAL_INTENSITIES: { value: VisualIntensity; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'dramatic', label: 'Dramatic' },
];

/**
 * Parse a persisted subdivision-feel string, tolerating legacy spellings.
 * Retired iOS builds through 58 wrote "shuffle16" while web wrote "shuffle16ths"
 * (#206); an unrecognized value returns null so callers fall back to
 * 'straight' instead of feeding an unknown key to the engine.
 */
export function normalizeSubdivisionFeel(raw: string): SubdivisionFeel | null {
  if (SUBDIVISION_FEELS.some((f) => f.value === raw)) return raw as SubdivisionFeel;
  if (raw === 'shuffle16') return 'shuffle16ths';
  return null;
}

/**
 * Per-beat click level (#200, Tempo-app parity). Cycled per beat in the UI:
 * accent → normal → mute. A muted beat schedules no audio but still fires
 * the beat callback so visuals keep pulsing.
 */
export type BeatLevel = 'accent' | 'normal' | 'mute';

export const BEAT_LEVEL_CYCLE: Record<BeatLevel, BeatLevel> = {
  accent: 'normal',
  normal: 'mute',
  mute: 'accent',
};

/** Today's built-in behavior as an explicit pattern: beat 1 accented, rest normal. */
export function defaultBeatLevels(beats: number): BeatLevel[] {
  return Array.from({ length: beats }, (_, i) => (i === 0 ? 'accent' : 'normal'));
}

export function isDefaultBeatLevels(levels: BeatLevel[]): boolean {
  return levels.every((level, i) => level === (i === 0 ? 'accent' : 'normal'));
}

export const TIME_SIGNATURES = [
  '2/2', '2/4', '3/4', '4/4', '5/4', '6/4',
  '3/8', '5/8', '6/8', '7/8', '9/8', '12/8',
] as const;

export type TimeSignature = (typeof TIME_SIGNATURES)[number];

export interface BeatEvent {
  beat: number;          // 0-indexed beat within measure
  isDownbeat: boolean;
  isSubdivision: boolean; // true for subdivision clicks (not the main beat)
  /** The first beat after the engine restarted the measure by itself mid-play: an interruption, a starved scheduler, a time-signature change. */
  restarted?: boolean;
}

export type BeatCallback = (event: BeatEvent) => void;

// ---------------------------------------------------------------------------
// Subdivision definitions — timing offsets within one beat and volume ratios
// ---------------------------------------------------------------------------

const SUBDIVISIONS: Record<SubdivisionFeel, { offsets: number[]; volumes: number[] }> = {
  straight:      { offsets: [0.0],                       volumes: [1.0] },
  eighths:       { offsets: [0.0, 0.5],                  volumes: [1.0, 0.6] },
  swing:         { offsets: [0.0, 0.667],                volumes: [1.0, 0.6] },
  triplets:      { offsets: [0.0, 0.333, 0.667],         volumes: [1.0, 0.5, 0.5] },
  '16ths':       { offsets: [0.0, 0.25, 0.5, 0.75],     volumes: [1.0, 0.4, 0.6, 0.4] },
  shuffle16ths:  { offsets: [0.0, 0.167, 0.5, 0.667],   volumes: [1.0, 0.4, 0.6, 0.4] },
};

// ---------------------------------------------------------------------------
// Buffer generation helpers
// ---------------------------------------------------------------------------

const SAMPLE_RATE = 44100;

function generateSineBuffer(
  ctx: AudioContext,
  freq: number,
  durationMs: number,
  amplitude: number,
): AudioBuffer {
  const length = Math.ceil((durationMs / 1000) * SAMPLE_RATE);
  const buffer = ctx.createBuffer(1, length, SAMPLE_RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    const envelope = Math.exp(-t * (1000 / durationMs) * 4); // exponential decay
    data[i] = Math.sin(2 * Math.PI * freq * t) * amplitude * envelope;
  }
  return buffer;
}

function generateDualToneBuffer(
  ctx: AudioContext,
  freq1: number,
  freq2: number,
  durationMs: number,
  amplitude: number,
): AudioBuffer {
  const length = Math.ceil((durationMs / 1000) * SAMPLE_RATE);
  const buffer = ctx.createBuffer(1, length, SAMPLE_RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    const envelope = Math.exp(-t * (1000 / durationMs) * 4);
    const sample = (Math.sin(2 * Math.PI * freq1 * t) + Math.sin(2 * Math.PI * freq2 * t)) * 0.5;
    data[i] = sample * amplitude * envelope;
  }
  return buffer;
}

function generateNoiseBuffer(
  ctx: AudioContext,
  durationMs: number,
  amplitude: number,
): AudioBuffer {
  const length = Math.ceil((durationMs / 1000) * SAMPLE_RATE);
  const buffer = ctx.createBuffer(1, length, SAMPLE_RATE);
  const data = buffer.getChannelData(0);

  // Simple bandpass via weighted random + fast decay for hi-hat character
  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    const envelope = Math.exp(-t * (1000 / durationMs) * 6);
    // Filtered noise — blend two octaves of pseudo-random for metallic quality
    data[i] = (Math.random() * 2 - 1) * amplitude * envelope;
  }

  // Apply simple high-pass by subtracting running average (makes it sizzle)
  let avg = 0;
  for (let i = 0; i < length; i++) {
    avg = avg * 0.95 + data[i] * 0.05;
    data[i] -= avg;
  }

  return buffer;
}

function generateSilentBuffer(ctx: AudioContext): AudioBuffer {
  return ctx.createBuffer(1, 1, SAMPLE_RATE);
}

// ---------------------------------------------------------------------------
// Sound buffer sets
// ---------------------------------------------------------------------------

interface BufferSet {
  accent: AudioBuffer;
  regular: AudioBuffer;
}

function generateBufferSet(ctx: AudioContext, soundType: SoundType): BufferSet {
  switch (soundType) {
    case 'woodBlock':
      return {
        accent: generateDualToneBuffer(ctx, 1400, 1800, 80, 0.7),
        regular: generateDualToneBuffer(ctx, 900, 1200, 80, 0.5),
      };
    case 'cowbell':
      return {
        accent: generateDualToneBuffer(ctx, 785, 845, 120, 0.6),
        regular: generateDualToneBuffer(ctx, 540, 587, 120, 0.45),
      };
    case 'hiHat':
      return {
        accent: generateNoiseBuffer(ctx, 60, 0.7),
        regular: generateNoiseBuffer(ctx, 60, 0.5),
      };
    case 'click':
      return {
        accent: generateSineBuffer(ctx, 1760, 50, 0.6),
        regular: generateSineBuffer(ctx, 880, 50, 0.4),
      };
    case 'silent':
      return {
        accent: generateSilentBuffer(ctx),
        regular: generateSilentBuffer(ctx),
      };
  }
}

// ---------------------------------------------------------------------------
// Interruption recovery
// ---------------------------------------------------------------------------

/** While the audio context is not running, the scheduler asks it to resume at most this often. */
export const RESUME_RETRY_MS = 1000;

/** A tick that finds the next beat this far behind the audio clock restarts the measure instead of replaying every missed beat. */
export const LATE_RESYNC_S = 2;

/**
 * True for every context state but `running` and `closed`. iOS Safari reports
 * `interrupted` after a call, Siri, a lock or an app switch; TypeScript's
 * AudioContextState may not list it, so the state is read as a string.
 */
export function contextNeedsResume(state: string): boolean {
  return state !== 'running' && state !== 'closed';
}

// ---------------------------------------------------------------------------
// MetronomeEngine
// ---------------------------------------------------------------------------

export class MetronomeEngine {
  // Audio state
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private buffers: BufferSet | null = null;

  // Scheduler state
  private timerId: number | null = null;
  private nextNoteTime = 0;
  private currentBeatIndex = 0;     // which beat within the measure
  private scheduleAheadTime = 0.1;  // seconds
  private schedulerInterval = 25;   // ms
  private wasNotRunning = false;     // a tick found the context not running
  private lastResumeAt = -Infinity;  // performance.now() of the last resume request
  private restartPending = false;    // the next scheduled beat follows a restart of the measure
  private beatScheduledSinceStart = false; // a beat has been scheduled in this play

  // Settings
  private _bpm = 120;
  private _timeSignature: TimeSignature = '4/4';
  private _soundType: SoundType = 'woodBlock';
  private _subdivisionFeel: SubdivisionFeel = 'straight';
  private _volume = 0.8;
  private _isPlaying = false;
  private _beatLevels: BeatLevel[] = defaultBeatLevels(4);

  // Callbacks
  private _onBeat: BeatCallback | null = null;

  // Tap tempo state
  private tapTimestamps: number[] = [];

  // -----------------------------------------------------------------------
  // Getters / Setters
  // -----------------------------------------------------------------------

  get bpm(): number { return this._bpm; }
  set bpm(value: number) {
    this._bpm = Math.max(20, Math.min(420, Math.round(value)));
  }

  get timeSignature(): TimeSignature { return this._timeSignature; }
  set timeSignature(value: TimeSignature) {
    // No-op on same value: the hook re-assigns every setting when any one
    // changes, and an unconditional reset here restarted the measure on
    // unrelated edits (beat taps, volume) mid-play.
    if (value === this._timeSignature) return;
    this._timeSignature = value;
    // Reset beat position when time sig changes
    this.currentBeatIndex = 0;
    // Not before the first beat of a play (the context still waking): that click is no restart.
    if (this._isPlaying && this.beatScheduledSinceStart) this.restartPending = true;
  }

  get beatsPerMeasure(): number {
    return parseInt(this._timeSignature.split('/')[0], 10);
  }

  get beatNoteValue(): number {
    return parseInt(this._timeSignature.split('/')[1], 10);
  }

  get soundType(): SoundType { return this._soundType; }
  set soundType(value: SoundType) {
    this._soundType = value;
    if (this.ctx) {
      this.buffers = generateBufferSet(this.ctx, value);
    }
  }

  get subdivisionFeel(): SubdivisionFeel { return this._subdivisionFeel; }
  set subdivisionFeel(value: SubdivisionFeel) { this._subdivisionFeel = value; }

  get beatLevels(): BeatLevel[] { return this._beatLevels; }
  set beatLevels(value: BeatLevel[]) { this._beatLevels = value; }

  get volume(): number { return this._volume; }
  set volume(value: number) {
    this._volume = Math.max(0, Math.min(1, value));
    if (this.gainNode) {
      this.gainNode.gain.setValueAtTime(this._volume, this.ctx?.currentTime ?? 0);
    }
  }

  get isPlaying(): boolean { return this._isPlaying; }

  get currentBeat(): number { return this.currentBeatIndex; }

  set onBeat(cb: BeatCallback | null) { this._onBeat = cb; }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.setValueAtTime(this._volume, this.ctx.currentTime);
      this.gainNode.connect(this.ctx.destination);
      this.buffers = generateBufferSet(this.ctx, this._soundType);
    }
    if (contextNeedsResume(this.ctx.state)) {
      this.requestResume(this.ctx);
    }
    return this.ctx;
  }

  /** The one place the context's resume() is called; a rejection is swallowed. */
  private requestResume(ctx: AudioContext): void {
    this.lastResumeAt = performance.now();
    Promise.resolve(ctx.resume()).catch(() => {});
  }

  start(): void {
    if (this._isPlaying) return;

    const ctx = this.ensureContext();
    this._isPlaying = true;
    this.currentBeatIndex = 0;
    this.restartPending = false;
    this.beatScheduledSinceStart = false;
    this.nextNoteTime = ctx.currentTime;
    this.startScheduler();
  }

  /** Features plan 2026-09-25: resume an AudioContext that is neither running
   *  nor closed (iOS Safari keeps it suspended until a gesture, and reports
   *  `interrupted` after a call, Siri, a lock or an app switch) without
   *  touching the scheduler or the measure. For the tap-play hand-off from a
   *  preview, where start() returns early because the engine is already
   *  running. Call it from the user's tap. No-op before the first start(). */
  resume(): void {
    if (this.ctx && contextNeedsResume(this.ctx.state)) {
      this.requestResume(this.ctx);
    }
  }

  stop(): void {
    if (!this._isPlaying) return;

    this._isPlaying = false;
    this.stopScheduler();
    this.currentBeatIndex = 0;
    this.restartPending = false;
    this.wasNotRunning = false;
    this.lastResumeAt = -Infinity;
  }

  toggle(): void {
    if (this._isPlaying) this.stop();
    else this.start();
  }

  destroy(): void {
    this.stop();
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
      this.gainNode = null;
      this.buffers = null;
    }
    this.restartPending = false;
    this.wasNotRunning = false;
    this.lastResumeAt = -Infinity;
  }

  // -----------------------------------------------------------------------
  // Tap Tempo
  // -----------------------------------------------------------------------

  tap(): void {
    const now = performance.now();

    // Remove taps older than 2 seconds
    this.tapTimestamps = this.tapTimestamps.filter(t => now - t < 2000);
    this.tapTimestamps.push(now);

    if (this.tapTimestamps.length >= 2) {
      // Average the intervals between taps
      let totalInterval = 0;
      for (let i = 1; i < this.tapTimestamps.length; i++) {
        totalInterval += this.tapTimestamps[i] - this.tapTimestamps[i - 1];
      }
      const avgInterval = totalInterval / (this.tapTimestamps.length - 1);
      const newBpm = Math.round(60000 / avgInterval);
      this.bpm = newBpm;
    }

    // Keep only last 4 taps
    if (this.tapTimestamps.length > 4) {
      this.tapTimestamps = this.tapTimestamps.slice(-4);
    }
  }

  resetTapTempo(): void {
    this.tapTimestamps = [];
  }

  // -----------------------------------------------------------------------
  // Scheduler
  // -----------------------------------------------------------------------

  private startScheduler(): void {
    const tick = () => {
      this.scheduleNotes();
      this.timerId = window.setTimeout(tick, this.schedulerInterval);
    };
    tick();
  }

  private stopScheduler(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private scheduleNotes(): void {
    const ctx = this.ctx;
    if (!ctx || !this.buffers || !this.gainNode) return;

    // An interrupted or suspended context: schedule nothing, ask it to resume
    // (first tick, then at most once per RESUME_RETRY_MS), and remember it.
    if (contextNeedsResume(ctx.state)) {
      this.wasNotRunning = true;
      if (performance.now() - this.lastResumeAt >= RESUME_RETRY_MS) {
        this.requestResume(ctx);
      }
      return;
    }

    // Back from an interruption, or the timer was frozen while the context
    // kept running (app switch): restart the measure, never burst the backlog.
    if (this.wasNotRunning || this.nextNoteTime < ctx.currentTime - LATE_RESYNC_S) {
      this.wasNotRunning = false;
      this.nextNoteTime = ctx.currentTime;
      this.currentBeatIndex = 0;
      // Not on the first beat of a play: a context still suspended at start() is no restart.
      if (this.beatScheduledSinceStart) this.restartPending = true;
    }

    const secondsPerBeat = 60.0 / this._bpm;
    const subdivision = SUBDIVISIONS[this._subdivisionFeel];

    while (this.nextNoteTime < ctx.currentTime + this.scheduleAheadTime) {
      // Per-beat level (#200); out-of-range (levels array lagging a time-sig
      // change by one sync tick) falls back to the built-in pattern.
      const beatLevel: BeatLevel = this._beatLevels[this.currentBeatIndex]
        ?? (this.currentBeatIndex === 0 ? 'accent' : 'normal');

      // Schedule all subdivision clicks for this beat; a muted beat schedules
      // nothing (the beat callback below still fires so visuals keep pulsing)
      if (beatLevel !== 'mute') {
        for (let subIdx = 0; subIdx < subdivision.offsets.length; subIdx++) {
          const subOffset = subdivision.offsets[subIdx] * secondsPerBeat;
          const subVolume = subdivision.volumes[subIdx];
          const noteTime = this.nextNoteTime + subOffset;

          // First subdivision of an accented beat uses the accent buffer
          const useAccent = beatLevel === 'accent' && subIdx === 0;
          const buffer = useAccent ? this.buffers.accent : this.buffers.regular;

          // Play the buffer
          const source = ctx.createBufferSource();
          source.buffer = buffer;

          // Per-note gain for subdivision volume scaling
          const noteGain = ctx.createGain();
          noteGain.gain.setValueAtTime(subVolume, noteTime);
          source.connect(noteGain);
          noteGain.connect(this.gainNode);

          source.start(noteTime);
        }
      }

      // Fire beat callback for visual sync (main beat only, not subdivisions)
      const beatToShow = this.currentBeatIndex;
      const restarted = this.restartPending;
      this.restartPending = false;
      this.beatScheduledSinceStart = true;
      const delayMs = Math.max(0, (this.nextNoteTime - ctx.currentTime) * 1000);
      setTimeout(() => {
        this._onBeat?.({
          beat: beatToShow,
          isDownbeat: beatToShow === 0,
          isSubdivision: false,
          restarted,
        });
      }, delayMs);

      // Advance
      this.nextNoteTime += secondsPerBeat;
      this.currentBeatIndex = (this.currentBeatIndex + 1) % this.beatsPerMeasure;
    }
  }
}
