import { describe, expect, it } from 'vitest';
import { BLANK_PAGE, LYRIC_LINE, pageOf, run, titledPage, untitledPage } from '../test/pageTextFakes';
import type { FirstPageText, PageTextItem } from './pageTextGuessLogic';
import {
  MAX_LINE_CHARS,
  MAX_TOP_LINES,
  bodyTextSize,
  guessSongStarts,
  summarizePage,
  type PageTitleSummary,
} from './songStartGuessLogic';

const summaries = (pages: readonly (FirstPageText | null)[]): PageTitleSummary[] => pages.map(summarizePage);
const starts = (pages: readonly (FirstPageText | null)[]) => guessSongStarts(summaries(pages));
const startPages = (pages: readonly (FirstPageText | null)[]) => starts(pages).map((s) => s.page);
/** A small line at the top right, where a page number or a "continued" sits. */
const corner = (text: string): PageTextItem => run(text, 22, 10, 540);
/** A page whose title-sized line is `title`, with `extra` runs: not centred by `titledPage`, so two can sit on a page. */
const solosPage = (extra: readonly PageTextItem[]) => titledPage('Solos', extra);

describe('summarizePage', () => {
  it('gives an empty summary for a page that could not be read', () => {
    expect(summarizePage(null)).toEqual({ hasText: false, width: 0, topLines: [], wordSizes: [] });
  });

  it('keeps the top-quarter lines and a size histogram of a titled page', () => {
    const summary = summarizePage(titledPage('Autumn Leaves'));
    expect(summary.hasText).toBe(true);
    expect(summary.width).toBe(612);
    expect(summary.topLines.map((l) => l.text)).toEqual(['Autumn Leaves']);
    expect(summary.topLines.every((l) => l.top < 792 / 4)).toBe(true);
    expect(summary.wordSizes).toContainEqual([24, 'Autumn Leaves'.length]);
    expect(summary.wordSizes).toContainEqual([11, 3 * LYRIC_LINE.length]);
  });

  it('rounds sizes to 0.5', () => {
    const summary = summarizePage(pageOf([run('Some words here', 300, 10.98)], { bare: true }));
    expect(summary.wordSizes).toEqual([[11, 15]]);
  });

  it('keeps at most MAX_TOP_LINES lines, the largest, in page order, each cut to MAX_LINE_CHARS', () => {
    // Forty lines 4.5 pt apart, sizes 5 to 14, four of each.
    const runs = Array.from({ length: 40 }, (_, i) => run(`Line number ${i}`, 10 + i * 4.5, 5 + (i % 10)));
    const summary = summarizePage(pageOf(runs));
    expect(summary.topLines).toHaveLength(MAX_TOP_LINES);
    expect(Math.min(...summary.topLines.map((l) => l.size))).toBe(9);
    const tops = summary.topLines.map((l) => l.top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));

    const long = summarizePage(pageOf([run('x'.repeat(300), 60, 4)]));
    expect(long.topLines[0].text).toHaveLength(MAX_LINE_CHARS);
  });

  it('keeps a small marker line on a page with more than MAX_TOP_LINES larger lines', () => {
    const dense = Array.from({ length: 30 }, (_, i) => run(`Dense line ${i}`, 90 + i * 3, 8));
    const summary = summarizePage(titledPage('Solos', [...dense, run('(continued)', 22, 6, 540), run('Page 2', 30, 6, 540)]));
    const texts = summary.topLines.map((l) => l.text);
    expect(texts).toContain('(continued)');
    expect(texts).toContain('Page 2');
    expect(texts).toContain('Solos');
    expect(summary.topLines).toHaveLength(MAX_TOP_LINES + 2);

    // So the marker still makes the page a continuation.
    const page = (marker: string) => titledPage('Solos', [...dense, run(marker, 22, 6, 540)]);
    expect(startPages([titledPage('Wave'), page('(continued)'), titledPage('Blue Bossa')])).toEqual([1, 3]);
    expect(startPages([titledPage('Wave'), page('Page 2'), titledPage('Blue Bossa')])).toEqual([1, 3]);
  });

  it('leaves music-font runs and runs under three letters out of the size histogram', () => {
    const summary = summarizePage(pageOf([run('œœ˙', 300, 30), run('ab', 320, 30), run('Words', 340, 12)], { bare: true }));
    expect(summary.wordSizes).toEqual([[12, 5]]);
    expect(summary.hasText).toBe(true);
  });

  it('has no text on a blank page', () => {
    expect(summarizePage(BLANK_PAGE).hasText).toBe(false);
  });
});

describe('bodyTextSize', () => {
  it('is the character-weighted median size', () => {
    expect(bodyTextSize(summaries([titledPage('Wave'), untitledPage()]))).toBe(11);
  });

  it('is null with no word runs anywhere', () => {
    expect(bodyTextSize(summaries([BLANK_PAGE, null]))).toBeNull();
    expect(bodyTextSize([])).toBeNull();
  });
});

describe('guessSongStarts', () => {
  it('finds a start on each titled page', () => {
    expect(starts(['All of Me', 'Blue Bossa', 'Corcovado', 'Wave'].map((t) => titledPage(t)))).toEqual([
      { page: 1, title: 'All of Me' },
      { page: 2, title: 'Blue Bossa' },
      { page: 3, title: 'Corcovado' },
      { page: 4, title: 'Wave' },
    ]);
  });

  it('continues the song on a page with no title', () => {
    expect(starts([titledPage('Autumn Leaves'), untitledPage(), titledPage('Wave'), untitledPage()])).toEqual([
      { page: 1, title: 'Autumn Leaves' },
      { page: 3, title: 'Wave' },
    ]);
  });

  it('continues the song on a page that repeats its title, whatever the case and punctuation', () => {
    expect(startPages([titledPage('Wave'), titledPage('Wave'), titledPage('Blue Bossa')])).toEqual([1, 3]);
    expect(startPages([titledPage('Wave'), titledPage('WAVE'), titledPage('Blue Bossa')])).toEqual([1, 3]);
    expect(startPages([titledPage('Take the "A" Train'), titledPage('TAKE THE A TRAIN.'), titledPage('Blue Bossa')])).toEqual([1, 3]);
  });

  it.each(['Wave 2', 'Wave - 2', 'Wave (page 2)', 'Wave, p. 2', 'Wave (cont.)', 'Wave continued'])(
    'continues the song on a repeated title with a trailing marker: %s',
    (second) => {
      expect(starts([titledPage('Wave'), titledPage(second), titledPage('Blue Bossa')])).toEqual([
        { page: 1, title: 'Wave' },
        { page: 3, title: 'Blue Bossa' },
      ]);
    },
  );

  it('takes Opus 1 and Opus 2 as two songs', () => {
    expect(starts([titledPage('Opus 1'), titledPage('Opus 2')])).toEqual([
      { page: 1, title: 'Opus 1' },
      { page: 2, title: 'Opus 2' },
    ]);
  });

  it.each(['(continued)', 'cont.', "Cont'd", 'CONTINUED'])('a standalone %s makes the page no start', (marker) => {
    expect(startPages([titledPage('Wave'), solosPage([corner(marker)]), titledPage('Blue Bossa')])).toEqual([1, 3]);
  });

  describe('standalone numeric markers', () => {
    const five = ['All of Me', 'Blue Bossa', 'Corcovado', 'Wave', 'Desafinado'].map((t) => titledPage(t));

    it.each(['Page 2', 'p. 2', 'pg 2', '2 of 3', 'Page 2 of 3', '(page 2)'])(
      'a %s on the second page of the current song makes it no start',
      (marker) => {
        expect(startPages([...five, solosPage([corner(marker)])])).toEqual([1, 2, 3, 4, 5]);
      },
    );

    // A lone number may be a time signature's digit, a tuplet's 3, a bar number or a volta: never a marker.
    it.each(['2', '- 2 -', '(2)', '2.'])('a bare %s is no marker: the page is a start', (marker) => {
      expect(startPages([...five, solosPage([corner(marker)])])).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('a titled page with a lone 4 after a three-page song is a start', () => {
      const pages = [titledPage('Wave'), untitledPage(), untitledPage(), titledPage('Blue Bossa', [corner('4')]), titledPage('Corcovado')];
      expect(startPages(pages)).toEqual([1, 4, 5]);
    });

    it('a worded number that is not the page\'s place in the song does not suppress a new title', () => {
      expect(starts([...five, solosPage([corner('Page 7')])]).map((s) => s.title)).toEqual([
        'All of Me', 'Blue Bossa', 'Corcovado', 'Wave', 'Desafinado', 'Solos',
      ]);
    });

    it('counts the place from the song\'s first page', () => {
      const pages = [titledPage('Wave'), untitledPage([corner('Page 2')]), solosPage([corner('Page 3')]), titledPage('Blue Bossa')];
      expect(startPages(pages)).toEqual([1, 4]);
    });

    it('two volumes joined, each printed 1 to 40 with a title on every page, give a start per page', () => {
      const volume = (name: string) => Array.from({ length: 40 }, (_, i) => titledPage(`${name} Tune ${i + 1}`, [corner(String(i + 1))]));
      const pages = [...volume('Red'), ...volume('Blue')];
      expect(startPages(pages)).toEqual(pages.map((_, i) => i + 1));
    });

    it.each([[['1', '2', '3', '4']], [['57', '58', '59', '60']], [['Page 1', 'Page 2', 'Page 3', 'Page 4']]])(
      'book page numbers %j are not markers',
      (numbers) => {
        const pages = ['All of Me', 'Blue Bossa', 'Corcovado', 'Wave'].map((t, i) => titledPage(t, [corner(numbers[i])]));
        expect(startPages(pages)).toEqual([1, 2, 3, 4]);
      },
    );
  });

  describe('junk is never a title', () => {
    const junk = [
      '12',
      '© 1950 Some Publisher',
      'Copyright 1950',
      'A',
      'Cm7 F7 Bb',
      'Bb Tenor Sax',
      'q = 120',
      'Page 3',
      '(continued)',
      `${'A sentence that runs on and on '.repeat(3)}`.trim(),
      'one two six ten one two six ten one two six ten one',
    ];

    it.each(junk)('a page with only %s at title size is no start', (text) => {
      expect(startPages([titledPage('Wave'), pageOf([run(text, 60, 24)]), titledPage('Blue Bossa')])).toEqual([1, 3]);
    });

    // "(continued)" is left out here: beside a title it is a marker, and the page is no start (above).
    it.each(junk.filter((t) => t !== '(continued)'))('beside a larger %s the real title is taken', (text) => {
      const mixed = titledPage('Real Song', [run(text, 28, 30)]);
      expect(starts([titledPage('Wave'), mixed, titledPage('Blue Bossa')])).toEqual([
        { page: 1, title: 'Wave' },
        { page: 2, title: 'Real Song' },
        { page: 3, title: 'Blue Bossa' },
      ]);
    });
  });

  describe('a title that begins with By', () => {
    it.each(['By the Time I Get to Phoenix', 'By Myself'])('%s is a start', (title) => {
      expect(starts([titledPage('Wave'), titledPage(title), titledPage('Blue Bossa')])).toEqual([
        { page: 1, title: 'Wave' },
        { page: 2, title },
        { page: 3, title: 'Blue Bossa' },
      ]);
    });

    it('a small credit line is still not a title, under a title or alone on a page', () => {
      const credit = run('by Antonio Carlos Jobim', 90, 11, 400);
      expect(starts([titledPage('Wave', [credit]), pageOf([credit]), titledPage('Blue Bossa', [credit])])).toEqual([
        { page: 1, title: 'Wave' },
        { page: 3, title: 'Blue Bossa' },
      ]);
    });

    it('a worded credit at title size is still not a title', () => {
      const credit = run('Music by Antonio Carlos Jobim', 60, 24);
      expect(startPages([titledPage('Wave'), pageOf([credit]), titledPage('Blue Bossa')])).toEqual([1, 3]);
    });
  });

  it('drops a sub-heading below the usual title size', () => {
    const chorus = pageOf([run('Chorus', 60, 16, 250)]);
    const pages = [titledPage('Wave'), chorus, titledPage('Blue Bossa'), untitledPage(), titledPage('Corcovado')];
    expect(startPages(pages)).toEqual([1, 3, 5]);
  });

  it('finds titles the same size as every other word by the 16 pt fallback', () => {
    const chordPage = (title: string) =>
      pageOf([run(title, 60, 20, 200), run('Cm7', 120, 14, 80), run('F7', 120, 14, 300), run('Bb', 160, 14, 80)], { bare: true });
    expect(starts([chordPage('Song One'), chordPage('Song Two'), chordPage('Song Three')])).toEqual([
      { page: 1, title: 'Song One' },
      { page: 2, title: 'Song Two' },
      { page: 3, title: 'Song Three' },
    ]);
  });

  it('joins a title wrapped onto two lines', () => {
    const wrapped = pageOf([run('When the Lights Go Down in the Old Town', 60, 24, 72), run('Tonight Again', 90, 24, 228)]);
    expect(starts([wrapped, titledPage('Wave')])).toEqual([
      { page: 1, title: 'When the Lights Go Down in the Old Town Tonight Again' },
      { page: 2, title: 'Wave' },
    ]);
  });

  describe('a book name printed on every page', () => {
    const header = (size: number) => run('Gig Book 2026', 25, size);
    const song = (title: string, size: number) => [
      titledPage(title, [header(size)]), untitledPage([header(size)]), untitledPage([header(size)]),
    ];

    it('is not a title: three songs of three pages keep their starts', () => {
      expect(starts([...song('Song A', 14), ...song('Song B', 14), ...song('Song C', 14)])).toEqual([
        { page: 1, title: 'Song A' },
        { page: 4, title: 'Song B' },
        { page: 7, title: 'Song C' },
      ]);
    });

    it('is not a title when it is larger than the titles', () => {
      expect(startPages([...song('Song A', 30), ...song('Song B', 30), ...song('Song C', 30)])).toEqual([1, 4, 7]);
    });

    it('gives no guesses when it is the only title-sized line on every page', () => {
      expect(starts(Array.from({ length: 6 }, () => pageOf([run('Gig Book 2026', 60, 24, 150)])))).toEqual([]);
    });

    it('is not a title when one page in the middle lacks it', () => {
      const pages = [...song('Song A', 14), ...song('Song B', 14), ...song('Song C', 14)];
      pages[4] = untitledPage();
      expect(startPages(pages)).toEqual([1, 4, 7]);
    });

    it('a song\'s own title repeated on its pages is not a header, even on most pages of a small PDF', () => {
      const a = [titledPage('Song A'), titledPage('Song A'), titledPage('Song A')];
      expect(starts([...a, titledPage('Song B'), titledPage('Song C')])).toEqual([
        { page: 1, title: 'Song A' },
        { page: 4, title: 'Song B' },
        { page: 5, title: 'Song C' },
      ]);
      expect(starts([...a, titledPage('Song B')])).toEqual([
        { page: 1, title: 'Song A' },
        { page: 4, title: 'Song B' },
      ]);
    });

    it.each([14, 24, 30])('is not a title at size %d when the cover page lacks it', (size) => {
      const pages = [titledPage('Cover Page'), ...song('Song A', size), ...song('Song B', size), ...song('Song C', size)];
      expect(starts(pages)).toEqual([
        { page: 1, title: 'Cover Page' },
        { page: 2, title: 'Song A' },
        { page: 5, title: 'Song B' },
        { page: 8, title: 'Song C' },
      ]);
    });

    it('is not a title when the cover and the last page lack it', () => {
      const pages = [titledPage('Cover Page'), ...song('Song A', 30), ...song('Song B', 30), titledPage('Index')];
      expect(startPages(pages)).toEqual([1, 2, 5, 8]);
    });

    it('a long song\'s title under a book name is still that song\'s, on most pages of a small PDF', () => {
      const a = Array.from({ length: 3 }, () => titledPage('Song A', [header(14)]));
      expect(startPages([...a, titledPage('Song B', [header(14)])])).toEqual([1, 4]);
    });

    it('leaves a two-page PDF alone', () => {
      expect(startPages([titledPage('Song A', [header(14)]), titledPage('Song B', [header(14)])])).toEqual([1, 2]);
    });
  });

  it('gives nothing for fewer than two starts', () => {
    expect(starts([titledPage('Wave'), untitledPage(), untitledPage()])).toEqual([]);
    expect(starts([BLANK_PAGE, BLANK_PAGE])).toEqual([]);
    expect(starts([untitledPage(), untitledPage()])).toEqual([]);
    expect(guessSongStarts([])).toEqual([]);
  });

  it('takes a page with no text inside a text PDF as a continuation', () => {
    expect(startPages([titledPage('Wave'), null, BLANK_PAGE, titledPage('Blue Bossa')])).toEqual([1, 4]);
  });

  it('trims a title and collapses its spaces', () => {
    const untidy = (page: FirstPageText): PageTitleSummary => {
      const summary = summarizePage(page);
      return { ...summary, topLines: summary.topLines.map((l) => ({ ...l, text: `  ${l.text.replace(/ /g, '   ')} ` })) };
    };
    expect(guessSongStarts([untidy(titledPage('Blue Bossa')), untidy(titledPage('All of Me'))])).toEqual([
      { page: 1, title: 'Blue Bossa' },
      { page: 2, title: 'All of Me' },
    ]);
  });
});
