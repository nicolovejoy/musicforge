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

  it('keeps the first key when the key changes, with one note at the first change', () => {
    const out = convert({
      title: 'Modulates',
      bars: [
        { chords: [{ root: 'C' }] },
        { fifths: 1, chords: [{ root: 'G' }] },
        { fifths: 0, chords: [{ root: 'F' }] },
        { fifths: -1, mode: 'minor', chords: [{ root: 'D', kind: 'minor' }] },
      ],
    });
    expect(out.key).toBe('C');
    expect(out.barstock).toContain('| C | G | F | Dm |');
    expect(out.notes).toEqual([{ kind: 'keyChange', bar: 2 }]);
  });

  it('has no key note when a key signature restates the key, or an instrument change keeps the concert key', () => {
    expect(convert({ title: 'Same Key', bars: [{ chords: [{ root: 'C' }] }, { fifths: 0, chords: [{ root: 'F' }] }] }).notes).toEqual([]);
    const change = convert({
      title: 'Clarinet Change',
      transpose: { chromatic: 0 },
      bars: [{ chords: [{ root: 'C' }] }, { fifths: 2, transpose: { chromatic: -2, diatonic: -1 }, chords: [{ root: 'D' }] }],
    });
    expect(change.notes).toEqual([]);
  });

  it('has no key note when a minor key is restated with no mode, or a key with no mode is restated as minor', () => {
    const restated = convert({ title: 'Minor Restated', fifths: -3, mode: 'minor', bars: [{ chords: [{ root: 'C', kind: 'minor' }] }, { fifths: -3, noMode: true, chords: [{ root: 'G', kind: 'dominant' }] }] });
    expect(restated.notes).toEqual([]);
    const first = convert({ title: 'No Mode First', fifths: -3, noMode: true, bars: [{ chords: [{ root: 'C', kind: 'minor' }] }, { fifths: -3, mode: 'minor', chords: [{ root: 'G', kind: 'dominant' }] }] });
    expect(first.notes).toEqual([]);
    const changed = convert({ title: 'No Mode Change', fifths: -3, mode: 'minor', bars: [{ chords: [{ root: 'C', kind: 'minor' }] }, { fifths: -2, noMode: true, chords: [{ root: 'G', kind: 'dominant' }] }] });
    expect(changed.notes).toEqual([{ kind: 'keyChange', bar: 2 }]);
  });

  it('reads a part with no transposition that changes to Bb: the change holds from its bar', () => {
    const out = convert({
      title: 'Plain Then Bb',
      bars: [{ chords: [{ root: 'C' }] }, { fifths: 2, transpose: { chromatic: -2, diatonic: -1 }, chords: [{ root: 'A' }] }],
    });
    expect(out).toMatchObject({ key: 'C', part: null, notes: [] });
    expect(out.barstock).toContain('| C | G |');
  });

  it('notes a chord left out because another sits on the same beat, once however often the bar is played', () => {
    const out = convert({
      title: 'Two Voices',
      bars: [
        { chords: [{ root: 'D' }, { root: 'D', kind: 'minor' }] },
        { chords: [{ root: 'G', kind: 'dominant' }], backward: true },
      ],
    });
    expect(out.barstock).toContain('| D | G7 | D | G7 |');
    expect(out.notes).toEqual([{ kind: 'chordNotShown', bar: 1, chord: 'Dm' }]);
  });

  it('has no left-out note for a no chord that shares a beat with a chord', () => {
    const out = convert({
      title: 'No Chord Shares',
      bars: [
        { chords: [{ root: 'D' }, { root: null, text: 'N.C.' }] },
        { chords: [{ root: 'G' }, { root: null, text: 'D7alt?' }] },
      ],
    });
    expect(out.barstock).toContain('| D | G |');
    expect(out.notes).toEqual([{ kind: 'chordTextNotRead', bar: 2, chord: 'D7alt?' }]);
  });

  it('raises a note once when two chords in one bar give the same note', () => {
    const out = convert({
      title: 'Two Polychords',
      bars: [
        {
          chords: [
            { root: 'Bb', kind: 'major-sixth', under: { root: 'G', kind: 'minor' } },
            { root: 'C', kind: 'dominant', under: { root: 'D', kind: 'minor' }, beat: 2 },
          ],
        },
      ],
    });
    expect(out.barstock).toContain('| Bb6 C7 |');
    expect(out.notes).toEqual([{ kind: 'polychord', bar: 1 }]);
  });

  it('reads a text chord with a slash bass through a transposition: root and bass both move', () => {
    const out = convert({
      title: 'Text Slash',
      fifths: 2,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [{ chords: [{ root: null, text: 'E-7/A' }] }],
    });
    expect(out.barstock).toContain('| Dm7/G |');
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }]);
  });

  it('reads a degree marked as altered by the table: a seventh with its fifth lowered is 7b5', () => {
    const out = convert({ title: 'Altered', bars: [{ chords: [{ root: 'G', kind: 'dominant', degrees: [[5, -1, 'alter']] }] }] });
    expect(out.barstock).toContain('| G7b5 |');
    expect(out.notes).toEqual([]);
  });

  it('writes a polychord as its upper chord, with its own bass only, and a note', () => {
    const out = convert({
      title: 'Polychords',
      bars: [
        { chords: [{ root: 'Bb', kind: 'major-sixth', under: { root: 'G', kind: 'minor' } }] },
        { chords: [{ root: 'F', kind: 'half-diminished', under: { root: 'A', kind: 'minor', bass: 'F' } }] },
        { chords: [{ root: 'F', bass: 'A', under: { root: 'G', kind: 'suspended-second' } }] },
      ],
    });
    expect(out.barstock).toContain('| Bb6 | Fm7b5 | F/A |');
    expect(out.notes).toEqual([
      { kind: 'polychord', bar: 1 },
      { kind: 'polychord', bar: 2 },
      { kind: 'polychord', bar: 3 },
    ]);
  });

  it('reads a chord written as text by its name, in concert; text that is no chord is left out with a note', () => {
    const out = convert({
      title: 'Text Chords',
      fifths: 2,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { chords: [{ root: null, text: 'E-7' }] },
        { chords: [{ root: null, text: 'A7(b9)' }] },
        { chords: [{ root: null, text: 'D7alt?' }] },
        { chords: [{ root: null, text: 'N.C.' }] },
      ],
    });
    expect(out.barstock).toContain('| Dm7 | G7b9 | - | - |');
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }, { kind: 'chordTextNotRead', bar: 3, chord: 'D7alt?' }]);
  });

  it('reads a chord whose kind is empty by its shown text, as a whole name or a suffix, in concert, with its own bass', () => {
    const out = convert({
      title: 'Kind Text',
      fifths: 2,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { chords: [{ root: 'E', kind: '', kindText: '-7' }] },
        { chords: [{ root: 'A', kind: '', kindText: 'A7(b9)' }] },
        { chords: [{ root: 'D', kind: '', kindText: 'maj7', bass: 'F#' }] },
      ],
    });
    expect(out.barstock).toContain('| Dm7 | G7b9 | Cmaj7/E |');
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }]);
  });

  it('writes a chord whose kind is empty and whose shown text has no name as its root, with a note', () => {
    const out = convert({
      title: 'Kind Text Unread',
      bars: [
        { chords: [{ root: 'C', kind: '', kindText: '7alt' }] },
        { chords: [{ root: 'G', kind: '', kindText: '7alt', bass: 'B' }] },
      ],
    });
    expect(out.barstock).toContain('| C | G/B |');
    expect(out.notes).toEqual([
      { kind: 'chordSimplified', bar: 1, chord: 'C' },
      { kind: 'chordSimplified', bar: 2, chord: 'G/B' },
    ]);
  });

  it('reads a kind with content as written, whatever its shown text says', () => {
    const out = convert({
      title: 'Kind And Text',
      bars: [{ chords: [{ root: 'C', kind: 'dominant', kindText: '7alt' }] }, { chords: [{ root: 'F', kind: 'major-seventh', kindText: 'Δ' }] }],
    });
    expect(out.barstock).toContain('| C7 | Fmaj7 |');
    expect(out.notes).toEqual([]);
  });

  it('reads no chord as no chord, silently, whatever root is shown under it', () => {
    const xml = musicXmlFixture({
      title: 'No Chord Roots',
      bars: [
        { chords: [{ root: 'D', kind: 'none' }] },
        { chords: [{ root: 'G', kind: 'none' }] },
        { chords: [{ root: 'A', kind: 'none' }] },
        { chords: [{ root: null }] },
        { chords: [{ root: null, text: 'N.C.' }] },
        { chords: [{ root: null, text: 'NC' }] },
        { chords: [{ root: null, text: 'no chord' }] },
        { chords: [{ root: 'E', kind: 'none', kindText: 'N.C.' }] },
        { chords: [{ root: 'F', kind: 'none', kindText: '' }] },
        { chords: [{ root: 'B', kind: 'none', kindText: '  ' }] },
      ],
    })
      .replace('<root-step>G</root-step>', '<root-step></root-step>')
      .replace('<root-step>A</root-step>', '<root-step text="">A</root-step>');
    const read = readMusicXml(new DOMParser().parseFromString(xml, 'application/xml'));
    if (!read.ok) throw new Error('not read');
    const out = musicXmlToBarstock(read);
    expect(out.barstock).toContain('| - | - | - | - |');
    expect(out.barstock).toContain('| - | - | - | - |\n| - | - |');
    expect(out.notes).toEqual([]);
  });

  it('reads a no-chord text after its shown root when the text alone is no chord name', () => {
    const out = convert({
      title: 'Text After Root',
      fifths: 2,
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { chords: [{ root: 'G', kind: 'none', kindText: '7sus' }] },
        { chords: [{ root: 'G', kind: 'none', kindText: '7alt?' }] },
        { chords: [{ root: null, text: '7sus' }] },
      ],
    });
    expect(out.barstock).toContain('| F7sus4 | - | - |');
    expect(out.notes).toEqual([
      { kind: 'transposedPart', part: 'Bb' },
      { kind: 'chordTextNotRead', bar: 2, chord: '7alt?' },
      { kind: 'chordTextNotRead', bar: 3, chord: '7sus' },
    ]);
  });

  it('reads each bar with the transposition in force there: an A part that changes to Bb', () => {
    const out = convert({
      title: 'Clarinet Change',
      fifths: -3,
      transpose: { chromatic: -3, diatonic: -2 },
      bars: [{ chords: [{ root: 'Eb' }] }, { fifths: 2, transpose: { chromatic: -2, diatonic: -1 }, chords: [{ root: 'G' }] }],
    });
    expect(out).toMatchObject({ key: 'C', part: 'A', notes: [{ kind: 'transposedPart', part: 'A' }] });
    expect(out.barstock).toContain('| C | F |');
  });

  it('reads a change of instrument in the middle of a bar: only the chords after it move', () => {
    const out = convert({
      title: 'Mid Bar Change',
      bars: [
        { chords: [{ root: 'C' }] },
        {
          midTranspose: { beat: 2, chromatic: -2, diatonic: -1 },
          chords: [{ root: 'F' }, { root: 'A', kind: 'minor', beat: 2 }],
        },
        { chords: [{ root: 'D', kind: 'dominant' }] },
      ],
    });
    expect(out).toMatchObject({ key: 'C', part: null });
    expect(out.barstock).toContain('| C | F Gm | C7 |');
  });

  it('reads a change to a part an octave away (an octave-change on the new transposition)', () => {
    const out = convert({
      title: 'To Bass Clarinet',
      bars: [{ chords: [{ root: 'C' }] }, { fifths: 2, transpose: { chromatic: -2, diatonic: -1, octave: -1 }, chords: [{ root: 'D' }, { root: 'E', kind: 'minor', beat: 2 }] }],
    });
    expect(out).toMatchObject({ key: 'C', part: null, notes: [] });
    expect(out.barstock).toContain('| C | C Dm |');
  });

  it('reads a concert part that changes to Bb: the first bars stay as written', () => {
    const out = convert({
      title: 'Concert Then Bb',
      transpose: { chromatic: 0 },
      bars: [{ chords: [{ root: 'C' }] }, { fifths: 2, transpose: { chromatic: -2, diatonic: -1 }, chords: [{ root: 'A' }] }],
    });
    expect(out).toMatchObject({ key: 'C', part: null, notes: [] });
    expect(out.barstock).toContain('| C | G |');
  });

  it('reads degree spellings to their names, and a removed degree as removed', () => {
    const out = convert({
      title: 'Degrees',
      bars: [
        { chords: [{ root: 'Eb', kind: 'suspended-fourth', degrees: [[7, 0], [9, 0]] }] },
        { chords: [{ root: 'C', kind: 'major', degrees: [[2, 0]] }] },
        { chords: [{ root: 'F', kind: 'major', degrees: [[9, 0, 'subtract']] }] },
      ],
    });
    expect(out.barstock).toContain('| Eb9sus4 | Cadd2 | F |');
    expect(out.notes).toEqual([{ kind: 'chordSimplified', bar: 3, chord: 'F' }]);
  });

  it('leaves chords written as numerals out, with one note for the file', () => {
    const out = convert({
      title: 'Numbers',
      bars: [
        { chords: [{ root: 'C' }] },
        { chords: [{ root: null, numeral: '5', kind: 'dominant' }] },
        { chords: [{ root: 'F' }] },
        { chords: [{ root: null, function: 'IV' }] },
      ],
    });
    expect(out.barstock).toContain('| C | - | F | - |');
    expect(out.notes).toEqual([{ kind: 'numeralChords' }]);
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

  it('takes the fallback title when the file is titled with a placeholder', () => {
    const out = convert({ title: 'Untitled score', composer: 'Composer / arranger', bars: [{ chords: [{ root: 'C' }] }] }, 'From File Name');
    expect(out.title).toBe('From File Name');
    expect(out.composer).toBeNull();
    expect(out.barstock).not.toContain('Untitled');
    expect(out.barstock).not.toContain('Author:');
  });

  it('writes a chord on the pickup bar as a comment line, in concert, with a note', () => {
    const out = convert({
      title: 'Pickup Chord',
      transpose: { chromatic: -2, diatonic: -1 },
      fifths: 2,
      bars: [
        { implicit: true, quarters: 1, chords: [{ root: 'A', kind: 'dominant' }] },
        { chords: [{ root: 'D' }] },
      ],
    });
    const body = out.barstock.split('\n').slice(4);
    expect(body).toEqual(['# Pickup: G7', '', '| C |']);
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }, { kind: 'pickupChord', bar: 1 }]);
  });

  it('names every chord of the pickup on the one comment line', () => {
    const out = convert({
      title: 'Two Pickup Chords',
      bars: [
        { implicit: true, quarters: 2, chords: [{ root: 'D', kind: 'minor-seventh' }, { root: 'G', kind: 'dominant', beat: 1 }] },
        { chords: [{ root: 'C' }] },
      ],
    });
    expect(out.barstock).toContain('# Pickup: Dm7 G7');
    expect(out.notes).toEqual([{ kind: 'pickupChord', bar: 1 }]);
  });

  it('moves a section mark on the pickup to bar 1; a pickup with no chord has no note', () => {
    const out = convert({ title: 'Pickup Mark', bars: [{ implicit: true, quarters: 1, rehearsal: 'A' }, { chords: [{ root: 'C' }] }, { chords: [{ root: 'F' }] }] });
    expect(out.barstock.split('\n').slice(4)).toEqual(['[A]', '| C | F |']);
    expect(out.notes).toEqual([]);
  });

  it('reads a pickup written as a full bar as the pickup: no empty row, bars counted from the next', () => {
    const out = convert({
      title: 'Full Bar Pickup',
      bars: [{ soundFrom: 3.75 }, { chords: [{ root: 'C' }] }, { chords: [{ root: 'F' }] }, { chords: [{ root: 'G' }] }, { chords: [{ root: 'C' }] }],
    });
    expect(out.barstock.split('\n').slice(4)).toEqual(['| C | F | G | C |']);
    expect(out.barstock).not.toContain('| - |');
  });

  it('writes the word on a full-bar pickup before the first caret, as it writes an implicit pickup\'s', () => {
    const after = [{ chords: [{ root: 'C' }], lyrics: { v1: ['one'] } }, { chords: [{ root: 'F' }] }];
    const full = convert({ title: 'Pickup Word', bars: [{ soundFrom: 3, lyrics: { v1: ['', '', '', 'la'] } }, ...after] });
    const implicit = convert({ title: 'Pickup Word', bars: [{ implicit: true, quarters: 1, lyrics: { v1: ['la'] } }, ...after] });
    const lines = full.barstock.split('\n');
    expect(lines.some((l) => /^la\s*\^\s*one/.test(l))).toBe(true);
    expect(full.barstock).toBe(implicit.barstock);
  });

  it('notes a third verse under a repeat played twice', () => {
    const out = convert({
      title: 'Three Verses',
      bars: [
        { chords: [{ root: 'C' }], lyrics: { v1: ['one'], v2: ['two'], v3: ['three'] } },
        { chords: [{ root: 'F' }], backward: true },
      ],
    });
    expect(out.barstock).not.toContain('three');
    expect(out.barstock).toContain('two');
    expect(out.notes).toEqual([{ kind: 'versesNotPlaced', bar: 1 }]);
  });

  it('notes a second verse with no repeat to sing it on, at its first bar', () => {
    const out = convert({
      title: 'Stacked Verses',
      bars: [
        { chords: [{ root: 'C' }], lyrics: { v1: ['one'] } },
        { chords: [{ root: 'F' }], lyrics: { v1: ['two'], v2: ['red'] } },
        { chords: [{ root: 'G' }], lyrics: { v2: ['blue'] } },
      ],
    });
    expect(out.notes).toEqual([{ kind: 'versesNotPlaced', bar: 2 }]);
  });

  it('has no verse note when each verse has its pass, the pickup included', () => {
    const out = convert({
      title: 'Verses Fit',
      bars: [
        { implicit: true, quarters: 1, lyrics: { v1: ['a'], v2: ['and'] } },
        { chords: [{ root: 'C' }], lyrics: { v1: ['one'], v2: ['two'] } },
        { chords: [{ root: 'F' }], backward: true },
      ],
    });
    expect(out.notes).toEqual([]);
  });

  it('plays a repeat marked to run a million times eight times, with a note', () => {
    const out = convert({ title: 'Many', bars: [{ chords: [{ root: 'C' }] }, { chords: [{ root: 'F' }], backward: 1000000 }] });
    expect(out.barstock.split('\n').filter((l) => l.startsWith('|'))).toHaveLength(4);
    expect(out.notes).toEqual([{ kind: 'endingsUnclear', bar: 2 }]);
  });

  it('reads an octave-only transposition as a concert part', () => {
    const out = convert({ title: 'Guitar', fifths: 2, transpose: { chromatic: -12 }, bars: [{ chords: [{ root: 'D' }] }] });
    expect(out).toMatchObject({ key: 'D', part: null, notes: [] });
    expect(out.barstock).toContain('| D |');
  });

  it('keeps the written key of a concert part: six and seven sharps stay sharps', () => {
    expect(convert({ title: 'Sharp', fifths: 6, bars: [{ chords: [{ root: 'F#' }] }] }).barstock).toContain('Key: F#');
    expect(convert({ title: 'Sharper', fifths: 7, bars: [{ chords: [{ root: 'C#' }] }] }).key).toBe('C#');
    expect(convert({ title: 'Flat', fifths: -6, bars: [{ chords: [{ root: 'Gb' }] }] }).key).toBe('Gb');
  });

  it('moves a minor-key Bb part to concert, end to end', () => {
    const out = convert({
      title: 'Minor Part',
      fifths: 1,
      mode: 'minor',
      transpose: { chromatic: -2, diatonic: -1 },
      bars: [
        { chords: [{ root: 'E', kind: 'minor-seventh' }] },
        { chords: [{ root: 'F#', kind: 'half-diminished' }, { root: 'B', kind: 'dominant', beat: 2 }] },
        { chords: [{ root: 'E', kind: 'minor' }] },
      ],
    });
    expect(out.key).toBe('Dm');
    expect(out.part).toBe('Bb');
    expect(out.barstock).toContain('Key: Dm');
    expect(out.barstock).toContain('| Dm7 | Em7b5 A7 | Dm |');
    expect(out.notes).toEqual([{ kind: 'transposedPart', part: 'Bb' }]);
  });

  it('reads a contrabass part (a tone and two octaves down) as a Bb part, a tone lower in concert', () => {
    const score: FixtureScore = { title: 'Contrabass', fifths: 2, transpose: { chromatic: -2, diatonic: -1 }, bars: [{ chords: [{ root: 'D' }] }] };
    const xml = musicXmlFixture(score).replace('<chromatic>-2</chromatic>', '<chromatic>-2</chromatic><octave-change>-2</octave-change>');
    const read = readMusicXml(new DOMParser().parseFromString(xml, 'application/xml'));
    if (!read.ok) throw new Error('not read');
    const out = musicXmlToBarstock(read);
    const plain = convert(score);
    expect(out).toMatchObject({ key: 'C', part: 'Bb', notes: [{ kind: 'transposedPart', part: 'Bb' }] });
    expect(out.barstock).toContain('| C |');
    expect(out.barstock).toBe(plain.barstock);
  });

  it('reads a bass clarinet (a ninth down) as a Bb part, spelled in flats', () => {
    const out = convert({ title: 'Bass Clarinet', fifths: 2, transpose: { chromatic: -14, diatonic: -8 }, bars: [{ chords: [{ root: 'D' }, { root: 'F#', kind: 'minor', beat: 2 }] }] });
    expect(out).toMatchObject({ key: 'C', part: 'Bb' });
    expect(out.barstock).toContain('| C Em |');
  });

  describe('a chord with an inversion and no bass', () => {
    it('is written over its third, fifth or seventh', () => {
      const out = convert({
        title: 'Inversions',
        bars: [
          { chords: [{ root: 'C', inversion: 1 }, { root: 'C', kind: 'minor', inversion: 1, beat: 2 }] },
          { chords: [{ root: 'F#', kind: 'minor-seventh', inversion: 3 }, { root: 'Bb', inversion: 1, beat: 2 }] },
          { chords: [{ root: 'Db', inversion: 1 }, { root: 'D#', kind: 'minor', inversion: 1, beat: 2 }] },
          { chords: [{ root: 'C', inversion: 2 }, { root: 'C', inversion: 0, beat: 2 }] },
        ],
      });
      expect(out.barstock).toContain('| C/E Cm/Eb | F#m7/E Bb/D | Db/F D#m/F# | C/G C |');
      expect(out.notes).toEqual([]);
    });

    it('reads a diminished and an augmented triad, and a dominant seventh in each inversion', () => {
      const out = convert({
        title: 'Inversions',
        bars: [
          { chords: [{ root: 'C', kind: 'diminished', inversion: 1 }, { root: 'C', kind: 'diminished', inversion: 2, beat: 2 }] },
          { chords: [{ root: 'C', kind: 'augmented', inversion: 1 }, { root: 'C', kind: 'augmented', inversion: 2, beat: 2 }] },
          { chords: [{ root: 'G', kind: 'dominant', inversion: 1 }, { root: 'G', kind: 'dominant', inversion: 2, beat: 2 }] },
          { chords: [{ root: 'G', kind: 'dominant', inversion: 3 }, { root: 'G', kind: 'dominant', degrees: [[5, -1]], inversion: 2, beat: 2 }] },
        ],
      });
      expect(out.barstock).toContain('| Cdim/Eb Cdim/Gb | Caug/E Caug/G# | G7/B G7/D | G7/F G7b5/Db |');
      expect(out.notes).toEqual([]);
    });

    it('a bass note wins over the inversion', () => {
      const out = convert({ title: 'Bass Wins', bars: [{ chords: [{ root: 'C', bass: 'G', inversion: 1 }] }] });
      expect(out.barstock).toContain('| C/G |');
      expect(out.notes).toEqual([]);
    });

    it('moves the bass to concert with the root', () => {
      const out = convert({
        title: 'Clarinet Part',
        fifths: 2,
        transpose: { chromatic: -2, diatonic: -1 },
        bars: [{ chords: [{ root: 'D', inversion: 1 }, { root: 'A', kind: 'dominant', inversion: 3, beat: 2 }] }],
      });
      expect(out.barstock).toContain('| C/E G7/F |');
    });

    it('respells a bass the interval gives a doubled accidental', () => {
      const out = convert({
        title: 'Doubled',
        bars: [{ chords: [{ root: 'C', kind: 'diminished-seventh', inversion: 3 }, { root: 'C#', kind: 'augmented', inversion: 2, beat: 2 }] }],
      });
      expect(out.barstock).toContain('| Cdim7/A C#aug/A |');
      expect(out.notes).toEqual([]);
    });

    it('keeps the root position and says so where the chord has no such note', () => {
      const out = convert({
        title: 'Not Named',
        bars: [
          { chords: [{ root: 'C', inversion: 3 }] },
          { chords: [{ root: 'D', kind: 'suspended-fourth', inversion: 1 }] },
          { chords: [{ root: 'E', kind: 'power', inversion: 1 }] },
          { chords: [{ root: 'F', kind: 'dominant', inversion: 4 }] },
          { chords: [{ root: 'G', kind: 'minor', inversion: 'first' }] },
          { chords: [{ root: 'A', kind: 'minor', inversion: -1 }] },
        ],
      });
      expect(out.barstock).toContain('| C | Dsus4 | E5 | F7 |\n| Gm | Am |');
      expect(out.notes).toEqual([
        { kind: 'inversionNotRead', bar: 1, chord: 'C' },
        { kind: 'inversionNotRead', bar: 2, chord: 'Dsus4' },
        { kind: 'inversionNotRead', bar: 3, chord: 'E5' },
        { kind: 'inversionNotRead', bar: 4, chord: 'F7' },
        { kind: 'inversionNotRead', bar: 5, chord: 'Gm' },
        { kind: 'inversionNotRead', bar: 6, chord: 'Am' },
      ]);
    });

    it('does not guess the bass of a chord it wrote more simply: an unknown kind, degrees with no name', () => {
      const out = convert({
        title: 'Simplified',
        bars: [
          { chords: [{ root: 'C', kind: 'Tristan', inversion: 1 }] },
          { chords: [{ root: 'D', kind: 'dominant', degrees: [[5, -1], [13, -1]], inversion: 2 }] },
        ],
      });
      expect(out.barstock).toContain('| C | D7 |');
      expect(out.notes).toEqual([
        { kind: 'chordSimplified', bar: 1, chord: 'C' },
        { kind: 'inversionNotRead', bar: 1, chord: 'C' },
        { kind: 'chordSimplified', bar: 2, chord: 'D7' },
        { kind: 'inversionNotRead', bar: 2, chord: 'D7' },
      ]);
    });

    it('reads the inversion of a chord written as text', () => {
      const out = convert({
        title: 'As Text',
        bars: [
          { chords: [{ root: 'F', kind: '', kindText: '-7', inversion: 1 }] },
          { chords: [{ root: null, text: 'G7', inversion: 3 }] },
          { chords: [{ root: null, text: 'C/E', inversion: 2 }] },
        ],
      });
      expect(out.barstock).toContain('| Fm7/Ab | G7/F | C/E |');
      expect(out.notes).toEqual([]);
    });

    it('writes a chart the BarStock parser reads back', () => {
      const out = convert({ title: 'Read Back', bars: [{ chords: [{ root: 'C', kind: 'minor', inversion: 1 }] }] });
      const chart = parseChartTs(out.barstock);
      expect(JSON.stringify(chart.sections)).toContain('Eb');
    });
  });

  it('writes a pickup, anticipations and a held chord of a bar of several chords end to end', () => {
    const two = (a: string, ak: string | undefined, b: string, bk?: string, bd?: [number, number][]) => ({
      chords: [{ root: a, kind: ak }, { root: b, kind: bk, degrees: bd, beat: 2 }],
    });
    const out = convert({
      title: 'Push Tune',
      bars: [
        { soundFrom: 3.75 },
        { forward: true, ...two('C', undefined, 'A', 'minor') },
        two('D', 'minor', 'G'),
        two('C', undefined, 'A', 'minor'),
        two('D', 'minor', 'G', 'dominant'),
        two('C', 'dominant', 'C', 'augmented', [[7, 0]]),
        two('F', undefined, 'F', 'minor-sixth'),
        {
          endingStart: ['1'],
          chords: [{ root: 'C' }, { root: 'A', kind: 'minor-seventh', beat: 1.75 }, { root: 'D', kind: 'minor-seventh', beat: 3.75 }],
        },
        { chords: [{ root: 'G', beat: 2 }], endingStop: '1', backward: true },
        {
          endingStart: ['2'],
          chords: [{ root: 'C' }, { root: 'G', beat: 1.75 }, { root: 'C', beat: 3.75 }],
        },
        { endingStop: '2' },
      ],
    });
    expect(out.barstock.split('\n').slice(4)).toEqual([
      '| C Am | Dm G | C Am | Dm G7 |',
      '| C7 C7#5 | F Fm6 | C / >Am7 / | >Dm7 / G / |',
      '| C Am | Dm G | C Am | Dm G7 |',
      '| C7 C7#5 | F Fm6 | C / >G / | >C |',
    ]);
  });

  it('names the held chord on an empty bar after a bar of several chords, and keeps the repeat sign after one chord', () => {
    const out = convert({
      title: 'Held Tune',
      bars: [{ chords: [{ root: 'C' }, { root: 'A', kind: 'minor', beat: 2 }] }, {}, {}, { chords: [{ root: 'F' }] }, {}],
    });
    expect(out.barstock.split('\n').slice(4)).toEqual(['| C Am | Am | % | F |', '| % |']);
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
