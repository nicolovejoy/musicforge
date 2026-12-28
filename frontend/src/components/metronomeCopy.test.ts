import { describe, expect, it } from 'vitest';
import { METRONOME_PANEL_COPY as COPY } from './metronomeCopy';

describe('METRONOME_PANEL_COPY', () => {
  it("keeps today's words as written", () => {
    expect(COPY.close).toBe('Close metronome');
    expect(COPY.reset).toBe('Reset');
    expect(COPY.bpm).toBe('BPM');
    expect(COPY.play).toBe('Play');
    expect(COPY.stop).toBe('Stop');
    expect(COPY.tap).toBe('Tap');
    expect(COPY.timeSignature).toBe('Time Signature');
    expect(COPY.feel).toBe('Feel');
    expect(COPY.sound).toBe('Sound');
    expect(COPY.visual).toBe('Visual');
    expect(COPY.countIn).toBe('Count-In');
    expect(COPY.autoStart).toBe('Auto-start with song');
    expect(COPY.beats).toBe('Beats — tap to accent or silence');
    expect(COPY.countInOff).toBe('Off — song starts immediately');
  });

  it('the functions read as today', () => {
    expect(COPY.songDefault(112)).toBe('song default 112');
    expect(COPY.countInBarsName(1)).toBe('Count-in 1 bars');
    expect(COPY.countInLine(1)).toBe('1 bar before the song starts');
    expect(COPY.countInLine(2)).toBe('2 bars before the song starts');
    expect(COPY.beatName(1, 'mute')).toBe('Beat 1: silent — tap to change');
    expect(COPY.beatName(2, 'accent')).toBe('Beat 2: accent — tap to change');
  });

  it('the new words', () => {
    expect(COPY.subtitle).toBe('Metronome');
    expect(COPY.panelName).toBe('Metronome panel');
    expect(COPY.showMore).toBe('Show more');
    expect(COPY.showLess).toBe('Show less');
    expect(COPY.slower).toBe('One BPM slower');
    expect(COPY.faster).toBe('One BPM faster');
    expect(COPY.tempoSlider).toBe('Tempo');
    expect(COPY.volumeSlider).toBe('Volume');
    expect(COPY.mute).toBe('Mute');
    expect(COPY.fullVolume).toBe('Full volume');
    expect(COPY.rulerSlower).toBe('slower');
    expect(COPY.rulerFaster).toBe('faster');
  });
});
