// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { musicXmlFixture, type FixtureScore } from './musicXmlFixture';
import { readMusicXml, wholeNoteFraction, type ReadScore } from './musicXmlRead';

const parse = (xml: string) => readMusicXml(new DOMParser().parseFromString(xml, 'application/xml'));
const read = (score: FixtureScore): ReadScore => {
  const result = parse(musicXmlFixture(score));
  if (!result.ok) throw new Error(`not read: ${result.reason}`);
  return result;
};

describe('wholeNoteFraction', () => {
  it('writes an offset as a fraction of a whole note', () => {
    expect(wholeNoteFraction(0, 2)).toBe('0');
    expect(wholeNoteFraction(4, 2)).toBe('1/2');
    expect(wholeNoteFraction(3, 2)).toBe('3/8');
    expect(wholeNoteFraction(8, 2)).toBe('1');
  });
});

describe('readMusicXml', () => {
  it('refuses what it does not read', () => {
    expect(parse('<html><body/></html>')).toEqual({ ok: false, reason: 'notMusicXml' });
    expect(parse(musicXmlFixture({ root: 'score-timewise', bars: [{ chords: [{ root: 'C' }] }] }))).toEqual({ ok: false, reason: 'timewise' });
    expect(parse(musicXmlFixture({ bars: [{}, {}] }))).toEqual({ ok: false, reason: 'noChords' });
  });

  it('reads the title as its first non-blank line, and the composer', () => {
    const score = read({ title: '\nGrinder Rag\naka Coffee', composer: 'A. Writer', bars: [{ chords: [{ root: 'C' }] }] });
    expect(score.title).toBe('Grinder Rag');
    expect(score.composer).toBe('A. Writer');
  });

  it('reads key, time, tempo and the transposition of the part', () => {
    const score = read({ fifths: 2, mode: 'minor', time: [3, 4], tempo: 108, transpose: { chromatic: -2, diatonic: -1 }, bars: [{ chords: [{ root: 'B', kind: 'minor' }] }] });
    expect(score.fifths).toBe(2);
    expect(score.mode).toBe('minor');
    expect(score.time).toBe('3/4');
    expect(score.tempoBpm).toBe(108);
    expect(score.transpose).toEqual({ chromatic: -2, diatonic: -1 });
  });

  it('has no transposition for a concert part', () => {
    expect(read({ bars: [{ chords: [{ root: 'C' }] }] }).transpose).toBeNull();
  });

  it('reads each chord with its place in the bar', () => {
    const [bar] = read({
      bars: [{ chords: [
        { root: 'D' },
        { root: 'A', kind: 'dominant', degrees: [[5, -1]], bass: 'Eb', beat: 1.5 },
        { root: 'F#', kind: 'minor-seventh', beat: 3 },
      ] }],
    }).measures;
    expect(bar.harmonies).toEqual([
      { at: '0', step: 'D', alter: 0, kind: 'major', degrees: [], bass: null },
      { at: '3/8', step: 'A', alter: 0, kind: 'dominant', degrees: [{ value: 5, alter: -1 }], bass: { step: 'E', alter: -1 } },
      { at: '3/4', step: 'F', alter: 1, kind: 'minor-seventh', degrees: [], bass: null },
    ]);
  });

  it('reads "no chord"', () => {
    const [bar] = read({ bars: [{ chords: [{ root: null }] }] }).measures;
    expect(bar.harmonies[0].step).toBeNull();
  });

  it('reads words by verse, with where each syllable falls', () => {
    const score = read({ bars: [{ chords: [{ root: 'C' }], lyrics: { part1verse1: ['sun-', 'ny', 'day'], part1verse2: ['rain'] } }] });
    expect(score.verses).toEqual(['part1verse1', 'part1verse2']);
    expect(score.measures[0].lyrics).toEqual({
      part1verse1: [
        { at: '0', text: 'sun', syllabic: 'begin' },
        { at: '1/4', text: 'ny', syllabic: 'end' },
        { at: '1/2', text: 'day', syllabic: 'single' },
      ],
      part1verse2: [{ at: '0', text: 'rain', syllabic: 'single' }],
    });
  });

  it('reads repeats and endings off the barlines', () => {
    const bars = read({
      bars: [
        { chords: [{ root: 'C' }], forward: true },
        { endingStart: ['1'], endingStop: '1', backward: 3 },
        { endingStart: ['2, 3'], endingStop: '2, 3' },
      ],
    }).measures;
    expect(bars[0].repeatForward).toBe(true);
    expect(bars[1]).toMatchObject({ endingStarts: [[1]], endingStop: true, repeatBackward: 3 });
    expect(bars[2]).toMatchObject({ endingStarts: [[2, 3]], endingStop: true, repeatBackward: null });
  });

  it('reads a section letter from a rehearsal mark or from boxed text, and keeps other text', () => {
    const bars = read({
      bars: [
        { chords: [{ root: 'C' }], rehearsal: 'A', words: 'Swing' },
        { boxed: 'B' },
      ],
    }).measures;
    expect(bars[0].section).toBe('A');
    expect(bars[0].texts).toEqual(['Swing']);
    expect(bars[1].section).toBe('B');
    expect(bars[1].texts).toEqual([]);
  });

  it('numbers a pickup 0 and says how long it is', () => {
    const bars = read({ bars: [{ implicit: true, quarters: 1 }, { chords: [{ root: 'C' }] }] }).measures;
    expect(bars.map((b) => b.n)).toEqual([0, 1]);
    expect(bars[0].len).toBe('1/4');
    expect(bars[1].len).toBeNull();
  });

  it('marks a change of time and a jump', () => {
    const bars = read({ bars: [{ chords: [{ root: 'C' }] }, { time: [3, 4] }, { sound: 'dacapo' }] }).measures;
    expect(bars[0].time).toBe('4/4');
    expect(bars[1].time).toBe('3/4');
    expect(bars[2].jump).toBe(true);
    expect(bars[0].jump).toBe(false);
  });

  it('reads the first part that has chords', () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'G' }] }] }).replace(
      '<part id="P1">',
      '<part id="P0"><measure number="1"><note><rest/><duration>8</duration></note></measure></part><part id="P1">',
    );
    const result = parse(xml);
    expect(result.ok && result.measures[0].harmonies[0].step).toBe('G');
  });
});
