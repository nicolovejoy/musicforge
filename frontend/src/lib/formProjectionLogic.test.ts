import { describe, it, expect } from 'vitest';
import { parseCoreForm, type CoreForm, type FormHarmony, type FormMeasure, type FormSyllable } from './coreForm';
import { barSlots, chordToken, formToBarstock } from './formProjectionLogic';
import { parseChart, validateChord } from './chartParser';
import { alignLyricToSlots } from './chordLyricAlign';
import manilove from './__fixtures__/coreForms/manilove.json';
import canthelp from './__fixtures__/coreForms/canthelp.json';
import howlong from './__fixtures__/coreForms/howlong.json';
import rhythm from './__fixtures__/coreForms/rhythm.json';
import stlouis from './__fixtures__/coreForms/stlouis.json';

function h(at: string, root: string | null, text: string | null, extra: Partial<FormHarmony> = {}): FormHarmony {
  return { at, root, kind: root === null ? 'none' : 'major', text, ...extra };
}

function m(n: number, harmony: FormHarmony[], lyrics: Record<string, FormSyllable[]> = {}): FormMeasure {
  return { n, harmony, lyrics };
}

function form(partial: Partial<CoreForm>): CoreForm {
  const measures = partial.measures ?? [];
  return {
    schema: 1,
    builder: 'test',
    coreSha256: '0',
    includeVersion: '0',
    title: 'T',
    key: 'c',
    time: '4/4',
    tempoBpm: 120,
    pickup: null,
    midiLeadIn: '0',
    scores: 1,
    measures,
    verses: [],
    sections: [],
    form: [],
    texts: [],
    afterText: [],
    resolved: true,
    unresolved: [],
    order: measures.map((x) => x.n),
    ...partial,
  };
}

/** One-chord bars, numbered from 1. */
function oneChordBars(roots: string[]): FormMeasure[] {
  return roots.map((r, i) => m(i + 1, [h('0', r.replace(/7$/, ''), r.endsWith('7') ? '7' : '')]));
}

const NC = h('0', null, 'N.C.');
const C = (at: string) => h(at, 'C', '');
const F7 = (at: string) => h(at, 'F', '7');

describe('chordToken', () => {
  it('writes root and text', () => {
    expect(chordToken({ at: '0', root: 'Eb', kind: 'major-seventh', text: 'maj7' })).toBe('Ebmaj7');
  });
  it('adds the bass after a slash', () => {
    expect(chordToken({ at: '0', root: 'Eb', kind: 'major', text: '', bass: 'Bb' })).toBe('Eb/Bb');
  });
  it('writes N.C. as -', () => {
    expect(chordToken({ at: '0', root: null, kind: 'none', text: 'N.C.' })).toBe('-');
  });
  it('writes a chord with no name as root and ?', () => {
    expect(chordToken({ at: '0', root: 'C', kind: null, text: null })).toBe('C?');
  });
  it('adds nothing for an optional chord', () => {
    expect(chordToken({ at: '0', root: 'C', kind: 'minor-seventh', text: 'm7', optional: true })).toBe('Cm7');
  });
});

describe('barSlots in 4/4', () => {
  const slots = (harmony: FormHarmony[], chordBefore = true) => barSlots(m(1, harmony), '4/4', chordBefore);

  it('one chord on the first beat is one slot', () => {
    expect(slots([C('0')])).toEqual(['C']);
  });
  it('chords on the first and middle beat are two slots', () => {
    expect(slots([C('0'), F7('1/2')])).toEqual(['C', 'F7']);
  });
  it('a chord on beat four', () => {
    expect(slots([C('0'), F7('3/4')])).toEqual(['C', '/', '/', 'F7']);
  });
  it('three chords on three beats', () => {
    expect(slots([C('0'), h('1/4', 'D', ''), h('1/2', 'E', '')])).toEqual(['C', 'D', 'E', '/']);
  });
  it('no harmony is % after a chord and - before any', () => {
    expect(slots([])).toEqual(['%']);
    expect(slots([], false)).toEqual(['-']);
  });
  it('beats before the first chord are / after a chord and - before any', () => {
    expect(slots([F7('1/4')])).toEqual(['/', 'F7', '/', '/']);
    expect(slots([F7('1/4')], false)).toEqual(['-', 'F7', '/', '/']);
  });
  it('a chord in the half beat before a beat is pushed onto it', () => {
    expect(slots([C('0'), F7('3/8')])).toEqual(['C', '/', '>F7', '/']);
  });
  it('a chord early in a beat sounds in that beat', () => {
    expect(slots([C('0'), F7('5/16')])).toEqual(['C', 'F7', '/', '/']);
  });
  it('a chord in the half beat before the barline stays in the last beat', () => {
    expect(slots([C('0'), F7('7/8')])).toEqual(['C', '/', '/', 'F7']);
  });
  it('N.C. on the first beat is one -', () => {
    expect(slots([NC])).toEqual(['-']);
  });
});

describe('barSlots in other times', () => {
  it('3/4 has three beats', () => {
    expect(barSlots(m(1, [C('0'), h('1/2', 'G', '')]), '3/4', true)).toEqual(['C', '/', 'G']);
  });
  it('6/8 has two beats of three eighths', () => {
    expect(barSlots(m(1, [C('0'), h('3/8', 'G', '')]), '6/8', true)).toEqual(['C', 'G']);
  });
  it('a null time reads as 4/4', () => {
    expect(barSlots(m(1, [C('0'), F7('3/4')]), null, true)).toEqual(['C', '/', '/', 'F7']);
    expect(barSlots(m(1, [C('0'), F7('3/8')]), null, true)).toEqual(['C', '/', '>F7', '/']);
  });
  it('2/2 has four quarter-note beats', () => {
    expect(barSlots(m(1, [h('0', 'G', 'm'), h('3/4', 'Eb', '7')]), '2/2', true)).toEqual(['Gm', '/', '/', 'Eb7']);
    expect(barSlots(m(1, [C('0'), h('1/2', 'G', '')]), '2/2', true)).toEqual(['C', 'G']);
    expect(barSlots(m(1, [C('0'), F7('3/8')]), '2/2', true)).toEqual(['C', '/', '>F7', '/']);
  });
  it('3/2 has six quarter-note beats', () => {
    expect(barSlots(m(1, [C('0'), h('1/1', 'G', '')]), '3/2', true)).toEqual(['C', '/', '/', '/', 'G', '/']);
  });
});

describe('barSlots when two chords meet on one beat', () => {
  const slots = (harmony: FormHarmony[], time = '4/4') => barSlots(m(1, harmony), time, true);
  const rest = (n: number) => new Array(n).fill('/');

  it('doubles the slots, each beat split in two', () => {
    expect(slots([C('0'), F7('3/4'), h('7/8', 'G', '7')])).toEqual(['C', ...rest(5), 'F7', 'G7']);
  });
  it('still pushes a chord on the half beat when the next beat is free, with no doubling', () => {
    expect(slots([C('0'), F7('1/8')])).toEqual(['C', '>F7', '/', '/']);
  });
  it('doubles them twice when once does not separate the chords', () => {
    expect(slots([C('0'), h('1/16', 'D', ''), h('1/8', 'E', '')])).toEqual(['C', 'D', 'E', ...rest(13)]);
  });
  it('splits a 3/4 beat in two', () => {
    expect(slots([C('0'), h('1/2', 'D', ''), h('5/8', 'E', '')], '3/4')).toEqual(['C', '/', '/', '/', 'D', 'E']);
  });
  it('gives the beat to the chord on it, so a chord pushed onto that beat is the one that moves', () => {
    expect(slots([C('0'), F7('3/8'), h('1/2', 'G', '')])).toEqual(['C', '/', '/', 'F7', 'G', '/', '/', '/']);
  });
});

describe('barSlots and a chord already sounding', () => {
  const slots = (harmony: FormHarmony[]) => barSlots(m(1, harmony), '4/4', true);
  it('writes a chord that restates the one before it in the bar as /, then shortens the bar', () => {
    expect(slots([C('0'), C('1/2')])).toEqual(['C']);
    expect(slots([C('0'), C('1/4'), F7('1/2')])).toEqual(['C', 'F7']);
    expect(slots([C('0'), F7('1/4'), F7('1/2'), C('3/4')])).toEqual(['C', 'F7', '/', 'C']);
  });
  it('keeps a chord that comes back after another', () => {
    expect(slots([C('0'), F7('1/4'), C('1/2')])).toEqual(['C', 'F7', 'C', '/']);
  });
  it('restates by name, bass included', () => {
    expect(slots([C('0'), h('1/2', 'C', '', { bass: 'E' })])).toEqual(['C', 'C/E']);
  });
});

describe('barSlots and N.C.', () => {
  const slots = (harmony: FormHarmony[]) => barSlots(m(1, harmony), '4/4', true);
  it('never pushes N.C.: off the beat it takes the beat it sounds in', () => {
    expect(slots([C('0'), h('3/8', null, 'N.C.')])).toEqual(['C', '-', '/', '/']);
    expect(slots([C('0'), h('7/8', null, 'N.C.')])).toEqual(['C', '/', '/', '-']);
  });
  it('a chord after N.C. in the same beat doubles the bar', () => {
    expect(slots([h('0', null, 'N.C.'), C('3/8'), F7('1/2')])).toEqual(['-', '/', '/', 'C', 'F7', '/', '/', '/']);
  });
});

describe('formToBarstock', () => {
  it('writes headers, a section and four bars to a row', () => {
    const f = form({ measures: oneChordBars(['C', 'F7', 'C', 'C', 'C']), sections: [{ measure: 1, names: ['A'] }] });
    expect(formToBarstock(f, { lyrics: false })).toBe(
      ['Title: T', 'Key: C', 'Tempo: 120', 'Time: 4/4', '', '[A]', '| C | F7 | C | C |', '| C |'].join('\n'),
    );
  });

  it('names a repeated section by the time it is met', () => {
    const f = form({
      measures: oneChordBars(['C', 'C']),
      sections: [{ measure: 1, names: ['A1', 'A2'] }],
      order: [1, 2, 1, 2],
    });
    const lines = formToBarstock(f, { lyrics: false }).split('\n');
    const a1 = lines.indexOf('[A1]');
    const a2 = lines.indexOf('[A2]');
    expect(a1).toBeGreaterThan(-1);
    expect(a2).toBeGreaterThan(a1);
    expect(lines[a1 + 1]).toBe('| C | C |');
    expect(lines[a2 + 1]).toBe('| C | C |');
  });

  it('leaves out Tempo when null and writes Time 4/4 when time is null', () => {
    const text = formToBarstock(form({ measures: oneChordBars(['C']), tempoBpm: null, time: null }), { lyrics: false });
    expect(text).not.toMatch(/^Tempo:/m);
    expect(text.split('\n')).toContain('Time: 4/4');
  });

  it('writes the texts of a form that is not resolved above their row', () => {
    const base = {
      measures: oneChordBars(['C', 'C', 'C', 'C', 'F7', 'F7', 'C', 'C']),
      texts: [{ measure: 6, atEnd: false, text: 'D.S. al Coda' }],
    };
    const lines = formToBarstock(form({ ...base, resolved: false }), { lyrics: false }).split('\n');
    const first = lines.indexOf('| C | C | C | C |');
    expect(lines.slice(first + 1)).toEqual([';', 'D.S. al Coda', '| F7 | F7 | C | C |']);

    const resolved = formToBarstock(form({ ...base, resolved: true }), { lyrics: false });
    expect(resolved).not.toContain('D.S. al Coda');
  });

  it('writes a comment above the row for a chord that two doublings do not separate', () => {
    const f = form({ measures: [m(1, [C('0'), h('1/2', 'F', ''), h('33/64', 'G', '7')])] });
    const lines = formToBarstock(f, { lyrics: false }).split('\n');
    const row = lines.indexOf('| C F |');
    expect(row).toBeGreaterThan(0);
    expect(lines[row - 1]).toBe('# bar 1: G7 is not shown');
  });

  it('writes no comment for chords a doubled bar separates', () => {
    const f = form({ measures: [m(1, [C('0'), h('3/4', 'F', ''), h('7/8', 'G', '7')])] });
    const text = formToBarstock(f, { lyrics: false });
    expect(text.split('\n').slice(-1)).toEqual(['| C / / / / / F G7 |']);
    expect(text).not.toContain('is not shown');
  });
});

const fixtures = { manilove, canthelp, howlong, rhythm, stlouis };
const expectedBars: Record<string, number> = { canthelp: 32, howlong: 64, manilove: 32 };

describe.each(Object.entries(fixtures))('formToBarstock on %s', (name, json) => {
  const f = parseCoreForm(json)!;
  const text = formToBarstock(f, { lyrics: false });
  const barsLines = text.split('\n').filter((line) => !line.startsWith('#') && line.includes('|'));
  const barsIn = (line: string) => line.split('|').length - 2;

  it('parses to the headers it wrote, every slot a valid chord or / % -', () => {
    const parsed = parseChart(text);
    expect(parsed.title).toBe(f.title);
    expect(parsed.timeSignature).toBe(f.time ?? '4/4');
    const slots = parsed.sections.flatMap((s) =>
      s.lines.flatMap((l) => (l.type === 'bars' ? (l.measures ?? []).flatMap((mm) => mm.slots) : [])),
    );
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      if (slot.chord === '/') continue;
      expect(validateChord(slot.chord)).toBeNull();
    }
  });

  it('holds at most four bars to a bars line', () => {
    for (const line of barsLines) expect(barsIn(line)).toBeLessThanOrEqual(4);
  });

  it('writes one bar per played measure, the pickup left out', () => {
    const total = barsLines.reduce((sum, line) => sum + barsIn(line), 0);
    expect(total).toBe(f.order.filter((n) => n !== 0).length);
    const parsedTotal = parseChart(text)
      .sections.flatMap((s) => s.lines)
      .filter((l) => l.type === 'bars')
      .reduce((sum, l) => sum + (l.measures?.length ?? 0), 0);
    expect(parsedTotal).toBe(total);
    if (name in expectedBars) expect(total).toBe(expectedBars[name]);
  });

  it('labels only with the fixture section names', () => {
    const names = new Set(f.sections.flatMap((s) => s.names));
    const labels = [...text.matchAll(/^\[(.+)\]$/gm)].map((x) => x[1]);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(names.has(label)).toBe(true);
  });
});

describe('an unnamed chord', () => {
  it('survives parseChart as a slot', () => {
    const text = formToBarstock(form({ measures: [m(1, [h('0', 'C', null)])] }), { lyrics: false });
    const parsed = parseChart(text);
    const slot = parsed.sections[0].lines.find((l) => l.type === 'bars')!.measures![0].slots[0];
    expect(slot.chord).toBe('C?');
  });
});

// --- Words (Task 3) ---

const sy = (at: string, text: string, syllabic: FormSyllable['syllabic'] = 'single'): FormSyllable => ({
  at,
  text,
  syllabic,
});

/** `| C F | G |` with verse 1 "Fish got to swim lazy,". */
const FISH_BARS = [
  m(1, [C('0'), h('1/2', 'F', '')], { '1': [sy('0', 'Fish'), sy('1/4', 'got'), sy('1/2', 'to'), sy('3/4', 'swim')] }),
  m(2, [h('0', 'G', '')], { '1': [sy('0', 'la', 'begin'), sy('1/2', 'zy,', 'end')] }),
];

const isBarsLine = (line: string) => !line.startsWith('#') && line.includes('|');

/** The lines written directly under a bars line that are not a label, a break or a comment. */
function lyricsLines(text: string): string[] {
  const lines = text.split('\n');
  return lines.filter(
    (line, i) => i > 0 && isBarsLine(lines[i - 1]) && line !== '' && !isBarsLine(line) && !/^[#[;]/.test(line),
  );
}

/** The caret fragments of a lyrics line as written, the one space that joins two slots taken off. */
const writtenFragments = (line: string) => line.split('^').slice(1).map((p) => p.replace(/ $/, ''));

/** The first bars line of a parsed text and the lyrics line under it, aligned. */
function firstPairFragments(text: string): string[] {
  const lines = parseChart(text).sections.flatMap((s) => s.lines);
  const i = lines.findIndex((l, k) => l.type === 'bars' && lines[k + 1]?.type === 'lyrics');
  expect(i).toBeGreaterThan(-1);
  return alignLyricToSlots(lines[i].measures!, lines[i + 1].content).slots.map((s) => s.fragment);
}

/** A repeat of bars 1 and 2, played twice. */
const REPEAT_1_2 = { type: 'repeat', from: 1, to: 2, times: 2, endings: [] };

describe('formToBarstock with lyrics', () => {
  it('writes each slot after a caret, a word joined across a barline', () => {
    const lines = formToBarstock(form({ measures: FISH_BARS }), { lyrics: true }).split('\n');
    const row = lines.indexOf('| C F | G |');
    expect(row).toBeGreaterThan(0);
    expect(lines.slice(row + 1)).toEqual(['^Fish got ^to swim ^lazy,']);
  });

  it('writes no words with lyrics off', () => {
    const text = formToBarstock(form({ measures: FISH_BARS }), { lyrics: false });
    expect(text.split('\n').slice(-1)).toEqual(['| C F | G |']);
    expect(text).not.toContain('Fish');
  });

  it('splits a word across two slots with a caret inside it', () => {
    const f = form({ measures: [m(1, [C('0'), h('1/2', 'F', '')], { '1': [sy('0', 'la', 'begin'), sy('1/2', 'zy', 'end')] })] });
    expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^la^zy']);
  });

  it('writes a hyphen and a space after a word part followed by an empty slot', () => {
    const f = form({ measures: [m(1, [C('0'), F7('3/4')], { '1': [sy('0', 'la', 'begin'), sy('3/4', 'zy', 'end')] })] });
    const text = formToBarstock(f, { lyrics: true });
    expect(lyricsLines(text)).toEqual(['^la- ^ ^ ^zy']);
    expect(firstPairFragments(text)).toEqual(['la-', '', '', 'zy']);
  });

  it('writes a hyphen after a word part that ends a row', () => {
    const measures = oneChordBars(['C', 'C', 'C', 'C', 'C']);
    measures[3] = m(4, [C('0')], { '1': [sy('0', 'la', 'begin')] });
    measures[4] = m(5, [C('0')], { '1': [sy('0', 'zy', 'end')] });
    expect(lyricsLines(formToBarstock(form({ measures }), { lyrics: true }))).toEqual(['^ ^ ^ ^la-', '^zy']);
  });

  it('writes the pickup words before the first caret of the next row', () => {
    const f = form({
      pickup: '1/4',
      measures: [{ n: 0, len: '1/4', harmony: [], lyrics: { '1': [sy('0', 'And')] } }, ...FISH_BARS],
      order: [0, 1, 2],
    });
    const [first] = lyricsLines(formToBarstock(f, { lyrics: true }));
    expect(first.startsWith('And ^Fish got')).toBe(true);
    expect(first).toBe('And ^Fish got ^to swim ^lazy,');
  });

  describe('a later pass', () => {
    const passes = (
      bar1: Record<string, FormSyllable[]>,
      bar2: Record<string, FormSyllable[]>,
      verses: CoreForm['verses'] = [],
    ) => {
      const f = form({
        measures: [m(1, [C('0')], bar1), m(2, [h('0', 'G', '')], bar2)],
        sections: [{ measure: 1, names: ['A1', 'A2'] }],
        form: [REPEAT_1_2],
        verses,
        order: [1, 2, 1, 2],
      });
      const lines = formToBarstock(f, { lyrics: true }).split('\n');
      const a1 = lines.indexOf('[A1]');
      const a2 = lines.indexOf('[A2]');
      expect(lines[a1 + 1]).toBe('| C | G |');
      expect(lines[a2 + 1]).toBe('| C | G |');
      return { first: lines[a1 + 2], second: lines.slice(a2 + 2) };
    };

    it('takes the verse a pass lists in verses before the verse numbered as the pass', () => {
      const { first, second } = passes({ '1': [sy('0', 'one')] }, { '1': [sy('0', 'two')] }, [
        { number: 1, passes: [1, 2] },
      ]);
      expect(first).toBe('^one ^two');
      expect(second).toEqual(['^one ^two']);
    });

    it('takes the verse of the time the bar is met', () => {
      const { first, second } = passes(
        { '1': [sy('0', 'one')], '2': [sy('0', 'three')] },
        { '1': [sy('0', 'two')], '2': [sy('0', 'four')] },
      );
      expect(first).toBe('^one ^two');
      expect(second).toEqual(['^three ^four']);
    });

    it('leaves a bar with no words on a pass with none', () => {
      const { second } = passes({ '1': [sy('0', 'one')], '2': [sy('0', 'three')] }, { '1': [sy('0', 'two')] });
      expect(second).toEqual(['^three']);
    });

    it('writes no lyrics line for a pass no verse reaches', () => {
      const { first, second } = passes({ '1': [sy('0', 'one')] }, { '1': [sy('0', 'two')], '2': [] });
      expect(first).toBe('^one ^two');
      expect(second).toEqual([]);
    });
  });

  describe('the repeat pass', () => {
    const REPEAT_ENDINGS = {
      type: 'repeat',
      from: 1,
      to: 4,
      times: 2,
      endings: [
        { number: '1', from: 3, to: 3 },
        { number: '2', from: 4, to: 4 },
      ],
    };
    const words = (v1: string | null, v2: string | null) => ({
      ...(v1 ? { '1': [sy('0', v1)] } : {}),
      ...(v2 ? { '2': [sy('0', v2)] } : {}),
    });
    const bars = [
      m(1, [C('0')], words('a1', 'a2')),
      m(2, [C('0')], words('b1', 'b2')),
      m(3, [C('0')], words('c1', null)),
      m(4, [C('0')], words(null, 'd2')),
      m(5, [C('0')], words('e1', null)),
    ];

    it('gives a second ending the verse of the second pass, and a bar after the repeat pass 1', () => {
      const f = form({ measures: bars, form: [REPEAT_ENDINGS], order: [1, 2, 3, 1, 2, 4, 5] });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^a1 ^b1 ^c1 ^a2', '^b2 ^d2 ^e1']);
    });

    it('reads every bar of a form that is not resolved as pass 1', () => {
      const f = form({ measures: bars, form: [REPEAT_ENDINGS], order: [1, 2, 3, 4, 5], resolved: false });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^a1 ^b1 ^c1', '^e1']);
    });

    it('ignores a form entry that is not a repeat with numeric bounds', () => {
      const f = form({
        measures: bars,
        form: [{ type: 'repeat', from: '1', to: 4 }, { type: 'coda', measure: 1 }, null],
        order: [1, 2, 3, 1, 2, 4, 5],
      });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))[1]).toBe('^b1 ^ ^e1');
    });

    it('takes the pass from the innermost repeat when repeats nest', () => {
      const f = form({
        measures: [
          m(1, [C('0')], { '1': [sy('0', 'o1')], '2': [sy('0', 'o2')] }),
          m(2, [C('0')], { '1': [sy('0', 'w1')], '2': [sy('0', 'w2')], '3': [sy('0', 'w3')], '4': [sy('0', 'w4')] }),
          m(3, [C('0')], { '1': [sy('0', 't1')], '2': [sy('0', 't2')] }),
        ],
        form: [
          { type: 'repeat', from: 1, to: 3, times: 2, endings: [] },
          { type: 'repeat', from: 2, to: 2, times: 2, endings: [] },
        ],
        order: [1, 2, 2, 3, 1, 2, 2, 3],
      });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^o1 ^w1 ^w2 ^t1', '^o2 ^w3 ^w4 ^t2']);
    });

    it('writes no words for a pickup at the very end of order', () => {
      const f = form({
        measures: [{ n: 0, len: '1/4', harmony: [], lyrics: { '1': [sy('0', 'And')] } }, m(1, [C('0')], words('a1', null))],
        order: [1, 0],
      });
      expect(formToBarstock(f, { lyrics: true }).split('\n').slice(-2)).toEqual(['| C |', '^a1']);
    });

    it('gives the pickup the pass of the bar after it', () => {
      const f = form({
        measures: [
          { n: 0, len: '1/4', harmony: [], lyrics: { '1': [sy('0', 'And')], '2': [sy('0', 'So')] } },
          m(1, [C('0')], words('a1', 'a2')),
        ],
        sections: [{ measure: 1, names: ['A1', 'A2'] }],
        form: [{ type: 'repeat', from: 1, to: 1, times: 2, endings: [] }],
        order: [0, 1, 0, 1],
      });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['And ^a1', 'So ^a2']);
    });
  });

  it('round-trips through parseChart and alignLyricToSlots', () => {
    const text = formToBarstock(form({ measures: FISH_BARS }), { lyrics: true });
    expect(firstPairFragments(text)).toEqual(['Fish got', 'to swim', 'lazy,']);
  });

  it('gives each of four slots the words from its beat to the next', () => {
    const words = [sy('0', 'a'), sy('1/8', 'b'), sy('1/4', 'c'), sy('5/8', 'd'), sy('3/4', 'e')];
    const f = form({ measures: [m(1, [C('0'), F7('3/4')], { '1': words })] });
    const text = formToBarstock(f, { lyrics: true });
    expect(text.split('\n').slice(-2)).toEqual(['| C / / F7 |', '^a b ^c ^d ^e']);
  });

  it('keeps an empty slot inside a row as a bare caret', () => {
    const f = form({ measures: [m(1, [C('0'), F7('3/4')], { '1': [sy('0', 'a'), sy('3/4', 'e')] })] });
    expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^a ^ ^ ^e']);
  });

  it("starts a pushed chord's slot at the beat it was moved to", () => {
    const f = form({ measures: [m(1, [C('0'), F7('3/8')], { '1': [sy('0', 'a'), sy('3/8', 'b'), sy('1/2', 'c')] })] });
    const text = formToBarstock(f, { lyrics: true });
    expect(text.split('\n').slice(-2)).toEqual(['| C / >F7 / |', '^a ^b ^c']);
  });

  it('gives each slot of a doubled bar the words from its eighth to the next', () => {
    const words = [sy('0', 'a'), sy('1/8', 'b'), sy('3/16', 'c'), sy('1/4', 'd'), sy('3/4', 'e'), sy('7/8', 'f')];
    const f = form({ measures: [m(1, [C('0'), F7('3/4'), h('7/8', 'G', '7')], { '1': words })] });
    const on = formToBarstock(f, { lyrics: true });
    expect(on.split('\n').slice(-2)).toEqual(['| C / / / / / F7 G7 |', '^a ^b c ^d ^ ^ ^ ^e ^f']);
    expect(firstPairFragments(on)).toEqual(['a', 'b c', 'd', '', '', '', 'e', 'f']);
    expect(formToBarstock(f, { lyrics: false }).split('\n').slice(-1)).toEqual(['| C / / / / / F7 G7 |']);
  });

  it('drops the empty slots at the end of a row and writes nothing for a row with no words', () => {
    const measures = oneChordBars(['C', 'C', 'C', 'C', 'F7', 'F7', 'C', 'C']);
    measures[0] = m(1, [C('0')], { '1': [sy('0', 'x')] });
    const lines = formToBarstock(form({ measures }), { lyrics: true }).split('\n');
    expect(lines.slice(-3)).toEqual(['| C | C | C | C |', '^x', '| F7 | F7 | C | C |']);
  });

  it('keeps the break and text lines of a form that is not resolved', () => {
    const measures = oneChordBars(['C', 'C', 'C', 'C', 'F7', 'F7', 'C', 'C']);
    measures[0] = m(1, [C('0')], { '1': [sy('0', 'x')] });
    measures[4] = m(5, [F7('0')], { '1': [sy('0', 'y')] });
    const f = form({ measures, texts: [{ measure: 6, atEnd: false, text: 'D.S. al Coda' }], resolved: false });
    const lines = formToBarstock(f, { lyrics: true }).split('\n');
    const first = lines.indexOf('| C | C | C | C |');
    expect(lines.slice(first + 1)).toEqual(['^x', ';', 'D.S. al Coda', '| F7 | F7 | C | C |', '^y']);
  });

  describe('characters that mean something in BarStock text', () => {
    const one = (words: FormSyllable[], pickup?: FormSyllable[]) => {
      const bar = m(1, [C('0'), h('1/2', 'F', '')], { '1': words });
      const f = pickup
        ? form({ measures: [{ n: 0, len: '1/4', harmony: [], lyrics: { '1': pickup } }, bar], order: [0, 1] })
        : form({ measures: [bar] });
      return formToBarstock(f, { lyrics: true });
    };

    it('drops a caret or a bar sign inside a syllable', () => {
      const text = one([sy('0', 'a^b'), sy('1/2', 'c|d')]);
      expect(text.split('\n').slice(-2)).toEqual(['| C F |', '^ab ^cd']);
      expect(firstPairFragments(text)).toEqual(['ab', 'cd']);
    });

    it('writes a syllable of only spaces as nothing, and any run of spaces in one as one space', () => {
      expect(lyricsLines(one([sy('0', ' '), sy('1/2', 'x')]))).toEqual(['^ ^x']);
      expect(lyricsLines(one([sy('0', ' a\n\tb ')]))).toEqual(['^a b']);
    });

    it('joins a run of dots to the word after it at the start of a slot, so it is not read as a beat offset', () => {
      const text = one([sy('0', '...'), sy('1/8', 'and'), sy('1/2', 'so')]);
      expect(lyricsLines(text)).toEqual(['^...and ^so']);
      expect(firstPairFragments(text)).toEqual(['...and', 'so']);
    });

    it('writes a slot of only dots as an ellipsis, so it is not read as a beat offset', () => {
      const text = one([sy('0', '...'), sy('1/2', 'x')]);
      expect(lyricsLines(text)).toEqual(['^\u2026 ^x']);
      expect(firstPairFragments(text)).toEqual(['\u2026', 'x']);
    });

    it.each(['#1', '[oh', 'Key: up'])('moves pickup words that would not read as words (%s) into the first slot', (word) => {
      const text = one([sy('0', 'Fish'), sy('1/2', 'swim')], [sy('0', word)]);
      expect(lyricsLines(text)).toEqual([`^${word} Fish ^swim`]);
      expect(firstPairFragments(text)).toEqual([`${word} Fish`, 'swim']);
    });

    it('keeps the pickup words when the row under them has none', () => {
      const f = form({
        measures: [{ n: 0, len: '1/4', harmony: [], lyrics: { '1': [sy('0', 'And')] } }, m(1, [C('0')])],
        order: [0, 1],
      });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['And ^']);
    });

    it('writes pickup words met in the middle of a row in the last slot of the bar before', () => {
      const f = form({
        measures: [
          { n: 0, len: '1/4', harmony: [], lyrics: { '1': [sy('0', 'And')] } },
          m(1, [C('0'), h('1/2', 'F', '')], { '1': [sy('0', 'one')] }),
          m(2, [h('0', 'G', '')], { '1': [sy('0', 'two')] }),
        ],
        order: [1, 0, 2],
      });
      expect(lyricsLines(formToBarstock(f, { lyrics: true }))).toEqual(['^one ^And ^two']);
    });

    it('joins pickup words to the first slot when the word carries on', () => {
      const text = one([sy('0', 'gain', 'end'), sy('1/2', 'now')], [sy('0', 'a', 'begin')]);
      expect(lyricsLines(text)).toEqual(['a^gain ^now']);
    });
  });

  it('parses an N.C. bar, an unnamed chord, no time and no tempo with words', () => {
    const f = form({
      time: null,
      tempoBpm: null,
      measures: [m(1, [NC], { '1': [sy('0', 'Oh')] }), m(2, [h('0', 'C', null)], { '1': [sy('0', 'yeah')] })],
    });
    const text = formToBarstock(f, { lyrics: true });
    const parsed = parseChart(text);
    expect(parsed.title).toBe('T');
    expect(parsed.timeSignature).toBe('4/4');
    expect(parsed.tempo).toBeNull();
    const lines = parsed.sections.flatMap((s) => s.lines);
    expect(lines.map((l) => l.type)).toEqual(['bars', 'lyrics']);
    expect(lines[0].measures!.flatMap((mm) => mm.slots.map((s) => s.chord))).toEqual(['-', 'C?']);
    expect(firstPairFragments(text)).toEqual(['Oh', 'yeah']);
  });
});

describe.each(Object.entries(fixtures))('formToBarstock with lyrics on %s', (name, json) => {
  const f = parseCoreForm(json)!;
  const on = formToBarstock(f, { lyrics: true });
  const off = formToBarstock(f, { lyrics: false });

  it('writes the same bars lines as with lyrics off', () => {
    expect(on.split('\n').filter(isBarsLine)).toEqual(off.split('\n').filter(isBarsLine));
  });

  it('parses with every lyrics line under a bars line and no more carets than slots', () => {
    const parsed = parseChart(on);
    expect(parsed.title).toBe(f.title);
    expect(parsed.timeSignature).toBe(f.time ?? '4/4');
    let pairs = 0;
    for (const section of parsed.sections) {
      section.lines.forEach((line, i) => {
        if (line.type !== 'lyrics') return;
        const above = section.lines[i - 1];
        if (!f.resolved && above?.type === 'break') return; // a text line, Task 2's
        expect(above?.type).toBe('bars');
        const slots = above!.measures!.reduce((sum, mm) => sum + mm.slots.length, 0);
        expect(line.content.split('^').length - 1).toBeLessThanOrEqual(slots);
        pairs += 1;
      });
    }
    expect(pairs).toBe(lyricsLines(on).length);
    expect(pairs).toBeGreaterThan(0);
  });

  it('writes no fragment that is only a space', () => {
    for (const line of lyricsLines(on)) {
      expect(writtenFragments(line).filter((p) => p !== '' && p.trim() === '')).toEqual([]);
      expect(line).not.toMatch(/^\s/);
    }
  });

  if (name === 'canthelp') {
    it('holds Fish in the first lyrics line and Tell in the first after [A2]', () => {
      expect(lyricsLines(on)[0]).toContain('Fish');
      expect(lyricsLines(on.slice(on.indexOf('\n[A2]\n')))[0]).toContain('Tell');
    });

    it('ends the [A2] section with the second ending\'s mine.', () => {
      const a2 = on.slice(on.indexOf('\n[A2]\n'));
      const section = a2.slice(0, a2.indexOf('\n\n') === -1 ? undefined : a2.indexOf('\n\n'));
      expect(lyricsLines(section).at(-1)!.endsWith('mine.')).toBe(true);
    });

    it('writes cra- before the empty slot inside crazy, never a caret inside the word there', () => {
      expect(on).toContain('cra- ^ ^zy,');
      expect(on).not.toContain('cra^');
    });
  }

  if (name === 'stlouis') {
    it('has no words under its first row, and its first lyrics line starts with a caret (the pickup has none)', () => {
      const lines = on.split('\n');
      const row = lines.findIndex(isBarsLine);
      expect(lyricsLines(lines.slice(row, row + 2).join('\n'))).toEqual([]);
      expect(lyricsLines(on)[0].startsWith('^')).toBe(true);
    });
  }
});

describe('pushAcrossBar', () => {
  const on = { lyrics: false, pushAcrossBar: true };
  const off = { lyrics: false };
  const bars = (f: CoreForm, options: { lyrics: boolean; pushAcrossBar?: boolean }) =>
    formToBarstock(f, options).split('\n').filter(isBarsLine);

  it('writes a chord near the end of a bar as a push on the next downbeat', () => {
    const f = form({ measures: [m(1, [C('0'), h('7/16', 'A', 'm7'), h('15/16', 'D', 'm7')]), m(2, [h('1/2', 'G', '')])] });
    expect(bars(f, on)).toEqual(['| C / >Am7 / | >Dm7 / G / |']);
    expect(bars(f, off)).toEqual(['| C / >Am7 Dm7 | / / G / |']);
  });

  it('drops the same chord already on the next downbeat', () => {
    const f = form({ measures: [m(1, [C('0'), h('7/16', 'G', ''), C('15/16')]), m(2, [C('0')])] });
    expect(bars(f, on)).toEqual(['| C / >G / | >C |']);
  });

  it('keeps a passing chord when the next downbeat is a different chord', () => {
    const f = form({ measures: [m(1, [C('0'), h('15/16', 'E', '')]), m(2, [h('0', 'F', '')])] });
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('writes the push on a next bar with no chords', () => {
    const f = form({ measures: [m(1, [C('0'), h('7/8', 'E', '')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C | >E |']);
  });

  it('moves nothing when two chords are late in a bar', () => {
    const f = form({ measures: [m(1, [C('0'), h('7/8', 'D', ''), h('15/16', 'E', '')]), m(2, [])] });
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('moves nothing from a bar split finer than the beat', () => {
    const roots = [['0', 'C'], ['1/8', 'D'], ['1/4', 'E'], ['3/8', 'F'], ['7/8', 'G']] as const;
    const f = form({ measures: [m(1, roots.map(([at, r]) => h(at, r, ''))), m(2, [])] });
    const written = bars(f, off)[0].split('|')[1].trim().split(' ');
    expect(written.length).toBeGreaterThan(4);
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('keeps a late chord that restates the chord before it in its bar', () => {
    const f = form({ measures: [m(1, [C('0'), C('15/16')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C | % |']);
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('passes a chord on along a chain of bars', () => {
    const f = form({ measures: [m(1, [C('0'), h('15/16', 'D', '')]), m(2, [h('15/16', 'E', '')]), m(3, [])] });
    expect(bars(f, on)).toEqual(['| C | >D | >E |']);
  });

  it('keeps a late chord that restates the chord pushed onto its bar', () => {
    const f = form({ measures: [m(1, [C('0'), h('15/16', 'G', '')]), m(2, [h('0', 'G', ''), h('15/16', 'G', '')]), m(3, [])] });
    expect(bars(f, on)).toEqual(['| C | >G | % |']);
  });

  it('leaves a bar with a push and no other chord as a repeat sign', () => {
    const f = form({ measures: [m(1, [C('0')]), m(2, [h('15/16', 'E', '')]), m(3, [])] });
    expect(bars(f, on)).toEqual(['| C | % | >E |']);
  });

  it('works per played bar, so a repeated bar can differ between passes', () => {
    const f = form({
      measures: [m(1, [C('0'), h('1/2', 'A', 'm')]), m(2, [h('0', 'D', '')]), m(3, [h('0', 'G', ''), h('15/16', 'C', '')]), m(4, [h('0', 'F', '')])],
      order: [1, 2, 3, 1, 2, 4],
    });
    expect(bars(f, on)).toEqual(['| C Am | D | G | >C / Am / |', '| D | F |']);
    expect(f.measures[2].harmony).toHaveLength(2);
    expect(f.measures[0].harmony).toHaveLength(2);
  });

  it('writes the push on the row after a section label', () => {
    const f = form({
      measures: [m(1, [C('0'), h('15/16', 'D', 'm7')]), m(2, [h('1/2', 'G', '')])],
      sections: [{ measure: 2, names: ['B'] }],
    });
    const lines = formToBarstock(f, on).split('\n');
    const label = lines.indexOf('[B]');
    expect(label).toBeGreaterThan(-1);
    expect(lines[label + 1]).toBe('| >Dm7 / G / |');
  });

  it('moves nothing from the last played bar', () => {
    const f = form({ measures: [m(1, [C('0')]), m(2, [C('0'), h('15/16', 'E', '')])] });
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('never moves a no-chord', () => {
    const f = form({ measures: [m(1, [C('0'), h('15/16', null, 'N.C.')]), m(2, [h('1/2', 'F', '')])] });
    expect(bars(f, on)).toEqual(bars(f, off));
  });

  it('measures the end of a bar from its own length', () => {
    const f = form({ measures: [{ ...m(1, [C('0'), h('11/16', 'E', '')]), len: '3/4' }, m(2, [])] });
    expect(bars(f, on)).toEqual(['| C | >E |']);
  });
});

describe('nameHeldChord', () => {
  const on = { lyrics: false, nameHeldChord: true };
  const off = { lyrics: false };
  const bars = (f: CoreForm, options: { lyrics: boolean; nameHeldChord?: boolean }) =>
    formToBarstock(f, options).split('\n').filter(isBarsLine);
  const Am = (at: string) => h(at, 'A', 'm');
  const G = (at: string) => h(at, 'G', '');

  it('names the last chord of a bar of several chords on a bar with none', () => {
    const f = form({ measures: [m(1, [C('0'), Am('1/2')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C Am | Am |']);
    expect(bars(f, off)).toEqual(['| C Am | % |']);
  });

  it('writes a repeat sign again once the named chord has been written', () => {
    const f = form({ measures: [m(1, [C('0'), Am('1/2')]), m(2, []), m(3, [])] });
    expect(bars(f, on)).toEqual(['| C Am | Am | % |']);
  });

  it('keeps the repeat sign after a bar of one chord', () => {
    const f = form({ measures: [m(1, [C('0')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C | % |']);
  });

  it('names the chord of a four-slot bar, whatever its slots hold', () => {
    const f = form({ measures: [m(1, [C('0'), G('3/4')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C / / G | G |']);
  });

  it('ignores the push sign on the chord it names', () => {
    const f = form({ measures: [m(1, [C('0'), h('7/16', 'A', 'm7')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C / >Am7 / | Am7 |']);
  });

  it('writes a bar with no chord before any chord has sounded as a no chord', () => {
    const f = form({ measures: [m(1, []), m(2, [C('0'), Am('1/2')])] });
    expect(bars(f, on)).toEqual(['| - | C Am |']);
  });

  it('takes the bar played just before, which a repeat can make a different bar', () => {
    const f = form({
      measures: [m(1, [C('0'), Am('1/2')]), m(2, []), m(3, [G('0')])],
      order: [1, 2, 3, 2],
    });
    expect(bars(f, on)).toEqual(['| C Am | Am | G | % |']);
  });

  it('names the last chord of a bar that holds a pushed chord and another', () => {
    const f = form({ measures: [m(1, [C('0'), h('15/16', 'E', '')]), m(2, [h('1/2', 'G', '')]), m(3, [])] });
    expect(formToBarstock(f, { lyrics: false, pushAcrossBar: true, nameHeldChord: true }).split('\n').filter(isBarsLine)).toEqual([
      '| C | >E / G / | G |',
    ]);
  });

  it('names the chord for a bar that gave its late chord away, not for the bar that took it', () => {
    const f = form({ measures: [m(1, [C('0'), Am('1/2')]), m(2, [h('15/16', 'E', '')]), m(3, [])] });
    expect(formToBarstock(f, { lyrics: false, pushAcrossBar: true, nameHeldChord: true }).split('\n').filter(isBarsLine)).toEqual([
      '| C Am | Am | >E |',
    ]);
  });

  // Ruled 2026-12-26: after a bar that ends on a no chord nothing sounds, and `%` could be read as the chord again.
  it('writes a bar with no chord after a bar that ends on a no chord as a no chord', () => {
    const f = form({ measures: [m(1, [G('0'), h('1/2', null, 'N.C.')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| G - | - |']);
    // Ruled 2026-12-26, later the same day: the chords view of a catalog chart (no `nameHeldChord`) writes it too.
    expect(bars(f, off)).toEqual(['| G - | - |']);
  });

  it('writes a no chord after a bar of several chords that ends on a no chord', () => {
    const f = form({ measures: [m(1, [C('0'), Am('1/2'), h('3/4', null, 'N.C.')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| C / Am - | - |']);
    expect(bars(f, off)).toEqual(['| C / Am - | - |']);
  });

  it('writes a no chord on every bar with no chord in a run after a no-chord ending, until a chord sounds', () => {
    const f = form({ measures: [m(1, [G('0'), h('1/2', null, 'N.C.')]), m(2, []), m(3, []), m(4, []), m(5, [C('0')]), m(6, [])] });
    expect(bars(f, on)).toEqual(['| G - | - | - | - |', '| C | % |']);
    expect(bars(f, off)).toEqual(['| G - | - | - | - |', '| C | % |']);
  });

  it('writes a no chord after a bar that is all no chord', () => {
    const f = form({ measures: [m(1, [G('0')]), m(2, [NC]), m(3, [])] });
    expect(bars(f, on)).toEqual(['| G | - | - |']);
    expect(bars(f, off)).toEqual(['| G | - | - |']);
  });

  it('keeps the repeat sign after a bar that has a no chord and ends on a sounding chord', () => {
    const f = form({ measures: [m(1, [NC, G('1/2')]), m(2, [])] });
    expect(bars(f, on)).toEqual(['| - G | % |']);
    expect(bars(f, off)).toEqual(['| - G | % |']);
  });

  it('keeps the repeat sign for a late chord that only restates the chord before it', () => {
    const f = form({ measures: [m(1, [C('0'), C('15/16')]), m(2, [])] });
    expect(formToBarstock(f, { lyrics: false, pushAcrossBar: true, nameHeldChord: true }).split('\n').filter(isBarsLine)).toEqual([
      '| C | % |',
    ]);
  });

  it('writes a bar with no chord after a pickup by the existing rule', () => {
    const f = form({
      pickup: '1/4',
      measures: [{ n: 0, len: '1/4', harmony: [G('0'), Am('1/8')], lyrics: {} }, m(1, [])],
      order: [0, 1],
    });
    expect(bars(f, on)).toEqual(['| % |']);
    expect(bars(f, on)).toEqual(bars(f, off));
  });
});
