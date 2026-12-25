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

  describe('placeholder metadata', () => {
    const bars = [{ chords: [{ root: 'C' }] }];

    it('reads a placeholder work title as no title', () => {
      expect(read({ title: 'Untitled score', bars }).title).toBeNull();
      expect(read({ title: ' untitled SCORE ', bars }).title).toBeNull();
      expect(read({ title: 'Title', bars }).title).toBeNull();
    });

    it('falls through a placeholder work title to the next source', () => {
      expect(read({ title: 'Untitled score', movementTitle: 'Blue Fixture', bars }).title).toBe('Blue Fixture');
      expect(read({ title: 'Untitled score', credits: [{ type: 'title', words: 'Credit Fixture' }], bars }).title).toBe('Credit Fixture');
    });

    it('compares the whole string only', () => {
      expect(read({ title: 'Title Track', bars }).title).toBe('Title Track');
    });

    it('reads a placeholder title credit as no title', () => {
      expect(read({ credits: [{ type: 'title', words: 'Untitled score' }], bars }).title).toBeNull();
    });

    it('reads a placeholder composer as no composer', () => {
      expect(read({ composer: 'Composer / arranger', bars }).composer).toBeNull();
      expect(read({ composer: 'Composer', bars }).composer).toBeNull();
      expect(read({ composer: ' COMPOSER / Arranger ', bars }).composer).toBeNull();
      expect(read({ composer: 'A. Composer', bars }).composer).toBe('A. Composer');
    });

    it('falls through a placeholder composer to the composer credit', () => {
      expect(read({ composer: 'Composer / arranger', credits: [{ type: 'composer', words: 'Pat Fixture' }], bars }).composer).toBe('Pat Fixture');
    });

    it('reads a placeholder composer credit as no composer', () => {
      expect(read({ credits: [{ type: 'composer', words: 'Composer' }], bars }).composer).toBeNull();
    });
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

  describe('a pickup written as a full bar', () => {
    const rest = [{ chords: [{ root: 'C' }] }, { chords: [{ root: 'F' }] }, { chords: [{ root: 'G' }] }, { chords: [{ root: 'C' }] }];
    const numbers = (first: FixtureScore['bars'][number], more = rest) => read({ bars: [first, ...more] }).measures.map((b) => b.n);

    it('is bar 0 when every note sounds in the last beat', () => {
      expect(numbers({ soundFrom: 3.75 })).toEqual([0, 1, 2, 3, 4]);
    });

    it('is bar 0 when the first note starts exactly one beat before the end', () => {
      expect(numbers({ soundFrom: 3 })).toEqual([0, 1, 2, 3, 4]);
    });

    it('is bar 1 when a note starts earlier than the last beat', () => {
      expect(numbers({ soundFrom: 2.5 })[0]).toBe(1);
    });

    it('is bar 1 when notes sound from the first beat', () => {
      expect(numbers({})[0]).toBe(1);
    });

    it('is bar 1 when the bar has a chord', () => {
      expect(numbers({ soundFrom: 3.75, chords: [{ root: 'C' }] })[0]).toBe(1);
    });

    it('is bar 1 when the bar is all rests', () => {
      expect(numbers({ soundFrom: 4 })[0]).toBe(1);
    });

    it('is bar 1 in a one-bar file', () => {
      expect(read({ bars: [{ soundFrom: 3.75, chords: [{ root: 'C' }] }] }).measures[0].n).toBe(1);
      // With no chord the file is refused before the pickup is looked at: a one-bar file always
      // has its chord in bar 1, so the harmony rule alone keeps it at 1.
      expect(parse(musicXmlFixture({ bars: [{ soundFrom: 3.75 }] }))).toEqual({ ok: false, reason: 'noChords' });
    });

    it('takes the beat from the time signature', () => {
      const six = { time: [6, 8] as [number, number] };
      expect(numbers({ ...six, soundFrom: 2.5 })[0]).toBe(0);
      expect(numbers({ ...six, soundFrom: 2 })[0]).toBe(1);
    });

    it('is written in sixteenths for a chord off the half beat, and the chord keeps its place', () => {
      const bars = read({ bars: [{ chords: [{ root: 'C' }, { root: 'F', beat: 3.75 }] }, {}] }).measures;
      expect(bars[0].harmonies.map((h) => h.at)).toEqual(['0', '15/16']);
      expect(bars[0].len).toBeNull();
    });

    it('is bar 0 with implicit set, whatever the notes are', () => {
      expect(numbers({ implicit: true, quarters: 1 })).toEqual([0, 1, 2, 3, 4]);
    });
  });

  it('marks a change of time and a jump', () => {
    const bars = read({ bars: [{ chords: [{ root: 'C' }] }, { time: [3, 4] }, { sound: 'dacapo' }] }).measures;
    expect(bars[0].time).toBe('4/4');
    expect(bars[1].time).toBe('3/4');
    expect(bars[2].jump).toBe(true);
    expect(bars[0].jump).toBe(false);
  });

  it('clamps a backward repeat played a huge number of times to 8, and marks the bar', () => {
    const bars = read({ bars: [{ chords: [{ root: 'C' }] }, { backward: 1000000 }] }).measures;
    expect(bars[1].repeatBackward).toBe(8);
    expect(bars[1].formClamped).toBe(true);
    expect(bars[0].formClamped).toBe(false);
  });

  it('clamps an ending number past 8 to 8, and marks the bar', () => {
    const bars = read({
      bars: [{ chords: [{ root: 'C' }] }, { endingStart: ['1'], endingStop: '1', backward: true }, { endingStart: ['2, 1000000000'], endingStop: '2' }],
    }).measures;
    expect(bars[2].endingStarts).toEqual([[2, 8]]);
    expect(bars[2].formClamped).toBe(true);
    expect(bars[1].formClamped).toBe(false);
  });

  it('clamps the key signature to seven, and reads a non-integer one as no accidentals', () => {
    expect(read({ fifths: 1e15, bars: [{ chords: [{ root: 'C' }] }] }).fifths).toBe(7);
    expect(read({ fifths: -1e15, bars: [{ chords: [{ root: 'C' }] }] }).fifths).toBe(-7);
    expect(read({ fifths: 2.5, bars: [{ chords: [{ root: 'C' }] }] }).fifths).toBe(0);
  });

  it('clamps a root or bass alteration to two, and reads a non-integer one as natural', () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'F#', bass: 'Bb' }, { root: 'C#', beat: 2 }] }] })
      .replace('<root-alter>1</root-alter>', '<root-alter>1000000</root-alter>')
      .replace('<bass-alter>-1</bass-alter>', '<bass-alter>-50</bass-alter>')
      .replace('<root-alter>1</root-alter>', '<root-alter>1.5</root-alter>');
    const result = parse(xml);
    if (!result.ok) throw new Error('not read');
    const [first, second] = result.measures[0].harmonies;
    expect(first.alter).toBe(2);
    expect(first.bass).toEqual({ step: 'B', alter: -2 });
    expect(second.alter).toBe(0);
  });

  it('reads a root or bass alteration written as a decimal (-1.0)', () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'Bb', bass: 'F#' }] }] })
      .replace('<root-alter>-1</root-alter>', '<root-alter>-1.0</root-alter>')
      .replace('<bass-alter>1</bass-alter>', '<bass-alter>1.0</bass-alter>');
    const result = parse(xml);
    if (!result.ok) throw new Error('not read');
    expect(result.measures[0].harmonies[0]).toMatchObject({ step: 'B', alter: -1, bass: { step: 'F', alter: 1 } });
  });

  it('reads a part inside a part group', () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'G' }] }] }).replace(
      /<part-list>(.*)<\/part-list>/,
      '<part-list><part-group type="start" number="1"><group-symbol>bracket</group-symbol></part-group>$1<part-group type="stop" number="1"/></part-list>',
    );
    expect(xml).toContain('<part-group type="start"');
    const result = parse(xml);
    expect(result.ok && result.measures[0].harmonies[0].step).toBe('G');
  });

  it('clamps a transposition: chromatic to 24, diatonic to 14', () => {
    expect(read({ transpose: { chromatic: -2, diatonic: -1000 }, bars: [{ chords: [{ root: 'C' }] }] }).transpose).toEqual({ chromatic: -2, diatonic: -14 });
    // Clamped to two octaves down, which is concert.
    expect(read({ transpose: { chromatic: -1e15 }, bars: [{ chords: [{ root: 'C' }] }] }).transpose).toBeNull();
  });

  it('clamps each piece of a transposition, not the sum: a contrabass part two octaves and a tone down', () => {
    const xml = musicXmlFixture({ transpose: { chromatic: -2, diatonic: -1 }, bars: [{ chords: [{ root: 'C' }] }] }).replace(
      '<chromatic>-2</chromatic>',
      '<chromatic>-2</chromatic><octave-change>-2</octave-change>',
    );
    const result = parse(xml);
    expect(result.ok && result.transpose).toEqual({ chromatic: -26, diatonic: -15 });
    // octave-change is clamped to three octaves before it is folded in.
    const far = parse(xml.replace('<octave-change>-2</octave-change>', '<octave-change>-1000</octave-change>'));
    expect(far.ok && far.transpose).toEqual({ chromatic: -38, diatonic: -22 });
  });

  it('reads a bass clarinet (a ninth down) as given', () => {
    expect(read({ transpose: { chromatic: -14, diatonic: -8 }, bars: [{ chords: [{ root: 'C' }] }] }).transpose).toEqual({ chromatic: -14, diatonic: -8 });
  });

  it('reads a transposition that is not a finite number as absent', () => {
    const xml = musicXmlFixture({ transpose: { chromatic: -2, diatonic: -1 }, bars: [{ chords: [{ root: 'C' }] }] }).replace(
      '<diatonic>-1</diatonic>',
      '<diatonic>Infinity</diatonic>',
    );
    const result = parse(xml);
    expect(result.ok && result.transpose).toEqual({ chromatic: -2, diatonic: null });
  });

  it('reads an octave-only transposition as concert', () => {
    expect(read({ transpose: { chromatic: -12 }, bars: [{ chords: [{ root: 'C' }] }] }).transpose).toBeNull();
    const xml = musicXmlFixture({ transpose: { chromatic: 0 }, bars: [{ chords: [{ root: 'C' }] }] }).replace(
      '<chromatic>0</chromatic>',
      '<chromatic>0</chromatic><octave-change>-1</octave-change>',
    );
    const result = parse(xml);
    expect(result.ok && result.transpose).toBeNull();
    // A tenor part (a ninth down) still transposes.
    const tenor = musicXmlFixture({ transpose: { chromatic: -2, diatonic: -1 }, bars: [{ chords: [{ root: 'C' }] }] }).replace(
      '<chromatic>-2</chromatic>',
      '<chromatic>-2</chromatic><octave-change>-1</octave-change>',
    );
    const tenorResult = parse(tenor);
    expect(tenorResult.ok && tenorResult.transpose).toEqual({ chromatic: -14, diatonic: -8 });
  });

  it('refuses a part of more than 2000 bars', () => {
    const many = (count: number) =>
      musicXmlFixture({ bars: [{ chords: [{ root: 'C' }] }] }).replace('</part>', `${'<measure/>'.repeat(count - 1)}</part>`);
    expect(parse(many(2000)).ok).toBe(true);
    expect(parse(many(2001))).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('scales a metronome mark to quarter notes per minute', () => {
    const tempo = (unit: string, perMinute: number) =>
      parse(
        musicXmlFixture({ tempo: perMinute, bars: [{ chords: [{ root: 'C' }] }] }).replace('<beat-unit>quarter</beat-unit>', unit),
      );
    const bpm = (unit: string, perMinute: number) => {
      const r = tempo(unit, perMinute);
      return r.ok ? r.tempoBpm : null;
    };
    expect(bpm('<beat-unit>half</beat-unit>', 60)).toBe(120);
    expect(bpm('<beat-unit>quarter</beat-unit><beat-unit-dot/>', 80)).toBe(120);
    expect(bpm('<beat-unit>eighth</beat-unit>', 201)).toBe(101);
    expect(bpm('<beat-unit>quarter</beat-unit>', 96)).toBe(96);
  });

  it('reads an inversion on a chord with no bass', () => {
    const [bar] = read({
      bars: [{ chords: [
        { root: 'C', inversion: 1 },
        { root: 'G', kind: 'dominant', inversion: 3, beat: 1 },
        { root: 'F', beat: 2 },
      ] }],
    }).measures;
    expect(bar.harmonies.map((h) => h.inversion)).toEqual([1, 3, undefined]);
  });

  it('reads it where MusicXML puts it, between the kind and the degrees', () => {
    const xml = [
      '<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Lead</part-name></score-part></part-list>',
      '<part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>',
      '<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>dominant</kind>',
      '<inversion>2</inversion><degree><degree-value>9</degree-value><degree-alter>-1</degree-alter><degree-type>add</degree-type></degree></harmony>',
      '<note><rest/><duration>4</duration></note></measure></part></score-partwise>',
    ].join('');
    const result = parse(xml);
    expect(result.ok && result.measures[0].harmonies[0]).toMatchObject({ step: 'B', alter: -1, kind: 'dominant', inversion: 2, bass: null });
  });

  it('a bass note wins: the inversion beside it is not read', () => {
    const [bar] = read({ bars: [{ chords: [{ root: 'C', bass: 'G', inversion: 1 }] }] }).measures;
    expect(bar.harmonies[0].bass).toEqual({ step: 'G', alter: 0 });
    expect(bar.harmonies[0].inversion).toBeUndefined();
  });

  it('inversion 0 is root position; one that is no whole number from 1 is kept as unreadable', () => {
    const [bar] = read({
      bars: [{ chords: [
        { root: 'C', inversion: 0 },
        { root: 'D', inversion: 'first', beat: 1 },
        { root: 'E', inversion: -1, beat: 2 },
        { root: 'F', inversion: 1.5, beat: 3 },
      ] }],
    }).measures;
    expect(bar.harmonies.map((h) => h.inversion)).toEqual([undefined, null, null, null]);
  });

  it("reads the upper chord's inversion in a polychord, not the lower chord's", () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'D', under: { root: 'C' } }] }] }).replace(
      '</harmony>',
      '<inversion>1</inversion></harmony>',
    );
    const result = parse(xml);
    expect(result.ok && result.measures[0].harmonies[0].inversion).toBeUndefined();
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
