// @vitest-environment happy-dom
//
// Features plan 2026-09-25: useMetronome drives the chart-open preview. The
// engine is faked: these tests pin what the hook asks the engine to do.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const fake = vi.hoisted(() => {
  type Beat = { beat: number; isDownbeat: boolean; isSubdivision: boolean; restarted?: boolean };
  const engines: FakeEngine[] = [];
  class FakeEngine {
    bpm = 120;
    timeSignature = '4/4';
    soundType = 'woodBlock';
    subdivisionFeel = 'straight';
    volume = 0.8;
    beatLevels: string[] = [];
    volumeAtStart: number | null = null;
    bpmAtStart: number | null = null;
    private cb: ((e: Beat) => void) | null = null;
    start = vi.fn(() => {
      this.volumeAtStart = this.volume;
      this.bpmAtStart = this.bpm;
    });
    stop = vi.fn();
    resume = vi.fn();
    destroy = vi.fn();
    tap = vi.fn();
    set onBeat(cb: ((e: Beat) => void) | null) {
      this.cb = cb;
    }
    fireBeat(beat: number, restarted?: boolean) {
      this.cb?.({ beat, isDownbeat: beat === 0, isSubdivision: false, restarted });
    }
    constructor() {
      engines.push(this);
    }
  }
  return { FakeEngine, engines };
});

vi.mock('@/lib/metronomeEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/metronomeEngine')>();
  return { ...actual, MetronomeEngine: fake.FakeEngine };
});
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({}) }));

import { useMetronome } from './Metronome';

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  fake.engines.length = 0;
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useMetronome preview (features plan 2026-09-25)', () => {
  it('a visual-only preview is silent from its first click, then stops after its measures', async () => {
    const { result } = renderHook(() => useMetronome());
    const engine = fake.engines[0];
    act(() => result.current.startPreview({ measures: 1, audio: false, visual: true, bpm: 90, timeSignature: '4/4' }));
    await flush();

    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.volumeAtStart).toBe(0);
    expect(engine.bpmAtStart).toBe(90);
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.sessionActive).toBe(false);
    expect(result.current.visualActive).toBe(true);

    for (const beat of [0, 1, 2, 3]) act(() => engine.fireBeat(beat));
    await flush();
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(result.current.visualActive).toBe(true); // the last flash still shows

    act(() => { vi.advanceTimersByTime(Math.round(60000 / 90)); });
    await flush();
    expect(result.current.visualActive).toBe(false);
    expect(engine.volume).toBe(0.8);
  });

  it('tapping play mid-preview hands off without restarting the engine', async () => {
    const { result } = renderHook(() => useMetronome());
    const engine = fake.engines[0];
    act(() => result.current.startPreview({ measures: 2, audio: true, visual: false, bpm: 120, timeSignature: '4/4' }));
    await flush();
    for (const beat of [0, 1, 2, 3, 0]) act(() => engine.fireBeat(beat));
    await flush();

    act(() => result.current.start());
    await flush();

    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.stop).not.toHaveBeenCalled();
    // A context still suspended (iPad) is woken from the tap, without a restart.
    expect(engine.resume).toHaveBeenCalledTimes(1);
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.sessionActive).toBe(true);
    expect(result.current.totalBeatsPlayed).toBe(1);
  });

  it('a preview whose clicks never arrive is ended by the watchdog', async () => {
    const { result } = renderHook(() => useMetronome());
    const engine = fake.engines[0];
    act(() => result.current.startPreview({ measures: 1, audio: true, visual: true, bpm: 120, timeSignature: '4/4' }));
    await flush();
    expect(result.current.visualActive).toBe(true);

    act(() => { vi.advanceTimersByTime(4 * 500 + 1000); });
    await flush();
    expect(result.current.visualActive).toBe(false);
    expect(engine.stop).toHaveBeenCalled();
  });

  it('a song change mid-preview stops it', async () => {
    const { result } = renderHook(() => useMetronome());
    const engine = fake.engines[0];
    act(() => result.current.startPreview({ measures: 2, audio: true, visual: true, bpm: 120, timeSignature: '4/4' }));
    await flush();
    act(() => engine.fireBeat(0));
    await flush();

    act(() => result.current.songChanged());
    await flush();
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(result.current.visualActive).toBe(false);
  });
});

describe('useMetronome realignments', () => {
  it('a restarted beat while playing bumps realignments; an unflagged beat leaves it', async () => {
    const { result } = renderHook(() => useMetronome());
    const engine = fake.engines[0];
    act(() => result.current.start());
    await flush();
    act(() => engine.fireBeat(0));
    act(() => engine.fireBeat(1));
    await flush();
    expect(result.current.realignments).toBe(0);

    act(() => engine.fireBeat(0, true));
    await flush();
    expect(result.current.realignments).toBe(1);

    act(() => engine.fireBeat(1));
    await flush();
    expect(result.current.realignments).toBe(1);
  });
});
