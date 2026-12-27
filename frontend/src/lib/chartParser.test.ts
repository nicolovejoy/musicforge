import { describe, it, expect } from 'vitest';
import {
  parseChart,
  parseHeaderFields,
  parseSlot,
  transposeChord,
  transposeContent,
  prettyChord,
  validateChord,
  validateChartChords,
} from './chartParser';

describe('parseHeaderFields', () => {
  it('extracts all four header fields', () => {
    const input = 'Title: Morning Coffee Blues\nKey: Bb\nTempo: 120\nTime: 4/4\n';
    const h = parseHeaderFields(input);
    expect(h.title).toBe('Morning Coffee Blues');
    expect(h.key).toBe('Bb');
    expect(h.tempo).toBe(120);
    expect(h.timeSignature).toBe('4/4');
  });

  it('is case-insensitive', () => {
    const h = parseHeaderFields('TITLE: Foo\nKEY: Am\nTEMPO: 90\nTIME: 3/4');
    expect(h.title).toBe('Foo');
    expect(h.key).toBe('Am');
    expect(h.tempo).toBe(90);
    expect(h.timeSignature).toBe('3/4');
  });

  it('defaults missing fields', () => {
    const h = parseHeaderFields('Title: Just a Title');
    expect(h.title).toBe('Just a Title');
    expect(h.key).toBe('');
    expect(h.tempo).toBeNull();
    expect(h.timeSignature).toBe('4/4');
  });

  it('handles non-numeric tempo gracefully', () => {
    const h = parseHeaderFields('Tempo: fast');
    expect(h.tempo).toBeNull();
  });

  it('parses author field', () => {
    const h = parseHeaderFields('Author: Thelonious Monk');
    expect(h.author).toBe('Thelonious Monk');
  });

  it('normalizes "C minor" to "Cm"', () => {
    expect(parseHeaderFields('Key: C minor').key).toBe('Cm');
  });

  it('normalizes "Bb major" to "Bb"', () => {
    expect(parseHeaderFields('Key: Bb major').key).toBe('Bb');
  });
});

describe('parseChart', () => {
  const EXAMPLE = `Title: Morning Coffee Blues
Key: Bb
Tempo: 120
Time: 4/4

[Verse]
| Bb7 | Eb7 | Bb7 | %  |
Woke up this morning with a
| Eb7 | %   | Bb7 | %  |
cup of something strong

[Chorus]
| F7  | Eb7 | Bb7 | F7 |`;

  it('parses headers from full chart', () => {
    const chart = parseChart(EXAMPLE);
    expect(chart.title).toBe('Morning Coffee Blues');
    expect(chart.key).toBe('Bb');
    expect(chart.tempo).toBe(120);
    expect(chart.timeSignature).toBe('4/4');
  });

  it('identifies section markers', () => {
    const chart = parseChart(EXAMPLE);
    expect(chart.sections).toHaveLength(2);
    expect(chart.sections[0].name).toBe('Verse');
    expect(chart.sections[1].name).toBe('Chorus');
  });

  it('parses bar lines into chord arrays', () => {
    const chart = parseChart(EXAMPLE);
    const firstBar = chart.sections[0].lines[0];
    expect(firstBar.type).toBe('bars');
    expect(firstBar.chords).toEqual(['Bb7', 'Eb7', 'Bb7', '%']);
  });

  it('identifies lyric lines', () => {
    const chart = parseChart(EXAMPLE);
    const lyric = chart.sections[0].lines[1];
    expect(lyric.type).toBe('lyrics');
    expect(lyric.content).toBe('Woke up this morning with a');
  });

  it('preserves % repeat symbol in chords', () => {
    const chart = parseChart(EXAMPLE);
    const secondBar = chart.sections[0].lines[2];
    expect(secondBar.chords).toContain('%');
  });

  it('splits multiple chords within a bar cell', () => {
    const chart = parseChart('[A]\n| E9 E7b9 | Ab |');
    const line = chart.sections[0].lines[0];
    expect(line.chords).toEqual(['E9', 'E7b9', 'Ab']);
  });

  it('handles up to four chords in a single bar cell', () => {
    const chart = parseChart('| C Am F G |');
    expect(chart.sections[0].lines[0].chords).toEqual(['C', 'Am', 'F', 'G']);
  });

  it('keeps an interior chordless bar as an empty measure, not zero measures', () => {
    // "|A||" is 3 pipes -> 2 bars: "A" then an empty bar. Only the wrapper
    // segments (before the first pipe, after the last) should be dropped.
    const chart = parseChart('[A]\n|A||\nsome words');
    const bars = chart.sections[0].lines[0];
    expect(bars.type).toBe('bars');
    expect(bars.measures).toHaveLength(2);
    expect(bars.measures![1].slots).toEqual([{ chord: '' }]);
  });

  it('gives an all-chordless bar line real (empty) measures instead of none', () => {
    // "|||" is 3 pipes -> 2 empty bars — NOT zero measures. Previously the
    // wrapper-stripping filter dropped every empty cell indiscriminately,
    // so a fully chordless line vanished entirely and any lyric paired
    // with it had nowhere to render (silent data loss).
    const chart = parseChart('[A]\n|||\nsome words');
    const bars = chart.sections[0].lines[0];
    expect(bars.measures).toHaveLength(2);
    expect(bars.chords).toEqual(['', '']);
  });

  it('handles chart with no sections', () => {
    const chart = parseChart('| C | G | Am | F |');
    expect(chart.sections).toHaveLength(1);
    expect(chart.sections[0].name).toBe('');
    expect(chart.sections[0].lines[0].chords).toEqual(['C', 'G', 'Am', 'F']);
  });

  it('handles empty input', () => {
    const chart = parseChart('');
    expect(chart.sections).toHaveLength(0);
    expect(chart.title).toBe('');
  });

  it('skips blank lines', () => {
    const chart = parseChart('[Verse]\n\n| C | G |\n\nsome lyrics');
    expect(chart.sections[0].lines).toHaveLength(2);
  });

  it('skips comment lines starting with #', () => {
    const chart = parseChart('[Verse]\n# this is a comment\n| C | G |\nsome lyrics\n# another comment');
    expect(chart.sections[0].lines).toHaveLength(2);
    expect(chart.sections[0].lines[0].type).toBe('bars');
    expect(chart.sections[0].lines[1].type).toBe('lyrics');
  });

  it('does not treat # mid-line as a comment', () => {
    const chart = parseChart('[A]\n| C#m7 | F# |');
    expect(chart.sections[0].lines[0].chords).toEqual(['C#m7', 'F#']);
  });

  it('round-trips the example chart structure', () => {
    const chart = parseChart(EXAMPLE);
    // Verse: bar, lyric, bar, lyric = 4 lines
    expect(chart.sections[0].lines).toHaveLength(4);
    // Chorus: 1 bar line
    expect(chart.sections[1].lines).toHaveLength(1);
  });

  it('parses semicolon as break type', () => {
    const chart = parseChart('[Verse]\n| C | G |\n;\n| Am | F |');
    const lines = chart.sections[0].lines;
    expect(lines).toHaveLength(3);
    expect(lines[1].type).toBe('break');
    expect(lines[1].content).toBe(';');
  });

  it('applies chord inheritance for repeated section labels', () => {
    const input = [
      '[1]',
      '| C | Am | F | G |',
      '[2]',
      '| Dm | Em | Am | G |',
      '[1]',
      'Second time around',
    ].join('\n');

    const chart = parseChart(input);
    const secondOne = chart.sections[2];
    expect(secondOne.name).toBe('1');
    expect(secondOne.lines).toHaveLength(1);
    expect(secondOne.lines[0].type).toBe('lyrics');
    expect(secondOne.inheritedChords).toBeDefined();
    expect(secondOne.inheritedChords).toHaveLength(1);
    expect(secondOne.inheritedChords![0].chords).toEqual(['C', 'Am', 'F', 'G']);
  });

  it('applies parent inheritance for dotted section names', () => {
    const input = [
      '[1]',
      '| C | Am | F | G |',
      '[1.1]',
      'Variation lyrics',
    ].join('\n');

    const chart = parseChart(input);
    const variation = chart.sections[1];
    expect(variation.name).toBe('1.1');
    expect(variation.inheritedChords).toBeDefined();
    expect(variation.inheritedChords![0].chords).toEqual(['C', 'Am', 'F', 'G']);
  });

  it('does not set inheritedChords when section defines its own bars', () => {
    const input = [
      '[1]',
      '| C | Am |',
      '[1]',
      '| Dm | G |',
    ].join('\n');

    const chart = parseChart(input);
    const secondOne = chart.sections[1];
    expect(secondOne.inheritedChords).toBeUndefined();
    expect(secondOne.lines[0].chords).toEqual(['Dm', 'G']);
  });
});

describe('transposeContent', () => {
  it('transposes chords and updates Key header', () => {
    const input = `Title: Test
Key: C
Tempo: 120
Time: 4/4

[Verse]
| C | Am | F | G |
^Some lyrics ^here`;
    const result = transposeContent(input, 'C', 'D');
    expect(result).toContain('Key: D');
    expect(result).toContain('| D | Bm | G | A |');
    expect(result).toContain('^Some lyrics ^here');
  });

  it('handles slash chords', () => {
    const input = `Key: G
[1]
| Cmaj7/E | Am7/G |`;
    const result = transposeContent(input, 'G', 'A');
    expect(result).toContain('Key: A');
    expect(result).toContain('Dmaj7/F#');
    expect(result).toContain('Bm7/A');
  });

  it('transposes multiple chords within a bar cell', () => {
    const input = `Key: C
[1]
| E9 E7b9 | Ab |`;
    const result = transposeContent(input, 'C', 'D');
    expect(result).toContain('| F#9 F#7b9 | Bb |');
  });

  it('leaves % repeats unchanged', () => {
    const input = `Key: C
[1]
| C | % | F | % |`;
    const result = transposeContent(input, 'C', 'Eb');
    expect(result).toContain('| Eb | % | Ab | % |');
  });
});

// ---------------------------------------------------------------------------
// transposeChord
// ---------------------------------------------------------------------------

describe('transposeChord', () => {
  it('transposes C up 2 semitones to D', () => {
    expect(transposeChord('C', 'C', 'D')).toBe('D');
  });

  it('transposes to a flat key', () => {
    // C -> Eb is +3; Eb prefers flats
    expect(transposeChord('Cmaj7', 'C', 'Eb')).toBe('Ebmaj7');
  });

  it('transposes to a sharp key', () => {
    // F in key C -> key A: +9 semitones, F(5)+9=14%12=2 -> D
    expect(transposeChord('F', 'C', 'A')).toBe('D');
  });

  it('transposes bass notes', () => {
    expect(transposeChord('C/E', 'C', 'G')).toBe('G/B');
  });

  it('returns % unchanged', () => {
    expect(transposeChord('%', 'C', 'D')).toBe('%');
  });

  it('returns dash unchanged', () => {
    expect(transposeChord('-', 'C', 'D')).toBe('-');
  });

  it('returns empty string unchanged', () => {
    expect(transposeChord('', 'C', 'D')).toBe('');
  });

  it('returns chord unchanged when fromKey equals toKey', () => {
    expect(transposeChord('Am7', 'C', 'C')).toBe('Am7');
  });

  it('handles flat roots', () => {
    // Bb7 from F to G: +2 semitones; Bb(10)+2=12%12=0 -> C
    expect(transposeChord('Bb7', 'F', 'G')).toBe('C7');
  });

  it('handles sharp roots', () => {
    // F#m from G to A: +2 semitones; F#(6)+2=8 -> G# (A has 3 sharps, prefers sharps)
    expect(transposeChord('F#m', 'G', 'A')).toBe('G#m');
  });

  it('uses flat spelling for chromatic chords in sharp keys (G, D)', () => {
    // E9 from Ab to G: tritone sub should be Eb9, not D#9
    expect(transposeChord('E9', 'Ab', 'G')).toBe('Eb9');
    // C→G transposes F#m: F#(6)+7=1 → C# (diatonic sharp preserved in G)
    expect(transposeChord('F#m', 'C', 'G')).toBe('C#m');
  });

  it('handles minor keys', () => {
    // E7 from Am to Dm: +5 semitones; E(4)+5=9 -> A (Dm prefers flats)
    expect(transposeChord('E7', 'Am', 'Dm')).toBe('A7');
  });

  it('transposes bass note accidentals', () => {
    // Dm7/Bb from F to G: +2; D->E, Bb->C
    expect(transposeChord('Dm7/Bb', 'F', 'G')).toBe('Em7/C');
  });
});

// ---------------------------------------------------------------------------
// prettyChord
// ---------------------------------------------------------------------------

describe('prettyChord', () => {
  it('converts flat to unicode', () => {
    const result = prettyChord('Bb7');
    expect(result.root).toBe('B\u266D');
    expect(result.quality).toBe('7');
    expect(result.bass).toBeUndefined();
  });

  it('converts sharp to unicode', () => {
    const result = prettyChord('F#m');
    expect(result.root).toBe('F\u266F');
    expect(result.quality).toBe('m');
  });

  it('splits bass note from quality', () => {
    const result = prettyChord('Cmaj7/E');
    expect(result.root).toBe('C');
    expect(result.quality).toBe('maj7');
    expect(result.bass).toBe('E');
  });

  it('converts bass note accidentals to unicode', () => {
    const result = prettyChord('Dm7/Bb');
    expect(result.root).toBe('D');
    expect(result.quality).toBe('m7');
    expect(result.bass).toBe('B\u266D');
  });

  it('handles % repeat', () => {
    const result = prettyChord('%');
    expect(result.root).toBe('%');
    expect(result.quality).toBe('');
  });

  it('handles dash', () => {
    const result = prettyChord('-');
    expect(result.root).toBe('-');
    expect(result.quality).toBe('');
  });

  it('handles empty string', () => {
    const result = prettyChord('');
    expect(result.root).toBe('');
    expect(result.quality).toBe('');
  });

  it('handles plain root with no quality', () => {
    const result = prettyChord('C');
    expect(result.root).toBe('C');
    expect(result.quality).toBe('');
    expect(result.bass).toBeUndefined();
  });

  it('normalizes Unicode ♭ input to pretty output', () => {
    const result = prettyChord('B♭7');
    expect(result.root).toBe('B\u266D');
    expect(result.quality).toBe('7');
  });

  it('normalizes Unicode ♯ input to pretty output', () => {
    const result = prettyChord('F♯m');
    expect(result.root).toBe('F\u266F');
    expect(result.quality).toBe('m');
  });

  it('converts flat in quality to unicode (b5)', () => {
    const result = prettyChord('Bbm7b5');
    expect(result.root).toBe('B\u266D');
    expect(result.quality).toBe('m7\u266D5');
  });

  it('converts sharp in quality to unicode (#9)', () => {
    const result = prettyChord('C7#9');
    expect(result.root).toBe('C');
    expect(result.quality).toBe('7\u266F9');
  });

  it('converts multiple accidentals in quality', () => {
    const result = prettyChord('Ab7#11');
    expect(result.root).toBe('A\u266D');
    expect(result.quality).toBe('7\u266F11');
  });
});

// ---------------------------------------------------------------------------
// validateChord
// ---------------------------------------------------------------------------

describe('validateChord', () => {
  it('returns null for valid chords', () => {
    expect(validateChord('Cmaj7')).toBeNull();
    expect(validateChord('Dm7')).toBeNull();
    expect(validateChord('G7')).toBeNull();
    expect(validateChord('Am')).toBeNull();
    expect(validateChord('Bb7sus4')).toBeNull();
    expect(validateChord('F#m7b5')).toBeNull();
  });

  it('returns null for special tokens', () => {
    expect(validateChord('%')).toBeNull();
    expect(validateChord('-')).toBeNull();
    expect(validateChord('')).toBeNull();
  });

  it('returns warning with message for unrecognized quality', () => {
    const result = validateChord('Cxyz');
    expect(result).not.toBeNull();
    expect(result!.chord).toBe('Cxyz');
    expect(result!.message).toContain('Unrecognized');
  });

  it('suggests prepending 7 for qualities starting with b/# + digit', () => {
    // Gb#9 -> root "Gb", quality "#9" -> heuristic prepends 7 -> "7#9" is valid
    const result = validateChord('Gb#9');
    expect(result).not.toBeNull();
    expect(result!.suggestions).toContain('Gb7#9');
  });

  it('returns empty suggestions for completely unknown quality', () => {
    const result = validateChord('Cbanana');
    expect(result).not.toBeNull();
    expect(result!.suggestions).toEqual([]);
  });

  it('returns warning for non-note text', () => {
    const result = validateChord('xyz');
    expect(result).not.toBeNull();
    expect(result!.suggestions).toEqual([]);
  });

  it('validates chords with bass notes', () => {
    expect(validateChord('Cmaj7/E')).toBeNull();
    expect(validateChord('Dm7/A')).toBeNull();
  });

  it('validates common jazz voicings', () => {
    expect(validateChord('C6')).toBeNull();
    expect(validateChord('Dm9')).toBeNull();
    expect(validateChord('G13')).toBeNull();
    expect(validateChord('Abmaj9')).toBeNull();
    expect(validateChord('Bm7b5')).toBeNull();
  });

  it('normalizes Unicode ♭ to ASCII b before validation', () => {
    expect(validateChord('B♭7')).toBeNull();
    expect(validateChord('E♭m7')).toBeNull();
  });

  it('normalizes Unicode ♯ to ASCII # before validation', () => {
    expect(validateChord('F♯m')).toBeNull();
    expect(validateChord('C♯m7b5')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// validateChartChords
// ---------------------------------------------------------------------------

describe('validateChartChords', () => {
  it('returns warnings for invalid chords in a parsed chart', () => {
    const chart = parseChart('[A]\n| Cmaj7 | Dxyz | G7 |');
    const warnings = validateChartChords(chart);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].chord).toBe('Dxyz');
  });

  it('returns empty array when all chords are valid', () => {
    const chart = parseChart('[A]\n| Cmaj7 | Dm7 | G7 | Cmaj7 |');
    expect(validateChartChords(chart)).toEqual([]);
  });

  it('does not drop chords when lyric has fewer carets than chords', () => {
    // 4 chords but only 3 ^ marks — the 4th chord (F) must still be parsed
    const chart = parseChart('[A]\n| C | G | Am | F |\n^hello ^world ^goodbye');
    const section = chart.sections[0];
    expect(section.lines[0].chords).toEqual(['C', 'G', 'Am', 'F']);
    expect(section.lines[1].type).toBe('lyrics');
    // The lyric line has 3 caret segments; rendering is handled by ChordLyricPair
    // which pads aligned to match chords.length — the parser itself preserves all 4 chords
  });

  it('validates chords in inherited sections too', () => {
    const input = [
      '[1]',
      '| Cxyz | Am |',
      '[2]',
      '| Dm7 | G7 |',
      '[1]',
      'repeat lyrics',
    ].join('\n');

    const chart = parseChart(input);
    const warnings = validateChartChords(chart);
    // Cxyz appears in section [1] definition AND inherited by second [1]
    expect(warnings.length).toBeGreaterThanOrEqual(2);
    expect(warnings.every(w => w.chord === 'Cxyz')).toBe(true);
  });
});

describe('measures (structured bar data)', () => {
  it('produces one measure per bar cell', () => {
    const chart = parseChart('[A]\n| C | Am | F | G |');
    const line = chart.sections[0].lines[0];
    expect(line.measures).toHaveLength(4);
    expect(line.measures!.map(m => m.slots.length)).toEqual([1, 1, 1, 1]);
    expect(line.measures![0].slots[0].chord).toBe('C');
    expect(line.measures![3].slots[0].chord).toBe('G');
  });

  it('preserves multiple chords per measure', () => {
    const chart = parseChart('[A]\n| F7 Eb7 | Bb7 |');
    const line = chart.sections[0].lines[0];
    expect(line.measures).toHaveLength(2);
    expect(line.measures![0].slots).toEqual([
      { chord: 'F7' },
      { chord: 'Eb7' },
    ]);
    expect(line.measures![1].slots).toEqual([{ chord: 'Bb7' }]);
  });

  it('handles slash beats within a measure', () => {
    const chart = parseChart('[A]\n| Cm7 / / F7 |');
    const line = chart.sections[0].lines[0];
    expect(line.measures).toHaveLength(1);
    expect(line.measures![0].slots).toEqual([
      { chord: 'Cm7' },
      { chord: '/' },
      { chord: '/' },
      { chord: 'F7' },
    ]);
  });

  it('passes through % and - as slot chords', () => {
    const chart = parseChart('[A]\n| C | % | - | G |');
    const line = chart.sections[0].lines[0];
    expect(line.measures![1].slots[0].chord).toBe('%');
    expect(line.measures![2].slots[0].chord).toBe('-');
  });

  it('keeps chords[] backward compat as flat array', () => {
    const chart = parseChart('[A]\n| F7 Eb7 | Bb7 |');
    const line = chart.sections[0].lines[0];
    expect(line.chords).toEqual(['F7', 'Eb7', 'Bb7']);
  });

  it('populates measures in inherited sections', () => {
    const chart = parseChart('[1]\n| C | Am |\n[1]\nnew lyrics');
    const inherited = chart.sections[1].inheritedChords;
    expect(inherited).toBeDefined();
    expect(inherited![0].measures).toHaveLength(2);
  });
});

describe('parseSlot (annotations)', () => {
  it('parses stop annotation (^)', () => {
    expect(parseSlot('^Cm7')).toEqual({ chord: 'Cm7', annotation: 'stop' });
  });

  it('parses push annotation (>)', () => {
    expect(parseSlot('>F7')).toEqual({ chord: 'F7', annotation: 'push' });
  });

  it('parses hold annotation (◇)', () => {
    expect(parseSlot('◇Bbmaj7')).toEqual({ chord: 'Bbmaj7', annotation: 'hold' });
  });

  it('parses hold annotation (◆)', () => {
    expect(parseSlot('◆Am')).toEqual({ chord: 'Am', annotation: 'hold' });
  });

  it('parses hold annotation (* alias)', () => {
    expect(parseSlot('*Bbmaj7')).toEqual({ chord: 'Bbmaj7', annotation: 'hold' });
  });

  it('returns plain slot for unannotated chord', () => {
    expect(parseSlot('Dm7')).toEqual({ chord: 'Dm7' });
  });

  it('does not treat bare ^ as annotation (no chord after)', () => {
    // A bare ^ with no following chord is just the token itself
    expect(parseSlot('^')).toEqual({ chord: '^' });
  });

  it('strips annotation from chords[] backward compat', () => {
    const chart = parseChart('[A]\n| ^Cm7 F7 | Bb7 |');
    const line = chart.sections[0].lines[0];
    // measures has the annotation
    expect(line.measures![0].slots[0]).toEqual({ chord: 'Cm7', annotation: 'stop' });
    // chords[] has clean chord names (no ^)
    expect(line.chords).toEqual(['Cm7', 'F7', 'Bb7']);
  });

  it('handles mixed annotations in a bar line', () => {
    const chart = parseChart('[A]\n| ^Cm7 >F7 | ◇Bb |');
    const line = chart.sections[0].lines[0];
    expect(line.measures![0].slots).toEqual([
      { chord: 'Cm7', annotation: 'stop' },
      { chord: 'F7', annotation: 'push' },
    ]);
    expect(line.measures![1].slots).toEqual([
      { chord: 'Bb', annotation: 'hold' },
    ]);
  });
});

// Shared fixtures live in tests/fixtures/chart-parser-fixtures.json
// (once also read by the retired Swift tests). Key cases are covered inline above.
