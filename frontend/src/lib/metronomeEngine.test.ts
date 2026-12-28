// @vitest-environment happy-dom
//
// Timing-evenness guards (#200 follow-up): interacting with settings mid-play
// (beat taps, volume, sound) must never shift the click grid or restart the
// measure. The mock AudioContext records every scheduled click time so the
// tests can assert the grid stays on exact beat multiples.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MetronomeEngine, defaultBeatLevels, contextNeedsResume } from './metronomeEngine';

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

describe('MetronomeEngine after an audio interruption', () => {
  it('resumes an interrupted context on a second start (iOS Safari state)', () => {
    const engine = startEngine();
    play(0.5);
    engine.stop();
    mockCtx.state = 'interrupted';
    const resume = vi.spyOn(mockCtx, 'resume');

    engine.start();

    expect(resume).toHaveBeenCalled();
    engine.stop();
  });

  it('resume() resumes an interrupted context, and only a context that needs it', () => {
    const idle = new MetronomeEngine();
    expect(() => idle.resume()).not.toThrow();

    const engine = startEngine();
    const resume = vi.spyOn(mockCtx, 'resume');

    mockCtx.state = 'interrupted';
    engine.resume();
    expect(resume).toHaveBeenCalledTimes(1);

    resume.mockClear();
    mockCtx.state = 'running';
    engine.resume();
    mockCtx.state = 'closed';
    engine.resume();
    expect(resume).not.toHaveBeenCalled();
    engine.stop();
  });

  it('contextNeedsResume is true for every state but running and closed', () => {
    expect(contextNeedsResume('suspended')).toBe(true);
    expect(contextNeedsResume('interrupted')).toBe(true);
    expect(contextNeedsResume('something-new')).toBe(true);
    expect(contextNeedsResume('running')).toBe(false);
    expect(contextNeedsResume('closed')).toBe(false);
  });

  it('a rejected resume causes no unhandled rejection and no throw', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const engine = new MetronomeEngine();
      engine.start(); // creates the context
      engine.stop();
      mockCtx.state = 'suspended';
      mockCtx.resume = () => Promise.reject(new Error('not allowed')) as never;

      expect(() => engine.start()).not.toThrow();
      expect(() => engine.resume()).not.toThrow();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);

      expect(unhandled).not.toHaveBeenCalled();
      engine.stop();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('while the context is not running the scheduler schedules nothing and retries resume about once a second', () => {
    const engine = startEngine();
    play(1);
    const beats: number[] = [];
    engine.onBeat = (e) => beats.push(e.beat);
    vi.advanceTimersByTime(0);
    const beatsBefore = beats.length;
    const createSource = vi.spyOn(mockCtx, 'createBufferSource');
    const resume = vi.spyOn(mockCtx, 'resume');
    mockCtx.state = 'interrupted';

    play(3);

    expect(createSource).not.toHaveBeenCalled();
    expect(beats.length).toBe(beatsBefore);
    expect(resume.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(resume.mock.calls.length).toBeLessThanOrEqual(4);
    engine.stop();
  });

  it('when the context runs again the measure restarts: one click at the new currentTime, beat 0', () => {
    const engine = startEngine();
    const beats: { beat: number; isDownbeat: boolean }[] = [];
    engine.onBeat = (e) => beats.push({ beat: e.beat, isDownbeat: e.isDownbeat });
    play(1.2); // mid-measure
    expect(engine.currentBeat).not.toBe(0);
    mockCtx.state = 'interrupted';
    play(2);
    const scheduledBefore = mockCtx.scheduled.length;
    const beatsBefore = beats.length;

    mockCtx.state = 'running';
    mockCtx.currentTime = 100;
    vi.advanceTimersByTime(30); // one tick, then its beat callback

    expect(mockCtx.scheduled.slice(scheduledBefore)).toEqual([100]);
    expect(beats.slice(beatsBefore)).toEqual([{ beat: 0, isDownbeat: true }]);
    engine.stop();
  });

  it('a scheduler starved for 30 seconds restarts the measure instead of bursting', () => {
    const engine = startEngine();
    play(1);
    const scheduledBefore = mockCtx.scheduled.length;

    mockCtx.currentTime += 30;
    vi.advanceTimersByTime(25);

    expect(mockCtx.scheduled.length - scheduledBefore).toBe(1);
    expect(mockCtx.scheduled[mockCtx.scheduled.length - 1]).toBe(mockCtx.currentTime);
    engine.stop();
  });

  it('a tick one second late still schedules every missed beat', () => {
    const engine = startEngine();
    play(1);
    const scheduledBefore = mockCtx.scheduled.length;

    mockCtx.currentTime += 1;
    vi.advanceTimersByTime(25);

    expect(mockCtx.scheduled.slice(scheduledBefore)).toEqual([1.5, 2.0]);
    engine.stop();
  });

  it('stop() clears the interruption memory so a later start begins clean', () => {
    const engine = startEngine();
    play(1);
    mockCtx.state = 'interrupted';
    play(0.5);
    engine.stop();
    mockCtx.state = 'running';
    mockCtx.currentTime = 50;
    const resume = vi.spyOn(mockCtx, 'resume');
    const scheduledBefore = mockCtx.scheduled.length;

    engine.start();

    expect(resume).not.toHaveBeenCalled();
    expect(mockCtx.scheduled.slice(scheduledBefore)).toEqual([50]);
    engine.stop();
  });

  it('destroy() clears the interruption memory too', () => {
    const engine = startEngine();
    play(1);
    mockCtx.state = 'interrupted';
    play(0.5);
    engine.destroy();

    engine.start(); // a fresh context, state running
    const resume = vi.spyOn(mockCtx, 'resume');
    play(0.1);

    expect(resume).not.toHaveBeenCalled();
    expect(mockCtx.scheduled[0]).toBe(0);
    engine.stop();
  });

  it('flags the first beat after an interruption as restarted, and only that beat', () => {
    const engine = startEngine();
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    play(1.2);
    expect(events.every((e) => !e.restarted)).toBe(true);
    mockCtx.state = 'interrupted';
    play(2);
    const before = events.length;
    mockCtx.state = 'running';
    mockCtx.currentTime = 100;
    vi.advanceTimersByTime(30);
    play(1);
    const after = events.slice(before);
    expect(after[0]).toEqual({ beat: 0, restarted: true });
    expect(after.slice(1).every((e) => !e.restarted)).toBe(true);
    engine.stop();
  });

  it('a starved scheduler flags its restart too; a late tick under the threshold does not', () => {
    const engine = startEngine();
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    play(1);
    // 1 ms, not 0: a zero-delay timer set inside a timer callback fires 1 ms later under fake timers.
    mockCtx.currentTime += 1;
    vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(1);
    expect(events.some((e) => e.restarted)).toBe(false);
    mockCtx.currentTime += 30;
    vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(1);
    expect(events[events.length - 1]).toEqual({ beat: 0, restarted: true });
    engine.stop();
  });

  it('a time-signature change mid-play flags the restarted beat; the first beat after start() is not flagged', () => {
    const engine = new MetronomeEngine();
    engine.bpm = 120;
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    engine.start();
    vi.advanceTimersByTime(0);
    expect(events[0]).toEqual({ beat: 0, restarted: false });
    play(1.2);
    const before = events.length;
    engine.timeSignature = '3/4';
    play(1);
    const firstNew = events.slice(before).find((e) => e.restarted);
    expect(firstNew).toEqual({ beat: 0, restarted: true });
    expect(events.slice(before).filter((e) => e.restarted)).toHaveLength(1);
    engine.stop();
  });

  it('a context still suspended at start() does not flag the first beat; a later interruption in the same play does', () => {
    vi.stubGlobal('AudioContext', class extends MockAudioContext {
      constructor() {
        super();
        this.state = 'suspended';
        mockCtx = this as unknown as MockAudioContext;
      }
    });
    const engine = new MetronomeEngine();
    engine.bpm = 120;
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    engine.start();
    expect(mockCtx.state).toBe('suspended');
    mockCtx.state = 'running';
    play(1);
    expect(events[0]).toEqual({ beat: 0, restarted: false });
    expect(events.every((e) => !e.restarted)).toBe(true);

    mockCtx.state = 'interrupted';
    play(2);
    const before = events.length;
    mockCtx.state = 'running';
    mockCtx.currentTime = 100;
    vi.advanceTimersByTime(30);
    expect(events.slice(before)[0]).toEqual({ beat: 0, restarted: true });
    engine.stop();
  });

  it('a time-signature change before the first click of a play does not flag that click; one after it does', () => {
    vi.stubGlobal('AudioContext', class extends MockAudioContext {
      constructor() {
        super();
        this.state = 'suspended';
        mockCtx = this as unknown as MockAudioContext;
      }
    });
    const engine = new MetronomeEngine();
    engine.bpm = 120;
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    engine.start();
    // The context is still waking: no beat has been scheduled yet.
    expect(mockCtx.scheduled).toHaveLength(0);
    engine.timeSignature = '3/4';
    mockCtx.state = 'running';
    play(1.2);
    expect(events[0]).toEqual({ beat: 0, restarted: false });
    expect(events.every((e) => !e.restarted)).toBe(true);

    const before = events.length;
    engine.timeSignature = '4/4';
    play(1);
    const after = events.slice(before).filter((e) => e.restarted);
    expect(after).toEqual([{ beat: 0, restarted: true }]);
    engine.stop();
  });

  it('stop() then start() on a context still suspended does not flag the first beat of the new play', () => {
    const engine = startEngine();
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    play(1); // beats scheduled in the first play
    engine.stop();
    vi.advanceTimersByTime(1000);
    mockCtx.state = 'suspended';
    const before = events.length;
    engine.start();
    mockCtx.state = 'running';
    play(1);
    expect(events.slice(before)[0]).toEqual({ beat: 0, restarted: false });
    expect(events.slice(before).every((e) => !e.restarted)).toBe(true);
    engine.stop();
  });
});
