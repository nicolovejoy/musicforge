// @vitest-environment happy-dom
//
// Timing-evenness guards (#200 follow-up): interacting with settings mid-play
// (beat taps, volume, sound) must never shift the click grid or restart the
// measure. The mock AudioContext records every scheduled click time so the
// tests can assert the grid stays on exact beat multiples.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MetronomeEngine, defaultBeatLevels } from './metronomeEngine';

class MockAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  state = 'running';
  destination = {};
  scheduled: number[] = [];

  createGain() {
    return { gain: { setValueAtTime: () => {} }, connect: () => {}, disconnect: () => {} };
  }

  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }

  createBufferSource() {
    return {
      buffer: null,
      connect: () => {},
      start: (t: number) => this.scheduled.push(t),
    };
  }

  resume() {}
  close() {}
}

let mockCtx: MockAudioContext;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', class extends MockAudioContext {
    constructor() {
      super();
      mockCtx = this as unknown as MockAudioContext;
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Advance audio-clock and scheduler timers in lockstep, 25ms at a time. */
function play(seconds: number): void {
  const steps = Math.round((seconds * 1000) / 25);
  for (let i = 0; i < steps; i++) {
    mockCtx.currentTime += 0.025;
    vi.advanceTimersByTime(25);
  }
}

function startEngine(bpm = 120): MetronomeEngine {
  const engine = new MetronomeEngine();
  engine.bpm = bpm; // 120 → exactly 0.5s per beat
  engine.start();
  return engine;
}

/** Every scheduled click must sit on an exact 0.5s multiple (120 BPM straight). */
function expectOnGrid(times: number[]): void {
  expect(times.length).toBeGreaterThan(0);
  for (const t of times) {
    expect(t * 2 - Math.round(t * 2)).toBeCloseTo(0, 9);
  }
}

/** The grid must have no gaps: consecutive beats exactly 0.5s apart. */
function expectNoMissedBeats(times: number[]): void {
  for (let i = 1; i < times.length; i++) {
    expect(times[i] - times[i - 1]).toBeCloseTo(0.5, 9);
  }
}

describe('MetronomeEngine timing evenness', () => {
  it('clicks land on an even grid with no interaction', () => {
    const engine = startEngine();
    play(3);
    engine.stop();
    expectOnGrid(mockCtx.scheduled);
    expectNoMissedBeats(mockCtx.scheduled);
  });

  it('beat-level taps mid-play do not shift the grid or reset the measure', () => {
    const engine = startEngine();
    play(1); // two beats in

    const beatBefore = engine.currentBeat;
    engine.beatLevels = ['accent', 'normal', 'normal', 'normal'];
    engine.beatLevels = ['normal', 'normal', 'normal', 'normal'];
    engine.beatLevels = ['mute', 'normal', 'normal', 'normal'];
    engine.beatLevels = defaultBeatLevels(4);
    expect(engine.currentBeat).toBe(beatBefore);

    play(2);
    engine.stop();
    expectOnGrid(mockCtx.scheduled);
    expectNoMissedBeats(mockCtx.scheduled);
  });

  it('volume/sound/bpm-same-value/time-sig-same-value edits mid-play do not shift the grid', () => {
    const engine = startEngine();
    play(1);

    const beatBefore = engine.currentBeat;
    engine.volume = 0.3;
    engine.soundType = 'click';
    engine.bpm = 120;               // unchanged value
    engine.timeSignature = '4/4';   // unchanged value — must NOT reset the measure
    expect(engine.currentBeat).toBe(beatBefore);

    play(2);
    engine.stop();
    expectOnGrid(mockCtx.scheduled);
    expectNoMissedBeats(mockCtx.scheduled);
  });

  it('a muted beat skips its click but the surrounding grid stays intact', () => {
    const engine = startEngine();
    engine.beatLevels = ['accent', 'mute', 'normal', 'normal'];
    play(2.2); // one full measure + a bit
    engine.stop();

    expectOnGrid(mockCtx.scheduled);
    // Beat 2 of each measure (0.5s, 2.5s, ...) must be absent; neighbors present.
    expect(mockCtx.scheduled).toContain(0);
    expect(mockCtx.scheduled).not.toContain(0.5);
    expect(mockCtx.scheduled).toContain(1.0);
    expect(mockCtx.scheduled).toContain(1.5);
    expect(mockCtx.scheduled).toContain(2.0);
  });

  it('an actual time-signature change still resets the measure (intended)', () => {
    const engine = startEngine();
    play(1.2);
    expect(engine.currentBeat).not.toBe(0);
    engine.timeSignature = '3/4';
    expect(engine.currentBeat).toBe(0);
  });
});

describe('MetronomeEngine.resume (features plan 2026-09-25)', () => {
  it('resumes a suspended context without restarting the measure or the grid', () => {
    const engine = startEngine();
    play(1);
    const beatBefore = engine.currentBeat;
    const scheduledBefore = mockCtx.scheduled.length;
    mockCtx.state = 'suspended';
    const resume = vi.spyOn(mockCtx, 'resume');

    engine.resume();

    expect(resume).toHaveBeenCalledTimes(1);
    expect(engine.currentBeat).toBe(beatBefore);
    expect(mockCtx.scheduled.length).toBe(scheduledBefore);
    mockCtx.state = 'running';
    play(1);
    engine.stop();
    expectOnGrid(mockCtx.scheduled);
    expectNoMissedBeats(mockCtx.scheduled);
  });

  it('is a no-op on a running context and before the first start', () => {
    const idle = new MetronomeEngine();
    expect(() => idle.resume()).not.toThrow();
    const engine = startEngine();
    const resume = vi.spyOn(mockCtx, 'resume');
    engine.resume();
    expect(resume).not.toHaveBeenCalled();
    engine.stop();
  });
});
