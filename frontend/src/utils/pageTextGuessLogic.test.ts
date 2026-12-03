import { describe, expect, it } from 'vitest';
import {
  chordKey,
  guessFromFirstPage,
  pageHasText,
  pageLines,
  type FirstPageText,
  type PageTextItem,
} from './pageTextGuessLogic';

function run(str: string, x: number, top: number, size: number, font = 'F2', width = str.length * size * 0.5): PageTextItem {
  return { str, x, top, width, size, font };
}

function page(items: PageTextItem[]): FirstPageText {
  return { width: 612, height: 792, items };
}

function chords(font = 'F3', size = 14) {
  return [
    run('G', 80, 192, size, font),
    run('C7', 200, 192, size, font),
    run('G', 320, 192, size, font),
    run('D7', 80, 392, size, font),
    run('G', 300, 392, size, font),
  ];
}

describe('chordKey', () => {
  it('names the key of a chord by its root, minor for m, mi, min and -', () => {
    expect(chordKey('G7')).toBe('g');
    expect(chordKey('Am7')).toBe('am');
    expect(chordKey('Bbmaj7')).toBe('bf');
    expect(chordKey('C/E')).toBe('c');
    expect(chordKey('Ebm6')).toBe('efm');
    expect(chordKey('Gsus4')).toBe('g');
    expect(chordKey('F#m')).toBe('fsm');
    expect(chordKey('C-7')).toBe('cm');
    expect(chordKey('Dmin7')).toBe('dm');
    expect(chordKey('CM7')).toBe('c');
    expect(chordKey('Cma7')).toBe('c');
    expect(chordKey('Cmi7')).toBe('cm');
  });

  it('is null for diminished, half-diminished, augmented and anything that is not one chord', () => {
    expect(chordKey('F#m7b5')).toBeNull();
    expect(chordKey('Dø')).toBeNull();
    expect(chordKey('Bdim')).toBeNull();
    expect(chordKey('Caug')).toBeNull();
    expect(chordKey('Wave')).toBeNull();
    expect(chordKey('(Gm7)')).toBeNull();
  });
});

describe('pageLines', () => {
  it('joins runs on one baseline into one line', () => {
    const lines = pageLines([
      run('Body and', 200, 60, 24, 'F1', 100),
      run('Soul', 305, 60.5, 24, 'F1'),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('Body and Soul');
    expect(lines[0].x).toBe(200);
    expect(lines[0].size).toBe(24);
  });

  it('starts a new line after a gap of more than twice the size', () => {
    const lines = pageLines([run('Medium Blues', 72, 100, 12), run('W. C. Handy', 450, 100, 12)]);
    expect(lines.map((l) => l.text)).toEqual(['Medium Blues', 'W. C. Handy']);
  });

  it('joins runs that touch with nothing between them', () => {
    const lines = pageLines([run('Bo', 100, 50, 20, 'F1', 20), run('dy', 120.5, 50, 20, 'F1')]);
    expect(lines[0].text).toBe('Body');
  });

  it('orders lines by top, then x, and drops empty ones', () => {
    const lines = pageLines([run('Lower', 72, 300, 12), run('  ', 72, 200, 12), run('Upper', 72, 100, 12)]);
    expect(lines.map((l) => l.text)).toEqual(['Upper', 'Lower']);
  });
});

describe('pageHasText', () => {
  it('is false for no page, no runs or only blanks, true for a page with letters', () => {
    expect(pageHasText(null)).toBe(false);
    expect(pageHasText(page([]))).toBe(false);
    expect(pageHasText(page([run('  ', 10, 10, 12)]))).toBe(false);
    expect(pageHasText(page([run('St. Louis Blues', 200, 60, 24, 'F1')]))).toBe(true);
  });
});

describe('guessFromFirstPage', () => {
  it('reads page A: title, composer from the right under the title, key from the chord font', () => {
    const items = [
      run('St. Louis Blues', 200, 60, 24, 'F1'),
      run('W. C. Handy', 450, 100, 12),
      run('Medium Blues', 72, 100, 12),
      ...chords(),
      run('A', 100, 692, 11),
    ];
    expect(guessFromFirstPage(page(items))).toEqual({
      title: { value: 'St. Louis Blues', source: 'pageTop' },
      composer: { value: 'W. C. Handy', source: 'pageCredit' },
      pageKey: { value: 'g', source: 'pageChords' },
    });
  });

  it('reads page B: a credit line with its label, and an instrument line', () => {
    const items = [
      run("After You've Gone", 180, 50, 22, 'F1'),
      run('Music by Turner Layton', 380, 90, 11),
      run('Bb Tenor Sax', 72, 90, 12),
      run('C', 80, 192, 14, 'F3'),
      run('A7', 200, 192, 14, 'F3'),
      run('D7', 320, 192, 14, 'F3'),
      run('G7', 80, 392, 14, 'F3'),
      run('C', 300, 392, 14, 'F3'),
    ];
    expect(guessFromFirstPage(page(items))).toEqual({
      title: { value: "After You've Gone", source: 'pageTop' },
      composer: { value: 'Turner Layton', source: 'pageCredit', label: 'Music by' },
      pageKey: { value: 'c', source: 'pageChords' },
      writtenFor: { value: 'Bb', source: 'pageTop' },
    });
  });

  it('finds no title when every run is the same size', () => {
    const items = [
      run('St. Louis Blues', 200, 60, 11),
      run('W. C. Handy', 450, 100, 11),
      run('Some words down the page', 72, 300, 11),
    ];
    expect(guessFromFirstPage(page(items)).title).toBeUndefined();
  });

  it('gives a chord key only when the first and the last chord agree', () => {
    const items = [
      run('Dm7', 80, 192, 14, 'F3'),
      run('G7', 200, 192, 14, 'F3'),
      run('C', 320, 192, 14, 'F3'),
      run('Gm7', 80, 392, 14, 'F3'),
      run('F', 300, 392, 14, 'F3'),
    ];
    expect(guessFromFirstPage(page(items)).pageKey).toBeUndefined();
    const agreeing = [...items.slice(0, 4), run('Dm7', 300, 392, 14, 'F3'), run('F', 400, 392, 14, 'F3')];
    expect(guessFromFirstPage(page([{ ...agreeing[0], str: 'F' }, ...agreeing.slice(1)])).pageKey).toEqual({
      value: 'f',
      source: 'pageChords',
    });
  });

  it('finds no key from fewer than four chord runs', () => {
    const items = [run('G', 80, 192, 14, 'F3'), run('C7', 200, 192, 14, 'F3'), run('D7', 80, 392, 14, 'F3')];
    expect(guessFromFirstPage(page(items)).pageKey).toBeUndefined();
  });

  it('counts only runs in the chord font, which is why a lyric A in another font is left out', () => {
    const lyricInOtherFont = [
      run('St. Louis Blues', 200, 60, 24, 'F1'),
      ...chords(),
      run('A', 100, 692, 11),
    ];
    expect(guessFromFirstPage(page(lyricInOtherFont)).pageKey?.value).toBe('g');
    const lyricInChordFont = [
      run('St. Louis Blues', 200, 60, 24, 'F1'),
      ...chords(),
      run('A', 100, 692, 11, 'F3'),
    ];
    // The lyric is then the last chord, which no longer agrees with the first: no key at all.
    expect(guessFromFirstPage(page(lyricInChordFont)).pageKey).toBeUndefined();
  });

  it('cuts a credit before a lyrics credit', () => {
    const items = [
      run('Some Tune', 220, 50, 22, 'F1'),
      run('Music by Turner Layton / Lyrics by Henry Creamer', 150, 90, 11),
      run('words', 72, 400, 11),
    ];
    expect(guessFromFirstPage(page(items)).composer).toEqual({
      value: 'Turner Layton',
      source: 'pageCredit',
      label: 'Music by',
    });
  });

  it('keeps the label as written for "Words and Music by"', () => {
    const items = [
      run('Night and Day', 220, 50, 22, 'F1'),
      run('Words and Music by Cole Porter', 150, 90, 11),
      run('words', 72, 400, 11),
    ];
    expect(guessFromFirstPage(page(items)).composer).toEqual({
      value: 'Cole Porter',
      source: 'pageCredit',
      label: 'Words and Music by',
    });
  });

  it('treats a 24 pt "B♭ Edition" as a written-for line, not a title', () => {
    const items = [
      run('B♭ Edition', 200, 40, 24, 'F1'),
      run('Wave', 250, 70, 20, 'F1'),
      ...[300, 320, 340, 360, 380].map((top, i) => run('some words', 72, top, 11, 'F2', 40 + i)),
    ];
    const guess = guessFromFirstPage(page(items));
    expect(guess.title).toEqual({ value: 'Wave', source: 'pageTop' });
    expect(guess.writtenFor).toEqual({ value: 'Bb', source: 'pageTop' });
  });

  it('does not read a bare Bb or Eb in the top quarter as written for', () => {
    const items = [run('Wave', 250, 70, 20, 'F1'), run('Bb', 72, 100, 12), run('some words', 72, 300, 11)];
    expect(guessFromFirstPage(page(items)).writtenFor).toBeUndefined();
  });

  it('returns nothing for a page with no runs', () => {
    expect(guessFromFirstPage(page([]))).toEqual({});
  });
});

describe('guessFromFirstPage on a notation program page', () => {
  const lowerWords = [
    run('F', 80, 192, 14, 'F3'),
    run('Bb7', 200, 192, 14, 'F3'),
    run('F', 320, 192, 14, 'F3'),
    run('Gm7', 80, 392, 14, 'F3'),
    run('F', 300, 392, 14, 'F3'),
  ];

  it('reads a Concert Key line at the top left, the title in the middle, the composer at the right', () => {
    const items = [
      run('Concert Key Bb', 60, 50, 11),
      run('Hot Cha', 270, 50, 22, 'F1'),
      run('Jr Walker', 480, 52, 11),
      ...lowerWords,
    ];
    expect(guessFromFirstPage(page(items))).toEqual({
      title: { value: 'Hot Cha', source: 'pageTop' },
      composer: { value: 'Jr Walker', source: 'pageCredit' },
      concertKey: { value: 'bf', source: 'pageKeyLine' },
      writtenFor: { value: 'C', source: 'pageKeyLine' },
      pageKey: { value: 'f', source: 'pageChords' },
    });
  });

  it('reads the key in a Concert Key line in the forms real files use', () => {
    const keyOf = (text: string) =>
      guessFromFirstPage(page([run(text, 60, 50, 11), run('some words', 72, 300, 11)])).concertKey?.value;
    expect(keyOf('Concert Key :Cm')).toBe('cm');
    expect(keyOf('Concert Key Ab/Fm')).toBe('af');
    expect(keyOf('Here Concert Key C (for Maria)')).toBe('c');
    expect(keyOf('Concert Key Bb Major')).toBe('bf');
    expect(keyOf('Concert Key C Minor')).toBe('cm');
    expect(keyOf('Concert Key Because')).toBeUndefined();
  });

  it('skips a music font read as text above the title', () => {
    const items = [
      run('Rosa', 260, 60, 20, 'F1'),
      run('œ œ™ œ œ', 100, 80, 26, 'F5'),
      ...[300, 320, 340, 360, 380].map((top) => run('some words', 72, top, 11)),
    ];
    expect(guessFromFirstPage(page(items)).title).toEqual({ value: 'Rosa', source: 'pageTop' });
  });

  it('skips a short line with the word concert and a line with no word of three letters', () => {
    const items = [
      run('Concert Pitch Score', 200, 40, 24, 'F1'),
      run('A B C D', 200, 55, 22, 'F1'),
      run('Real Title', 220, 70, 20, 'F1'),
      ...[300, 320, 340, 360, 380].map((top) => run('some words', 72, top, 11)),
    ];
    expect(guessFromFirstPage(page(items)).title).toEqual({ value: 'Real Title', source: 'pageTop' });
  });

  it('removes a trailing year or pair of years from a composer', () => {
    const composerOf = (text: string) =>
      guessFromFirstPage(
        page([run('Some Title', 200, 60, 22, 'F1'), run(text, 450, 100, 11), run('some words', 72, 300, 11)]),
      ).composer?.value;
    expect(composerOf('Bigard/Ellington 1940')).toBe('Bigard/Ellington');
    expect(composerOf('Heywood/Cook - 1927')).toBe('Heywood/Cook');
    expect(composerOf('Pixinguinha (1897-1973)')).toBe('Pixinguinha');
  });

  it('never takes a transcriber, arranger, performer or lyricist at the right as the composer', () => {
    const composerOf = (text: string) =>
      guessFromFirstPage(
        page([run('Some Title', 200, 60, 22, 'F1'), run(text, 450, 100, 11), run('some words', 72, 300, 11)]),
      ).composer?.value;
    for (const text of [
      'Transcribed by John McGann',
      'transcription by John McGann',
      'Arranged by Ann Smith',
      'Arr. Ann Smith',
      'arr Ann Smith',
      'Played by Sidney Bechet',
      'As recorded by Sidney Bechet',
      'Lyrics by Ann Smith',
      'WORDS BY Ann Smith',
    ]) {
      expect(composerOf(text), text).toBeUndefined();
    }
    expect(composerOf('Arrington Smith')).toBe('Arrington Smith');
  });

  it('removes a trailing year from a credit line too', () => {
    const items = [
      run('Some Title', 200, 60, 22, 'F1'),
      run('Music by Duke Ellington 1940', 330, 100, 11),
      run('some words', 72, 300, 11),
    ];
    expect(guessFromFirstPage(page(items)).composer?.value).toBe('Duke Ellington');
  });

  it('takes neither composer rule from a junk line', () => {
    const items = [
      run('Some Title', 200, 60, 22, 'F1'),
      run('Music by œ œ œ', 330, 90, 11),
      run('œ œ™ œ', 450, 100, 11),
      run('some words', 72, 300, 11),
    ];
    expect(guessFromFirstPage(page(items)).composer).toBeUndefined();
  });

  it('reads written for as Bb from an instrument line and keeps the Concert Key line', () => {
    const items = [
      run('Bb Tenor Sax', 72, 90, 12),
      run('Concert Key Eb', 400, 90, 11),
      run('Flying Home', 220, 50, 22, 'F1'),
      run('some words', 72, 300, 11),
    ];
    const guess = guessFromFirstPage(page(items));
    expect(guess.writtenFor).toEqual({ value: 'Bb', source: 'pageTop' });
    expect(guess.concertKey).toEqual({ value: 'ef', source: 'pageKeyLine' });
  });
});

describe('guessFromFirstPage on real Sibelius pages (fix round 1)', () => {
  const lowerWords = [300, 320, 340, 360].map((top) => run('some words', 72, top, 11));
  /** The staff's music font read as text: many 20 pt runs, as on a real page. */
  const musicRuns = (n: number, size = 20) =>
    Array.from({ length: n }, (_, i) => run('œ œ™ œ œ ˙™', 100 + (i % 3) * 150, 110 + Math.floor(i / 3) * 10, size, 'F5'));

  it('takes the median size over word runs only, so a 22 pt title beats 20 pt music-font runs', () => {
    const items = [
      run('Concert Key Bb', 60, 50, 11),
      run('Hot Cha', 270, 50, 22, 'F1'),
      run('Jr Walker', 480, 52, 11),
      ...musicRuns(9),
      run('b 4', 122, 155, 20, 'F5'),
      run('‰ j', 362, 160, 20, 'F5'),
    ];
    expect(guessFromFirstPage(page(items)).title).toEqual({ value: 'Hot Cha', source: 'pageTop' });
  });

  it('finds no title when no run is a word', () => {
    expect(guessFromFirstPage(page([...musicRuns(4), run('b 4', 122, 155, 20, 'F5')])).title).toBeUndefined();
  });

  describe('pageLines', () => {
    it('starts a new line when a run is more than 15% smaller than the line, whatever the gap', () => {
      const lines = pageLines([
        run("I'll Be A Friend With Pleasure", 100, 60, 25, 'F1', 300),
        run('Maceo Pinkard', 410, 62, 11, 'F2', 80),
      ]);
      expect(lines.map((l) => l.text)).toEqual(["I'll Be A Friend With Pleasure", 'Maceo Pinkard']);
    });

    it('still joins runs whose sizes are within 15%', () => {
      const lines = pageLines([run('Body and', 100, 60, 20, 'F1', 80), run('Soul', 185, 60, 19, 'F1', 40)]);
      expect(lines.map((l) => l.text)).toEqual(['Body and Soul']);
    });

    it('reads the composer beside a 25 pt title as the composer, not part of the title', () => {
      const items = [
        run("I'll Be A Friend With Pleasure", 100, 60, 25, 'F1', 300),
        run('Maceo Pinkard', 410, 62, 11, 'F2', 80),
        run('some words', 72, 300, 11),
      ];
      const guess = guessFromFirstPage(page(items));
      expect(guess.title?.value).toBe("I'll Be A Friend With Pleasure");
      expect(guess.composer?.value).toBe('Maceo Pinkard');
    });
  });

  describe('a notation program chord font', () => {
    it('reads ¨ as flat, © as sharp, ‹ as minor and Œ„Š as maj', () => {
      expect(chordKey('B¨')).toBe('bf');
      expect(chordKey('E¨‹')).toBe('efm');
      expect(chordKey('G‹')).toBe('gm');
      expect(chordKey('F©‹7')).toBe('fsm');
      expect(chordKey('C‹(Œ„Š7)')).toBe('cm');
      expect(chordKey('CŒ„Š7')).toBe('c');
      expect(chordKey('E¨6')).toBe('ef');
    });

    it('leaves a rehearsal number glued to a chord alone', () => {
      expect(chordKey('1 B¨')).toBeNull();
    });

    it('finds the key from chords written in that font', () => {
      const items = [
        run('Some Tune', 250, 60, 22, 'F1'),
        run('B¨', 145, 138, 11, 'F3'),
        run('B¨&', 278, 138, 11, 'F3'),
        run('E¨6', 365, 138, 11, 'F3'),
        run('G‹', 479, 138, 11, 'F3'),
        run('C‹(Œ„Š7)', 100, 300, 11, 'F3'),
        run('B¨', 300, 300, 11, 'F3'),
      ];
      expect(guessFromFirstPage(page(items)).pageKey).toEqual({ value: 'bf', source: 'pageChords' });
    });
  });

  describe('a staff label is not an instrument line when the page has a Concert Key line', () => {
    const withKeyLine = (label: string, key = 'Concert key Bb') => [
      run('w/ melody revisions', 43, 24, 11.9),
      run(key, 43, 39, 11.9),
      run('A Lull at Dawn', 231, 73, 22, 'F1'),
      run(label, 42, 165, 20),
      run('some words', 72, 300, 11),
    ];

    it('ignores a bare Clarinet and gives C from the key line', () => {
      const guess = guessFromFirstPage(page(withKeyLine('Clarinet')));
      expect(guess.writtenFor).toEqual({ value: 'C', source: 'pageKeyLine' });
      expect(guess.concertKey).toEqual({ value: 'bf', source: 'pageKeyLine' });
    });

    it('ignores a bare Alto', () => {
      expect(guessFromFirstPage(page(withKeyLine('Alto', 'Concert key C'))).writtenFor).toEqual({
        value: 'C',
        source: 'pageKeyLine',
      });
    });

    it('keeps a part that starts with an explicit pitch, and one that reads as concert', () => {
      expect(guessFromFirstPage(page(withKeyLine('B♭ Trumpet'))).writtenFor).toEqual({ value: 'Bb', source: 'pageTop' });
      expect(guessFromFirstPage(page(withKeyLine('E-flat Alto Sax'))).writtenFor).toEqual({ value: 'Eb', source: 'pageTop' });
      expect(guessFromFirstPage(page(withKeyLine('C Instruments'))).writtenFor).toEqual({ value: 'C', source: 'pageTop' });
    });

    it('still reads a bare instrument name when the page has no Concert Key line', () => {
      const items = [run('A Lull at Dawn', 231, 73, 22, 'F1'), run('Clarinet', 42, 165, 20), run('some words', 72, 300, 11)];
      expect(guessFromFirstPage(page(items)).writtenFor).toEqual({ value: 'Bb', source: 'pageTop' });
    });
  });

  describe('a title wrapped onto two lines', () => {
    const wrapped = (composerTop = 120) => [
      run('Episode 305: Tune of the Month: On The Trail (C', 60, 70, 20, 'F1'),
      run('Instruments)', 250, 94, 20, 'F1'),
      run('Eric Hall', 450, composerTop, 11),
      run('some words', 72, 300, 11),
    ];

    it('joins the two lines, top line first', () => {
      expect(guessFromFirstPage(page(wrapped())).title).toEqual({
        value: 'Episode 305: Tune of the Month: On The Trail (C Instruments)',
        source: 'pageTop',
      });
    });

    it('reads the composer below the lower title line', () => {
      expect(guessFromFirstPage(page(wrapped())).composer?.value).toBe('Eric Hall');
    });

    it('does not join a line of another size, or one further than 1.6 x size', () => {
      const otherSize = [run('Some Title', 250, 70, 22, 'F1'), run('Another Line', 250, 94, 16, 'F1'), ...lowerWords];
      expect(guessFromFirstPage(page(otherSize)).title?.value).toBe('Some Title');
      const far = [run('Some Title', 250, 70, 22, 'F1'), run('Another Line', 250, 130, 22, 'F1'), ...lowerWords];
      expect(guessFromFirstPage(page(far)).title?.value).toBe('Some Title');
    });

    it('does not join a junk line of the same size', () => {
      const items = [run('Some Title', 250, 70, 22, 'F1'), run('œ œ™ œ œ', 250, 94, 22, 'F5'), ...lowerWords];
      expect(guessFromFirstPage(page(items)).title?.value).toBe('Some Title');
    });
  });

  describe('composer edges', () => {
    it('cuts a credit before " / " but leaves a slash inside a name alone', () => {
      const credit = (text: string) =>
        guessFromFirstPage(
          page([run('Some Title', 200, 60, 22, 'F1'), run(text, 330, 100, 11), run('some words', 72, 300, 11)]),
        ).composer?.value;
      expect(credit('Music by A / B')).toBe('A');
      expect(credit('Music by Bigard/Ellington')).toBe('Bigard/Ellington');
    });

    it('drops a trailing ampersand where a credit wraps onto a second line', () => {
      const items = [
        run('Way Down Yonder in New Orleans', 132, 50, 22, 'F1', 349),
        run('Henry Creamer &', 496, 58, 11, 'F2', 88),
        run('J.Turner Layton', 507, 73, 11, 'F2', 77),
        run('some words', 72, 300, 11),
      ];
      expect(guessFromFirstPage(page(items)).composer?.value).toBe('Henry Creamer');
    });

    it('does not take a line more than one title size above the title as the composer', () => {
      const items = [run('Smith Jones', 450, 30, 11), run('Some Title', 200, 60, 22, 'F1'), run('some words', 72, 300, 11)];
      expect(guessFromFirstPage(page(items)).composer).toBeUndefined();
    });

    it('skips a style marking at the right and takes the name under it', () => {
      const items = [
        run('Some Title', 200, 60, 22, 'F1'),
        run('Medium Swing', 450, 90, 11),
        run('Jo Smith', 450, 105, 11),
        run('some words', 72, 300, 11),
      ];
      expect(guessFromFirstPage(page(items)).composer).toEqual({ value: 'Jo Smith', source: 'pageCredit' });
    });

    it('does not take a large Concert Key line as the title', () => {
      const items = [run('Concert Key Bb', 60, 40, 26, 'F1'), run('Real Title', 220, 70, 20, 'F1'), ...lowerWords];
      expect(guessFromFirstPage(page(items)).title).toEqual({ value: 'Real Title', source: 'pageTop' });
    });
  });
  describe('title fallback, wraps on a wide line only, a credit level with the title (fix round 2)', () => {
    it('falls back to the largest line of 16 pt or more when no line passes 1.15 x the median', () => {
      const items = [
        run('All My Love', 249, 67, 22, 'F1', 115),
        run('C Instruments', 69, 68, 20.9, 'F1', 118),
        run('D‹', 102, 106, 15, 'F3', 21),
        run('A7', 178, 106, 15, 'F3', 16),
        run('D‹', 248, 106, 15, 'F3', 21),
        run('D7', 428, 106, 15, 'F3', 15),
        ...musicRuns(4),
      ];
      expect(guessFromFirstPage(page(items)).title).toEqual({ value: 'All My Love', source: 'pageTop' });
    });

    it('does not fall back below 16 pt', () => {
      const items = [run('Some Title', 249, 67, 15, 'F1'), run('Another Line', 100, 100, 15, 'F1')];
      expect(guessFromFirstPage(page(items)).title).toBeUndefined();
    });

    it('breaks a fallback tie by the line nearest the centre of the page', () => {
      const items = [run('Left Side Words', 40, 60, 20, 'F1', 130), run('Centre Title', 240, 90, 20, 'F1', 130)];
      expect(guessFromFirstPage(page(items)).title?.value).toBe('Centre Title');
    });

    it('does not join a repeated subtitle under a narrow title line', () => {
      const items = [
        run('1', 36, 47, 11.9, 'F2', 4),
        run('Flying Home', 255, 56, 22, 'F1', 85),
        run('Composed by L.Hampton & B.Goodman', 428, 59, 11, 'F2', 131),
        run('Transposed for Clarinet', 30, 64, 11.9, 'F2', 96),
        run('Concert Key Eb', 30, 78, 11.9, 'F2', 61),
        run('Flying Home! (1956)', 228, 81, 22, 'F1', 139),
        run('Transcription by Valentin Voyer', 443, 85, 11, 'F2', 116),
        ...lowerWords,
      ];
      const guess = guessFromFirstPage(page(items));
      expect(guess.title).toEqual({ value: 'Flying Home', source: 'pageTop' });
      expect(guess.composer?.value).toBe('L.Hampton & B.Goodman');
    });

    it('keeps an alternative title apart and finds the composer level with the first line', () => {
      const items = [
        run('v1.1 fixed error in measure 17', 45, 20, 10.1, 'F2', 122),
        run('Moulin a Cafe', 242, 62, 22, 'F1', 128),
        run('Sidney Bechet', 500, 66, 11.9, 'F2', 70),
        run('Concert Key Bb', 64, 85, 11.9, 'F2', 78),
        run('aka', 227, 87, 13, 'F2', 19),
        run('Coffee Grinder', 251, 87, 22, 'F1', 133),
        run('Based on "Rubber Plant Rag"', 254, 106, 10.1, 'F2', 120),
        ...lowerWords,
      ];
      const guess = guessFromFirstPage(page(items));
      expect(guess.title).toEqual({ value: 'Moulin a Cafe', source: 'pageTop' });
      expect(guess.composer).toEqual({ value: 'Sidney Bechet', source: 'pageCredit' });
    });

    it('takes a credit that rides level with the title cap height, not a smaller line under it', () => {
      const items = [
        run('Leadsheet: Head with intro and end tag', 30, 36, 11.9, 'F2', 205),
        run('Concert key Eb', 30, 50, 11.9, 'F2', 81),
        run('Count Basie & Harry"Sweets" Edison', 400, 55, 11, 'F2', 184),
        run('Jive At Five', 248, 64, 22, 'F1', 110),
        run('Intro (last 2 bars of bridge)', 311, 90, 10.1, 'F2', 119),
        ...lowerWords,
      ];
      expect(guessFromFirstPage(page(items)).composer).toEqual({
        value: 'Count Basie & Harry"Sweets" Edison',
        source: 'pageCredit',
      });
    });
  });
});
