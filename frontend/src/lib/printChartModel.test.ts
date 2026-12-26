import { describe, it, expect } from 'vitest';
import { parseChart } from './chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart, songbookBeatOffsetEm, splitRowIntoMeasures, type PrintCell, type PrintRow } from './printChartModel';

const CHART = `Title: Test Song
Key: C
Tempo: 120
Time: 4/4

[Verse 1]
| C | F |
When I ^wake up, ^there is so much

[Interlude]
| C | F |
| C | F |

[Aside]
(a spoken aside)

[1]
| C | G |
Verse three chords

[1.1]
Verse three-point-one reuses the chords above
`;

function buildFromContent(overrides: Partial<Parameters<typeof buildPrintChart>[1]> = {}) {
  const chart = parseChart(CHART);
  return buildPrintChart(chart, {
    title: 'Test Song',
    composer: 'Some Author',
    viewKey: 'C',
    defaultKey: 'C',
    tempoBpm: 120,
    timeSignature: '4/4',
    formatKey,
    ...overrides,
  });
}

describe('buildPrintChart', () => {
  it('carries header fields through, formatting the key for display', () => {
    const printChart = buildFromContent();
    expect(printChart.title).toBe('Test Song');
    expect(printChart.composer).toBe('Some Author');
    expect(printChart.key).toBe('C');
    expect(printChart.tempoBpm).toBe(120);
    expect(printChart.timeSignature).toBe('4/4');
  });

  it('builds a chord-lyric row with cells aligned to chords', () => {
    const printChart = buildFromContent();
    const verse1 = printChart.sections.find(s => s.label === 'Verse 1');
    expect(verse1).toBeDefined();
    const row = verse1!.rows[0];
    expect(row.kind).toBe('line');
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.instrumentalOnly).toBe(false);
    // Leading "When I" (before first caret) has no chord.
    expect(row.cells[0]).toEqual({ chord: null, text: 'When I' });
    expect(row.cells[1].chord).toEqual({ root: 'C', quality: '' });
    expect(row.cells[1].text).toBe('wake up,');
    expect(row.cells[2].chord).toEqual({ root: 'F', quality: '' });
    expect(row.cells[2].text).toBe('there is so much');
  });

  it('marks a bars line with no paired lyric as instrumental-only', () => {
    const printChart = buildFromContent();
    const interlude = printChart.sections.find(s => s.label === 'Interlude');
    expect(interlude).toBeDefined();
    for (const row of interlude!.rows) {
      expect(row.kind).toBe('line');
      if (row.kind !== 'line') continue;
      expect(row.instrumentalOnly).toBe(true);
      expect(row.cells.every(c => c.text === '')).toBe(true);
      expect(row.cells.every(c => c.chord !== null)).toBe(true);
    }
  });

  it('renders a freestanding lyric line (no bars) as a note row', () => {
    const printChart = buildFromContent();
    const aside = printChart.sections.find(s => s.label === 'Aside');
    expect(aside).toBeDefined();
    expect(aside!.rows).toEqual([{ kind: 'note', text: '(a spoken aside)' }]);
  });

  // #197: the viewer hands the written key as `viewKey` and the concert key as
  // `concertKey` when it draws written pitch; the header names both.
  it('names the concert key in the header when concertKey differs from viewKey', () => {
    const printChart = buildFromContent({ viewKey: 'D', concertKey: 'C' });
    expect(printChart.key).toBe('D (Concert C)');
    const row = printChart.sections[0].rows[0];
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.cells[1].chord).toEqual({ root: 'D', quality: '' });
  });

  it('formats both keys for display', () => {
    const printChart = buildFromContent({ viewKey: 'F#', concertKey: 'E' });
    expect(printChart.key).toBe('F♯ (Concert E)');
  });

  it('keeps the plain header when concertKey is absent or the same key as viewKey', () => {
    expect(buildFromContent({ viewKey: 'D' }).key).toBe('D');
    expect(buildFromContent({ viewKey: 'D', concertKey: 'D' }).key).toBe('D');
    expect(buildFromContent({ viewKey: 'Am', concertKey: 'am' }).key).toBe('Am');
  });

  it('does not transpose a chart with no Key: header, even with concertKey given', () => {
    const chart = parseChart('Title: Keyless\n\n[A]\n| C | F |\nSome ^words ^here\n');
    const printChart = buildPrintChart(chart, {
      title: 'Keyless', composer: null, viewKey: 'D', concertKey: 'C', defaultKey: 'C',
      tempoBpm: null, timeSignature: null, formatKey,
    });
    const row = printChart.sections[0].rows[0];
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.cells[1].chord).toEqual({ root: 'C', quality: '' });
  });

  it('transposes chord display when viewKey differs from the chart key', () => {
    const printChart = buildFromContent({ viewKey: 'D' });
    const verse1 = printChart.sections.find(s => s.label === 'Verse 1');
    const row = verse1!.rows[0];
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.cells[1].chord?.root).toBe('D');
    expect(row.cells[2].chord?.root).toBe('G');
    expect(printChart.key).toBe('D');
  });

  it('resolves inherited chords ([1.1] reusing [1]) via the paired-lines path', () => {
    const printChart = buildFromContent();
    const inheriting = printChart.sections.find(s => s.label === '1.1');
    expect(inheriting).toBeDefined();
    const row = inheriting!.rows[0];
    expect(row.kind).toBe('line');
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.cells.map(c => c.chord?.root)).toEqual(['C', 'G']);
    expect(row.cells.map(c => c.text)).toEqual(['Verse three-point-one reuses', 'the chords above']);
  });

  // #258 regression: a caret split mid-word ("at^tention") must flow through
  // to PrintCell.noLeadingSpace so renderers don't insert a space where the
  // source explicitly joined two fragments — this is what produced "at
  // tention" / "alone , there" in the songbook/modern-minimal print output.
  it('flags a mid-word caret split with noLeadingSpace on the continuing cell', () => {
    const chart = parseChart(
      `Title: X\nKey: C\n\n[Verse 1]\n| C | F |\n^my at^tention\n`
    );
    const printChart = buildPrintChart(chart, {
      title: 'X', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey,
    });
    const row = printChart.sections[0].rows[0];
    if (row.kind !== 'line') throw new Error('expected a line row');
    expect(row.cells.map(c => ({ text: c.text, noLeadingSpace: !!c.noLeadingSpace }))).toEqual([
      { text: 'my at', noLeadingSpace: false },
      { text: 'tention', noLeadingSpace: true },
    ]);
  });

  it('omits sections with no content', () => {
    const chart = parseChart(`Title: X\nKey: C\n\n[Empty]\n\n[Verse 1]\n| C |\nHi\n`);
    const printChart = buildPrintChart(chart, {
      title: 'X', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey,
    });
    expect(printChart.sections.map(s => s.label)).toEqual(['Verse 1']);
  });

  // #258 defect B regression: printChartModel used to destructure `fragment`
  // and `noLeadingSpace` off each aligned slot but never read `dots` — the
  // beat-offset marker computed by alignLyricToSlots (chordLyricAlign.ts)
  // silently vanished for print, so a lyric the player pushes several beats
  // into the measure (chartRendering.tsx's beatPadding) rendered flush under
  // its chord in print instead.
  describe('beat-offset dot markers (#258 defect B)', () => {
    it('carries a caret dot-marker beat count through to PrintCell.dots', () => {
      const chart = parseChart(
        `Title: X\nKey: Ab\n\n[Interlude]\n| Ab | Db |\n^... to your^self\n`
      );
      const printChart = buildPrintChart(chart, {
        title: 'X', composer: null, viewKey: 'Ab', defaultKey: 'Ab', tempoBpm: null, timeSignature: null, formatKey,
      });
      const row = printChart.sections[0].rows[0];
      if (row.kind !== 'line') throw new Error('expected a line row');
      // "^..." is a 3-dot beat-offset marker on "to your"; "self" is a
      // plain (mid-word-joined) fragment with no marker of its own.
      expect(row.cells.map(c => ({ text: c.text, dots: c.dots }))).toEqual([
        { text: 'to your', dots: 3 },
        { text: 'self', dots: 0 },
      ]);
    });

    // Trailing dots are lyric punctuation ("Every Morning": "day ..."), not
    // a beat marker — the settled 2026-07-12 product ruling. They must
    // render literally and must NOT set PrintCell.dots, matching
    // chordLyricAlign's DOT_PATTERN, which only matches dots immediately
    // after a caret, never dots that merely appear later in a fragment.
    it('does not treat trailing dots as a beat marker', () => {
      const chart = parseChart(
        `Title: X\nKey: C\n\n[Verse 1]\n| C | F |\n^Hello day ... ^friend\n`
      );
      const printChart = buildPrintChart(chart, {
        title: 'X', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey,
      });
      const row = printChart.sections[0].rows[0];
      if (row.kind !== 'line') throw new Error('expected a line row');
      expect(row.cells.map(c => ({ text: c.text, dots: c.dots }))).toEqual([
        { text: 'Hello day ...', dots: 0 },
        { text: 'friend', dots: 0 },
      ]);
    });
  });
});

describe('songbookBeatOffsetEm', () => {
  it('applies no offset at dots <= 0', () => {
    expect(songbookBeatOffsetEm(0)).toBeUndefined();
    expect(songbookBeatOffsetEm(-1)).toBeUndefined();
  });

  it('produces a proportionally larger em offset for more beats', () => {
    const one = songbookBeatOffsetEm(1);
    const two = songbookBeatOffsetEm(2);
    const three = songbookBeatOffsetEm(3);
    expect(one).toMatch(/^\d+(\.\d+)?em$/);
    const parseEm = (v: string | undefined) => parseFloat(v!.replace('em', ''));
    expect(parseEm(one)).toBeGreaterThan(0);
    expect(parseEm(two)).toBeGreaterThan(parseEm(one));
    expect(parseEm(three)).toBeGreaterThan(parseEm(two));
  });
});

describe('measures', () => {
  const opts = {
    title: 'T', composer: null, viewKey: 'C', defaultKey: 'C',
    tempoBpm: null, timeSignature: null, formatKey: (k: string) => k,
  };
  const lines = (src: string) =>
    buildPrintChart(parseChart(src), opts).sections.flatMap(s => s.rows)
      .filter((r): r is Extract<PrintRow, { kind: 'line' }> => r.kind === 'line');

  it('numbers measures across rows and sections, 0-indexed', () => {
    const rows = lines('Key: C\n\n[A]\n| C | F | G | C |\n| Am | Dm |\n\n[B]\n| F | G |\n');
    expect(rows.map(r => [r.measureStart, r.measureCount])).toEqual([[0, 4], [4, 2], [6, 2]]);
  });

  it('marks a bar before every measure but the first of a row', () => {
    const [row] = lines('Key: C\n\n[A]\n| C | F G | Am |\n');
    expect(row.cells.map(c => !!c.barBefore)).toEqual([false, true, false, true]);
  });

  it('a leading lyric fragment never carries a bar', () => {
    const [row] = lines('Key: C\n\n[A]\n| C | F |\nWell ^hello ^there\n');
    expect(row.cells[0].chord).toBeNull();
    expect(row.cells[0].barBefore).toBeFalsy();
    expect(row.cells.filter(c => c.barBefore).length).toBe(1);
  });

  it('notes and breaks do not advance the count', () => {
    const rows = lines('Key: C\n\n[A]\n| C | F |\nJust a note line\n\n| G | C |\n');
    expect(rows.map(r => r.measureStart)).toEqual([0, 2]);
  });

  it('a chart with no measures yields no line rows and does not throw', () => {
    expect(lines('Key: C\n\n[A]\nOnly words here\nAnd more words\n')).toEqual([]);
  });

  it('transposing does not change measure numbering', () => {
    const src = 'Key: C\n\n[A]\n| C | F | G |\n| Am |\n';
    const inC = lines(src).map(r => r.measureStart);
    const inD = buildPrintChart(parseChart(src), { ...opts, viewKey: 'D' }).sections
      .flatMap(s => s.rows).filter(r => r.kind === 'line').map(r => (r as { measureStart: number }).measureStart);
    expect(inD).toEqual(inC);
  });
});

describe('buildPrintChart: chord numerals (#1074)', () => {
  const SUNNY = 'Title: Sunny\nKey: Am\n\n[A]\n| Am7 | C7 | Fmaj7 | E7#9 |\nSunny ^yesterday ^my life ^was ^filled\n| Bb7 | Bm7b5 E7 | N.C. | % |\n';
  const base = { title: 'Sunny', composer: null, viewKey: 'Am', defaultKey: 'Am', tempoBpm: null, timeSignature: null, formatKey };
  const chords = (src: string, over: Partial<Parameters<typeof buildPrintChart>[1]> = {}) =>
    buildPrintChart(parseChart(src), { ...base, ...over }).sections
      .flatMap(s => s.rows)
      .flatMap(r => (r.kind === 'line' ? r.cells : []))
      .filter(c => c.chord !== null)
      .map(c => c.chord!.root + c.chord!.quality + (c.chord!.bass ? '/' + c.chord!.bass : ''));

  it('letters by default, and with chordNames letters', () => {
    expect(chords(SUNNY)).toEqual(['Am7', 'C7', 'Fmaj7', 'E7♯9', 'B♭7', 'Bm7♭5', 'E7', 'N.C.', '%']);
    expect(chords(SUNNY, { chordNames: 'letters' })).toEqual(chords(SUNNY));
  });

  it('numerals replace the roots, against the header key, and leave N.C. and % as written', () => {
    expect(chords(SUNNY, { chordNames: 'numerals' }))
      .toEqual(['Im7', 'III7', 'VImaj7', 'V7♯9', '♭II7', 'IIm7♭5', 'V7', 'N.C.', '%']);
  });

  it('numerals are the same in every key the chart is drawn in', () => {
    const inAm = chords(SUNNY, { chordNames: 'numerals' });
    for (const viewKey of ['Cm', 'F#m', 'Ebm', 'Bbm']) {
      expect(chords(SUNNY, { chordNames: 'numerals', viewKey })).toEqual(inAm);
    }
  });

  it('numerals are the same in written pitch (a concert key given)', () => {
    expect(chords(SUNNY, { chordNames: 'numerals', viewKey: 'Bm', concertKey: 'Am' }))
      .toEqual(chords(SUNNY, { chordNames: 'numerals' }));
  });

  it('the header key and the lyrics are untouched', () => {
    const numerals = buildPrintChart(parseChart(SUNNY), { ...base, chordNames: 'numerals' });
    const letters = buildPrintChart(parseChart(SUNNY), base);
    expect(numerals.key).toBe(letters.key);
    const texts = (c: typeof letters) => c.sections.flatMap(s => s.rows).flatMap(r => (r.kind === 'line' ? r.cells.map(x => x.text) : []));
    expect(texts(numerals)).toEqual(texts(letters));
  });

  it('a slash bass is numbered', () => {
    expect(chords('Key: G\n\n[A]\n| G/B | D/F# | Gmaj7/F# |\n', { viewKey: 'G', defaultKey: 'G', chordNames: 'numerals' }))
      .toEqual(['I/III', 'V/VII', 'Imaj7/VII']);
  });

  it('a chart with no key in its header stays in letters, whatever the catalog key', () => {
    expect(chords('Title: X\n\n[A]\n| C | G7 |\n', { viewKey: 'C', defaultKey: 'C', chordNames: 'numerals' }))
      .toEqual(['C', 'G7']);
  });

  it('a key that changes partway is numbered from the header key throughout', () => {
    expect(chords('Key: C\n\n[A]\n| C | G7 |\n[B]\n| D | A7 |\n', { viewKey: 'C', defaultKey: 'C', chordNames: 'numerals' }))
      .toEqual(['I', 'V7', 'II', 'VI7']);
  });

  describe('lowercaseMinorNumerals (2026-12-24)', () => {
    const src = 'Key: C\n\n[A]\n| Dm7 G7 |\n';
    const over = { viewKey: 'C', defaultKey: 'C' };
    it('lower-cases a minor numeral and keeps the dominant upper case', () => {
      expect(chords(src, { ...over, chordNames: 'numerals', lowercaseMinorNumerals: true })).toEqual(['iim7', 'V7']);
    });
    it('is upper case without the option', () => {
      expect(chords(src, { ...over, chordNames: 'numerals' })).toEqual(['IIm7', 'V7']);
    });
    it('changes nothing in letters', () => {
      expect(chords(src, { ...over, chordNames: 'letters', lowercaseMinorNumerals: true })).toEqual(['Dm7', 'G7']);
    });
  });
});

describe('splitRowIntoMeasures (#1087)', () => {
  const cell = (chord: string, text: string, barBefore?: boolean): PrintCell =>
    ({ chord: { root: chord, quality: '' }, text, ...(barBefore === undefined ? {} : { barBefore }) });

  it('four bars of two cells each give four groups, in order', () => {
    const cells = [
      cell('C', 'a', false), cell('G', 'b', false),
      cell('F', 'c', true), cell('C', 'd', false),
      cell('G', 'e', true), cell('D', 'f', false),
      cell('C', 'g', true), cell('A', 'h', false),
    ];
    const groups = splitRowIntoMeasures(cells);
    expect(groups).toHaveLength(4);
    expect(groups.map(g => g.map(c => c.text).join(''))).toEqual(['ab', 'cd', 'ef', 'gh']);
    expect(groups.flat()).toEqual(cells);
  });

  it('a row whose first cell has no barBefore still starts a group, and a leading lyric joins the first bar', () => {
    const lead: PrintCell = { chord: null, text: 'Oh' };
    const groups = splitRowIntoMeasures([lead, cell('C', 'when'), cell('F', 'there', true)]);
    expect(groups.map(g => g.map(c => c.text))).toEqual([['Oh', 'when'], ['there']]);
    // A first cell flagged barBefore starts the first bar, not an empty one before it.
    expect(splitRowIntoMeasures([cell('C', 'x', true), cell('F', 'y', true)]).map(g => g.length)).toEqual([1, 1]);
  });

  it('an empty row gives []', () => {
    expect(splitRowIntoMeasures([])).toEqual([]);
  });

  it('a built row splits into one group per measure', () => {
    const chart = buildPrintChart(parseChart('Title: T\nKey: C\n\n[A]\n| C G | F | Am D7 | G |\n^one ^two ^three ^four ^five ^six\n| C | F | G | C |\n'), {
      title: 'T', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey,
    });
    const rows = chart.sections[0].rows.filter((r): r is Extract<PrintRow, { kind: 'line' }> => r.kind === 'line');
    expect(rows.map(r => splitRowIntoMeasures(r.cells).length)).toEqual(rows.map(r => r.measureCount));
    expect(splitRowIntoMeasures(rows[0].cells).map(g => g.length)).toEqual([2, 1, 2, 1]);
  });
});

describe('buildPrintChart: chord marks (push, stop, hold)', () => {
  const MARKED = `Title: Marks
Key: C

[A]
| C >Em7 | ^F *G |
One ^two ^three ^four

[B]
| >Em7 | C |
`;

  function lineCells(label: string): PrintCell[] {
    const chart = buildPrintChart(parseChart(MARKED), {
      title: 'Marks', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey,
    });
    const row = chart.sections.find(s => s.label === label)!.rows[0];
    if (row.kind !== 'line') throw new Error('expected a line row');
    return row.cells.filter(c => c.chord);
  }

  it('a row with words keeps each chord\'s mark, and the chord itself is unmarked text', () => {
    const cells = lineCells('A');
    expect(cells.map(c => c.annotation)).toEqual([undefined, 'push', 'stop', 'hold']);
    expect(cells[1].chord).toEqual({ root: 'E', quality: 'm7' });
  });

  it('a chords-only row keeps the mark too', () => {
    expect(lineCells('B').map(c => c.annotation)).toEqual(['push', undefined]);
  });

  it('the mark survives a key change and numerals', () => {
    const base = { title: 'Marks', composer: null, defaultKey: 'C', tempoBpm: null, timeSignature: null, formatKey };
    for (const opts of [{ ...base, viewKey: 'D' }, { ...base, viewKey: 'C', chordNames: 'numerals' as const }]) {
      const row = buildPrintChart(parseChart(MARKED), opts).sections[1].rows[0];
      if (row.kind !== 'line') throw new Error('expected a line row');
      expect(row.cells[0].annotation).toBe('push');
    }
  });
});
