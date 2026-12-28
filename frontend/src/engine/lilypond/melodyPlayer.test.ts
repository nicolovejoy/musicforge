import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMelodyPlayer, NOTE_PEAK } from './melodyPlayer';
import type { TimedNote } from './midiFileLogic';

// A small hand-written stand-in for the parts of AudioContext the player uses.

class FakeParam {
  value = 1;
  setValueAtTime(v: number) {
    this.value = v;
  }
  // The envelope calls below are accepted and ignored; the tests read levels and stop times.
  linearRampToValueAtTime() {}
  cancelScheduledValues() {}
  setTargetAtTime() {}
}

class FakeNode {
  target: FakeNode | null = null;
  disconnected = false;
  connect(node: FakeNode) {
    this.target = node;
    return node;
  }
  disconnect() {
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  start(t: number) {
    this.startedAt = t;
  }
  stop(t: number) {
    this.stoppedAt = t;
  }
}

class FakeContext {
  currentTime = 0;
  state: string = 'running';
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  resumeCalls = 0;
  resume() {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }
  createOscillator() {
    const o = new FakeOscillator();
    this.oscillators.push(o);
    return o;
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
}

const CHORDS = 1;
const MELODY = 2;
const parts = { chords: CHORDS, melody: MELODY };

const note = (track: number, start: number, duration = 0.5, pitch = 60): TimedNote => ({
  track,
  pitch,
  start,
  duration,
  velocity: 90,
});

// The part gain an oscillator is wired into: osc -> note envelope -> part gain.
const partGainOf = (osc: FakeOscillator) => (osc.target as FakeGain).target as FakeGain;

describe('createMelodyPlayer', () => {
  let ctx: FakeContext;
  const make = () => createMelodyPlayer({ createContext: () => ctx as unknown as AudioContext });
  // Move the audio clock and the timers on together.
  const advance = (seconds: number) => {
    ctx.currentTime += seconds;
    vi.advanceTimersByTime(seconds * 1000);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates no context until the first play', () => {
    const create = vi.fn(() => ctx as unknown as AudioContext);
    createMelodyPlayer({ createContext: create });
    expect(create).not.toHaveBeenCalled();
  });

  it('resumes a suspended context on play', async () => {
    ctx.state = 'suspended';
    const player = make();
    await player.play([note(MELODY, 0)], parts);
    expect(ctx.resumeCalls).toBe(1);
    expect(ctx.oscillators.length).toBe(1);
  });

  describe('after an audio interruption (iOS reports interrupted)', () => {
    it('resumes an interrupted context on play', async () => {
      ctx.state = 'interrupted';
      const player = make();
      await player.play([note(MELODY, 0)], parts);
      expect(ctx.resumeCalls).toBe(1);
      expect(ctx.oscillators.length).toBe(1);
    });

    it('mid-play: waits with the clock frozen, asks to resume about once a second, then goes on', async () => {
      const player = make();
      await player.play([note(MELODY, 0), note(MELODY, 1), note(MELODY, 2)], parts);
      expect(ctx.oscillators.length).toBe(1);
      ctx.state = 'interrupted';
      const resume = vi.spyOn(ctx, 'resume').mockImplementation(() => Promise.reject(new Error('interrupted')));

      vi.advanceTimersByTime(3000); // the audio clock does not move while interrupted

      expect(resume.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(resume.mock.calls.length).toBeLessThanOrEqual(4);
      expect(ctx.oscillators.length).toBe(1);
      expect(player.playing).toBe(true);

      resume.mockRestore();
      ctx.state = 'running';
      advance(1);
      expect(ctx.oscillators.length).toBe(2);
      player.stop();
    });

    it('a rejected resume on play neither throws nor leaves an unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        ctx.state = 'interrupted';
        ctx.resume = () => Promise.reject(new Error('not allowed')) as never;
        const player = make();
        await expect(player.play([note(MELODY, 0)], parts)).resolves.toBeUndefined();
        for (let i = 0; i < 5; i++) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(unhandled).not.toHaveBeenCalled();
        expect(ctx.oscillators.length).toBe(0);
        player.stop();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('stop while waiting leaves no retry behind', async () => {
      ctx.state = 'interrupted';
      const resume = vi.spyOn(ctx, 'resume').mockImplementation(() => Promise.reject(new Error('interrupted')));
      const player = make();
      await player.play([note(MELODY, 0)], parts);
      player.stop();
      resume.mockClear();
      vi.advanceTimersByTime(5000);
      expect(resume).not.toHaveBeenCalled();
      expect(player.playing).toBe(false);
    });
  });

  it('reports playing from play until stop', async () => {
    const player = make();
    expect(player.playing).toBe(false);
    await player.play([note(MELODY, 0)], parts);
    expect(player.playing).toBe(true);
    player.stop();
    expect(player.playing).toBe(false);
  });

  it('schedules a window ahead, not every note at once', async () => {
    const player = make();
    await player.play([note(MELODY, 0), note(MELODY, 10), note(MELODY, 20)], parts);
    expect(ctx.oscillators.length).toBe(1);
    advance(10);
    expect(ctx.oscillators.length).toBe(2);
    advance(10);
    expect(ctx.oscillators.length).toBe(3);
  });

  it('after a late timer skips a note already over and starts a note still sounding at the clock', async () => {
    const player = make();
    await player.play([note(MELODY, 0, 0.05), note(MELODY, 1, 0.05), note(MELODY, 1, 2)], parts);
    expect(ctx.oscillators.length).toBe(1);
    // The timer does not run for 1.5 s: the clock is far past the second note's end and inside the third.
    ctx.currentTime += 1.5;
    vi.advanceTimersByTime(50);
    expect(ctx.oscillators.length).toBe(2);
    expect(ctx.oscillators[1].startedAt).toBe(ctx.currentTime);
    expect(ctx.oscillators[1].stoppedAt as number).toBeCloseTo(0.05 + 1 + 2 + 0.01, 6);
  });

  it('starts each note at its time on the audio clock and at its pitch', async () => {
    const player = make();
    await player.play([note(MELODY, 1, 0.5, 69)], parts);
    advance(1);
    const osc = ctx.oscillators[0];
    expect(osc.frequency.value).toBeCloseTo(440, 6);
    // Time 1 plus the small start delay.
    expect(osc.startedAt).toBeGreaterThanOrEqual(1);
    expect(osc.startedAt).toBeLessThan(1.2);
  });

  it('plays chord notes together and gives the parts different oscillator types', async () => {
    const player = make();
    await player.play(
      [note(CHORDS, 0, 1, 48), note(CHORDS, 0, 1, 52), note(CHORDS, 0, 1, 55), note(MELODY, 0, 1, 72)],
      parts,
    );
    expect(ctx.oscillators.length).toBe(4);
    const chordTypes = new Set(ctx.oscillators.slice(0, 3).map((o) => o.type));
    expect(chordTypes.size).toBe(1);
    expect(ctx.oscillators[3].type).not.toBe(ctx.oscillators[0].type);
  });

  it('does not play a note of any other track', async () => {
    const player = make();
    await player.play([note(0, 0), note(3, 0), note(MELODY, 0)], parts);
    expect(ctx.oscillators.length).toBe(1);
  });

  it('plays only the melody when there is no chords track', async () => {
    const player = make();
    await player.play([note(CHORDS, 0), note(MELODY, 0)], { chords: null, melody: MELODY });
    expect(ctx.oscillators.length).toBe(1);
  });

  it('keeps the melody louder than the chords, with a sum under 1 for four chords plus the melody', async () => {
    const player = make();
    await player.play(
      [note(CHORDS, 0, 1, 48), note(CHORDS, 0, 1, 52), note(CHORDS, 0, 1, 55), note(CHORDS, 0, 1, 59), note(MELODY, 0, 1, 72)],
      parts,
    );
    const chordGain = partGainOf(ctx.oscillators[0]).gain.value;
    const melodyGain = partGainOf(ctx.oscillators[4]).gain.value;
    expect(melodyGain).toBeGreaterThan(chordGain);
    expect(melodyGain).toBeLessThanOrEqual(1);
    // Each part gain feeds the destination directly.
    expect(partGainOf(ctx.oscillators[0]).target).toBe(ctx.destination);
    expect(partGainOf(ctx.oscillators[4]).target).toBe(ctx.destination);
    // Worst case: every note sits at its envelope peak at once, oscillator amplitude 1.
    expect(4 * NOTE_PEAK * chordGain + NOTE_PEAK * melodyGain).toBeLessThan(1);
  });

  describe('mute', () => {
    it('sets that part gain to 0 and unmute restores it, mid-play', async () => {
      const player = make();
      await player.play([note(CHORDS, 0, 5), note(MELODY, 0, 5)], parts);
      const chordGain = partGainOf(ctx.oscillators[0]);
      const melodyGain = partGainOf(ctx.oscillators[1]);
      const chordLevel = chordGain.gain.value;
      const melodyLevel = melodyGain.gain.value;
      expect(chordLevel).toBeGreaterThan(0);

      player.setMuted('chords', true);
      expect(chordGain.gain.value).toBe(0);
      expect(melodyGain.gain.value).toBe(melodyLevel);

      player.setMuted('chords', false);
      expect(chordGain.gain.value).toBe(chordLevel);

      player.setMuted('melody', true);
      expect(melodyGain.gain.value).toBe(0);
      expect(chordGain.gain.value).toBe(chordLevel);
    });

    it('applies a mute set before the first play', async () => {
      const player = make();
      player.setMuted('melody', true);
      await player.play([note(MELODY, 0)], parts);
      expect(partGainOf(ctx.oscillators[0]).gain.value).toBe(0);
    });

    it('keeps a mute across a restart', async () => {
      const player = make();
      await player.play([note(MELODY, 0)], parts);
      player.setMuted('melody', true);
      await player.play([note(MELODY, 0)], parts);
      expect(partGainOf(ctx.oscillators[1]).gain.value).toBe(0);
    });
  });

  describe('stop', () => {
    it('silences every oscillator already started and schedules nothing more', async () => {
      const player = make();
      await player.play([note(MELODY, 0, 30), note(CHORDS, 0, 30), note(MELODY, 40)], parts);
      advance(1);
      const count = ctx.oscillators.length;
      expect(count).toBe(2);
      player.stop();
      for (const osc of ctx.oscillators) {
        expect(osc.stoppedAt).not.toBeNull();
        expect(osc.stoppedAt as number).toBeLessThan(ctx.currentTime + 0.2);
      }
      advance(60);
      expect(ctx.oscillators.length).toBe(count);
    });

    it('stops the timer so nothing is left running', async () => {
      const player = make();
      await player.play([note(MELODY, 0), note(MELODY, 50)], parts);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      player.stop();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not call onEnded', async () => {
      const player = make();
      const onEnded = vi.fn();
      player.onEnded = onEnded;
      await player.play([note(MELODY, 0)], parts);
      player.stop();
      advance(5);
      expect(onEnded).not.toHaveBeenCalled();
    });

    it('is safe when nothing is playing', () => {
      const player = make();
      expect(() => player.stop()).not.toThrow();
    });

    it('cancels a play still waiting for the context to resume', async () => {
      ctx.state = 'suspended';
      let release!: () => void;
      ctx.resume = () => {
        ctx.resumeCalls += 1;
        return new Promise<void>((r) => {
          release = () => {
            ctx.state = 'running';
            r();
          };
        });
      };
      const player = make();
      const pending = player.play([note(MELODY, 0)], parts);
      player.stop();
      release();
      await pending;
      expect(ctx.oscillators.length).toBe(0);
      expect(player.playing).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('onEnded', () => {
    it('fires once after the last note, and the timer then stops', async () => {
      const player = make();
      const onEnded = vi.fn();
      player.onEnded = onEnded;
      await player.play([note(MELODY, 0, 1), note(MELODY, 1, 1)], parts);
      advance(1.5);
      expect(onEnded).not.toHaveBeenCalled();
      expect(player.playing).toBe(true);
      advance(1);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(player.playing).toBe(false);
      advance(10);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('fires for a tune with nothing to play, without scheduling', async () => {
      const player = make();
      const onEnded = vi.fn();
      player.onEnded = onEnded;
      await player.play([], parts);
      advance(1);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(ctx.oscillators.length).toBe(0);
    });
  });

  describe('play while playing', () => {
    it('does not leave the first run sounding, and restarts from the top', async () => {
      const player = make();
      const onEnded = vi.fn();
      player.onEnded = onEnded;
      await player.play([note(MELODY, 0, 30), note(MELODY, 20)], parts);
      advance(5);
      expect(ctx.oscillators.length).toBe(1);
      const first = ctx.oscillators[0];

      await player.play([note(CHORDS, 0, 30)], parts);
      expect(first.stoppedAt as number).toBeLessThan(ctx.currentTime + 0.2);
      expect(ctx.oscillators.length).toBe(2);
      // The second run starts from its own top, at the current clock.
      expect(ctx.oscillators[1].startedAt as number).toBeGreaterThanOrEqual(5);
      // The first run's later note never sounds.
      advance(25);
      expect(ctx.oscillators.length).toBe(2);
      expect(vi.getTimerCount()).toBe(1);
      expect(onEnded).not.toHaveBeenCalled();
    });
  });
});
