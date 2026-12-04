// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseChartTs } from '@/lib/chartParser';
import { musicXmlFixture, type FixtureScore } from './musicXmlFixture';
import { readMusicXml } from './musicXmlRead';
import { musicXmlToBarstock } from './musicXmlToBarstock';

const convert = (score: FixtureScore, fallbackTitle?: string) => {
  const read = readMusicXml(new DOMParser().parseFromString(musicXmlFixture(score), 'application/xml'));
  if (!read.ok) throw new Error(`not read: ${read.reason}`);
  return musicXmlToBarstock(read, fallbackTitle);
};

describe('musicXmlToBarstock', () => {
  it('writes a plain concert tune: headers, a section, four bars a row', () => {
    const out = convert({
      title: 'Plain Tune',
      composer: 'A. Writer',
      fifths: -1,
      tempo: 120,
      bars: [
        { rehearsal: 'A', chords: [{ root: 'F' }] },
        { chords: [{ root: 'D', kind: 'minor-seventh' }, { root: 'G', kind: 'dominant', beat: 2 }] },
        { chords: [{ root: 'C', kind: 'dominant' }] },
        {},
        { chords: [{ root: 'F', kind: 'major-sixth' }] },
      ],
    });
    expect(out.barstock).toBe(
      [
        'Title: Plain Tune',
        'Author: A. Writer',
        'Key: F',
        'Tempo: 120',
        'Time: 4/4',
        '',
        '[A]',
        '| F | Dm7 G7 | C7 | % |',
        '| F6 |',
      ].join('\n'),
    );
    expect(out).toMatchObject({ title: 'Plain Tune', composer: 'A. Writer', key: 'F', tempoBpm: 120, time: '4/4', part: null, notes: [] });
  });

  it('moves a Bb part to concert: key, roots and bass notes', () => {
    const out = convert({
      title: 'Clarinet Part',
      fifths: 2,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { chords: [{ root: 'D' }, { root: 'B', kind: 'minor-seventh', beat: 2 }] },
        { chords: [{ root: 'D', kind: 'dominant', bass: 'F#' }] },
        { chords: [{ root: 'A', kind: 'dominant', degrees: [[5, -1]], bass: 'Eb' }] },
      ],
    });
    expect(out.key).toBe('C');
    expect(out.part).toBe('Bb');
    expect(out.barstock).toContain('Key: C');
    expect(out.barstock).toContain('| C Am7 | C7/E | G7b5/Db |');
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }]);
  });

  it('unfolds a repeat with two endings, each verse under its pass', () => {
    const out = convert({
      title: 'Two Endings',
      bars: [
        { chords: [{ root: 'C' }], lyrics: { v1: ['one', 'two'], v2: ['red', 'blue'] } },
        { chords: [{ root: 'F' }] },
        { chords: [{ root: 'G', kind: 'dominant' }], endingStart: ['1'], endingStop: '1', backward: true },
        { chords: [{ root: 'C', kind: 'major-sixth' }], endingStart: ['2'], endingStop: '2' },
      ],
    });
    const body = out.barstock.split('\n').slice(4);
    // Bars run four to a row whatever the pass: the row's fourth bar is bar 1 again,
    // sung to verse 2.
    expect(body).toEqual(['| C | F | G7 | C |', '^one two ^ ^ ^red blue', '| F | C6 |']);
    expect(out.notes).toEqual([]);
  });

  it('reads malformed endings as a player would and names the bar to check', () => {
    const out = convert({
      title: 'Bad Endings',
      bars: [
        { chords: [{ root: 'C' }] },
        { chords: [{ root: 'G', kind: 'dominant' }], endingStart: ['1', '2'], backward: true },
        { chords: [{ root: 'C', kind: 'major-sixth' }], endingStop: '2' },
      ],
    });
    expect(out.barstock.split('\n').slice(4)).toEqual(['| C | G7 | C | C6 |']);
    expect(out.notes).toEqual([{ kind: 'endingsUnclear', bar: 2 }]);
  });

  it('writes a chord off the beat as a push onto the next beat', () => {
    const out = convert({ title: 'Push', bars: [{ chords: [{ root: 'D', kind: 'minor-seventh' }, { root: 'G', kind: 'dominant', beat: 1.5 }] }] });
    expect(out.barstock).toContain('| Dm7 / >G7 / |');
  });

  it('writes an augmented chord with a seventh as 7#5', () => {
    const out = convert({ title: 'Aug', bars: [{ chords: [{ root: 'D', kind: 'augmented', degrees: [[7, 0]] }] }] });
    expect(out.barstock).toContain('| D7#5 |');
    expect(out.notes).toEqual([]);
  });

  it('writes a chord it cannot name by its kind alone, with a note', () => {
    const out = convert({ title: 'Odd', bars: [{ chords: [{ root: 'C' }] }, { chords: [{ root: 'E', kind: 'minor', degrees: [[11, 1]] }] }] });
    expect(out.barstock).toContain('| C | Em |');
    expect(out.notes).toEqual([{ kind: 'chordSimplified', bar: 2, chord: 'Em' }]);
  });

  it('keeps section letters and writes other text as comments, once each', () => {
    const out = convert({
      title: 'Marks',
      bars: [
        { boxed: 'A', words: 'Swing', chords: [{ root: 'C' }] },
        { words: 'Swing' },
        { boxed: 'B', chords: [{ root: 'F' }] },
      ],
    });
    expect(out.barstock.split('\n').slice(4)).toEqual(['# Swing', '', '[A]', '| C | % |', '', '[B]', '| F |']);
  });

  it('notes a change of time and a jump it does not follow', () => {
    const out = convert({ title: 'Changes', bars: [{ chords: [{ root: 'C' }] }, { time: [3, 4] }, { sound: 'dacapo' }] });
    expect(out.time).toBe('4/4');
    expect(out.notes).toEqual([{ kind: 'timeChange', bar: 2 }, { kind: 'jumpNotRead', bar: 3 }]);
  });

  it('takes the fallback title when the file has none', () => {
    const out = convert({ bars: [{ chords: [{ root: 'C' }] }] }, 'From File Name');
    expect(out.title).toBe('From File Name');
    expect(out.barstock.startsWith('Title: From File Name\n')).toBe(true);
  });

  it('writes a chart the BarStock parser reads back: headers, sections and bars', () => {
    const out = convert({
      title: 'Round Trip',
      composer: 'A. Writer',
      fifths: 2,
      tempo: 96,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { boxed: 'A', words: 'Swing', chords: [{ root: 'D' }], lyrics: { v1: ['la', 'la'] } },
        { chords: [{ root: 'A', kind: 'dominant' }], backward: true },
        { boxed: 'B', chords: [{ root: 'G' }] },
      ],
    });
    const chart = parseChartTs(out.barstock);
    expect(chart.title).toBe('Round Trip');
    expect(chart.author).toBe('A. Writer');
    expect(chart.key).toBe('C');
    // The repeated section is written out twice.
    expect(chart.sections.map((s) => s.name)).toEqual(['A', 'A', 'B']);
  });
});
