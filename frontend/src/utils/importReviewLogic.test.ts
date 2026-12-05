import { describe, expect, it } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import type { TitleClashCandidate } from '@/storage/chartStore';
import type { ImportGuess } from './importGuessLogic';
import { guessFromFirstPage, type PageGuess } from './pageTextGuessLogic';
import {
  catalogTitleIndex,
  combineGuesses,
  fileSizeLabel,
  filesLabel,
  heldChartsOfShelf,
  importColumns,
  importItemsOf,
  importSourceLine,
  importSummaryLine,
  initialReview,
  isBlockingNote,
  noteLine,
  pageKeyLabel,
  pagesLabel,
  reviewReducer,
  reviewSummary,
  rowNotes,
  type CatalogTitleIndex,
  type ReviewAction,
  type ReviewState,
} from './importReviewLogic';

function hosted(title: string, composer: string | null, songId = `s-${title}`): SongSummary {
  return { title, composer, song_id: songId, default_key: 'c' } as SongSummary;
}

const ST_LOUIS = hosted('St. Louis Blues', 'W.C. Handy');
const CATALOG = catalogTitleIndex([ST_LOUIS]);
const EMPTY: CatalogTitleIndex = new Map();

/** What Task 2's guesser gives for page A (St. Louis Blues). */
const PAGE_A: PageGuess = {
  title: { value: 'St. Louis Blues', source: 'pageTop' },
  composer: { value: 'W. C. Handy', source: 'pageCredit' },
  pageKey: { value: 'g', source: 'pageChords' },
};

/** What Task 2's guesser gives for page B (After You've Gone, a B♭ tenor part). */
const PAGE_B: PageGuess = {
  title: { value: "After You've Gone", source: 'pageTop' },
  composer: { value: 'Turner Layton', source: 'pageCredit', label: 'Music by' },
  pageKey: { value: 'c', source: 'pageChords' },
  writtenFor: { value: 'Bb', source: 'pageTop' },
};

/** What Task 2's guesser gives for the Hot Cha page: a Concert Key line, chords from F to F. */
const PAGE_HOT_CHA: PageGuess = {
  title: { value: 'Hot Cha', source: 'pageTop' },
  composer: { value: 'Jr Walker', source: 'pageCredit' },
  concertKey: { value: 'bf', source: 'pageKeyLine' },
  writtenFor: { value: 'C', source: 'pageKeyLine' },
  pageKey: { value: 'f', source: 'pageChords' },
};

function pdf(name: string, size = 1000): File {
  const file = new File(['%PDF'], name, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

const ST_LOUIS_FILE = pdf('St Louis Blues - G.pdf');
const AYG_FILE = pdf('after_youve_gone_Bb_tenor.pdf');
const TEXT_FILE = new File(['hello'], 'notes.txt', { type: 'text/plain' });
const BIG_FILE = pdf('big.pdf', 21 * 1024 * 1024);

function fileGuess(fileName: string): ImportGuess {
  return combineGuesses({ fileName, info: {}, page: null, catalog: EMPTY });
}

function read(
  id: string,
  guess: ImportGuess,
  opts: { pages?: number | null; held?: readonly TitleClashCandidate[]; sha256?: string | null; hasText?: boolean } = {},
): ReviewAction {
  return {
    type: 'READ',
    id,
    pages: opts.pages ?? null,
    hasText: opts.hasText ?? true,
    guess,
    sha256: opts.sha256 ?? null,
    held: opts.held ?? [],
  };
}

function run(state: ReviewState, ...actions: ReviewAction[]): ReviewState {
  return actions.reduce(reviewReducer, state);
}

function row(state: ReviewState, id: string) {
  const found = state.rows.find((r) => r.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
}

describe('catalogTitleIndex', () => {
  it('keys hosted rows by their loose title, the first row winning, and leaves Drive rows out', () => {
    const index = catalogTitleIndex([
      ST_LOUIS,
      hosted('St Louis Blues', 'Someone Else'),
      hosted('Wave', 'Mine', 'drv:w'),
    ]);
    expect(index.get('st louis blues')?.composer).toBe('W.C. Handy');
    expect(index.has('wave')).toBe(false);
  });
});

describe('combineGuesses', () => {
  it('takes the page title when it agrees with the file name, the page credit, and the file name key', () => {
    expect(combineGuesses({ fileName: 'St Louis Blues - G.pdf', info: {}, page: PAGE_A, catalog: CATALOG })).toEqual({
      title: { value: 'St. Louis Blues', source: 'pageTop' },
      composer: { value: 'W. C. Handy', source: 'pageCredit' },
      pageKey: { value: 'g', source: 'fileName' },
    });
  });

  it('with no page, takes the file name title and the catalog composer', () => {
    expect(combineGuesses({ fileName: 'St Louis Blues - G.pdf', info: {}, page: null, catalog: CATALOG })).toEqual({
      title: { value: 'St Louis Blues', source: 'fileName' },
      composer: { value: 'W.C. Handy', source: 'catalog' },
      pageKey: { value: 'g', source: 'fileName' },
    });
  });

  it("names a scanned page by its file when the properties hold a layout program's default title", () => {
    // Eric's "Oye Como Va.pdf" (#1150): a page image, a distributor's line at the foot, Title "Layout 1 (Page 1)".
    const page = guessFromFirstPage({
      width: 612,
      height: 792,
      items: [
        {
          str: "DELIVERED BY HAL LEONARD'S CD-ROM SHEET MUSIC. DO NOT COPY, REPRODUCE, OR DIGITALLY TRANSFER.",
          x: 58, top: 777, width: 496, size: 9, font: 'Helvetica-Bold',
        },
      ],
    });
    const guess = combineGuesses({
      fileName: 'Oye Como Va.pdf',
      info: { title: 'Layout 1 (Page 1)' },
      page,
      catalog: new Map(),
    });
    expect(guess.title).toEqual({ value: 'Oye Como Va', source: 'fileName' });
    expect(guess.composer).toBeUndefined();
  });

  it('reads a file name key next to a B♭ part as concert (Decision 4)', () => {
    expect(fileGuess('Body and Soul - Db - Bb tenor.pdf')).toEqual({
      title: { value: 'Body and Soul', source: 'fileName' },
      pageKey: { value: 'ef', source: 'fileName', concertKey: 'df' },
      writtenFor: { value: 'Bb', source: 'fileName' },
    });
  });

  it('gives the file title over an all-capitals page title, and drops junk properties', () => {
    const guess = combineGuesses({
      fileName: 'Careless Love.pdf',
      info: { title: 'Microsoft Word - careless love.docx', author: 'Administrator' },
      page: { title: { value: 'CARELESS LOVE', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess).toEqual({ title: { value: 'Careless Love', source: 'fileName' } });
  });

  it('gives the file title over an all-capitals page title, before a properties title that agrees with nothing', () => {
    const guess = combineGuesses({
      fileName: 'Careless Love.pdf',
      info: { title: 'Song 12' },
      page: { title: { value: 'CARELESS LOVE', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'Careless Love', source: 'fileName' });
  });

  it('gives an all-capitals page title when the file name looks untitled and no properties title agrees', () => {
    const guess = combineGuesses({
      fileName: 'scan0042.pdf',
      info: { title: 'Song 12' },
      page: { title: { value: 'CARELESS LOVE', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'CARELESS LOVE', source: 'pageTop' });
  });

  it('takes the page title when the file name looks untitled', () => {
    const guess = combineGuesses({
      fileName: 'scan0042.pdf',
      info: {},
      page: { title: { value: 'Wave', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'Wave', source: 'pageTop' });
  });

  it('keeps the file title when the page title agrees with nothing', () => {
    const guess = combineGuesses({
      fileName: 'Wave.pdf',
      info: {},
      page: { title: { value: 'Lead Sheet Edition', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'Wave', source: 'fileName' });
  });

  describe('properties (part A)', () => {
    const info = { title: 'Avalon', author: 'Al Jolson, Vincent Rose' };

    it('the properties title wins over a page title that agrees with nothing; a page credit wins over the Author', () => {
      const guess = combineGuesses({
        fileName: 'jc2-014.pdf',
        info,
        page: {
          title: { value: 'Jazz Classics Vol 2', source: 'pageTop' },
          composer: { value: 'Hal Leonard', source: 'pageCredit' },
        },
        catalog: EMPTY,
      });
      expect(guess.title).toEqual({ value: 'Avalon', source: 'properties' });
      expect(guess.composer).toEqual({ value: 'Hal Leonard', source: 'pageCredit' });
    });

    it('the Author never fills the composer (in real files it names the engraver)', () => {
      const guess = combineGuesses({
        fileName: 'jc2-014.pdf',
        info,
        page: { title: { value: 'Jazz Classics Vol 2', source: 'pageTop' } },
        catalog: EMPTY,
      });
      expect(guess.composer).toBeUndefined();
    });

    it('a page title that agrees with the properties title wins', () => {
      const guess = combineGuesses({
        fileName: 'jc2-014.pdf',
        info,
        page: { title: { value: 'Avalon', source: 'pageTop' } },
        catalog: EMPTY,
      });
      expect(guess.title).toEqual({ value: 'Avalon', source: 'pageTop' });
    });

    it('an all-capitals page title that agrees with the properties gives the properties title', () => {
      const guess = combineGuesses({
        fileName: 'jc2-014.pdf',
        info,
        page: { title: { value: 'AVALON', source: 'pageTop' } },
        catalog: EMPTY,
      });
      expect(guess.title).toEqual({ value: 'Avalon', source: 'properties' });
    });
  });

  it('a file name key beats the page chords', () => {
    const guess = combineGuesses({
      fileName: 'Wave - G.pdf',
      info: {},
      page: { pageKey: { value: 'f', source: 'pageChords' } },
      catalog: EMPTY,
    });
    expect(guess.pageKey).toEqual({ value: 'g', source: 'fileName' });
  });

  it('reads Hot Cha: the page title, the Concert Key line as the key, the file name written for', () => {
    const guess = combineGuesses({ fileName: 'Hot Cha.Concert.pdf', info: {}, page: PAGE_HOT_CHA, catalog: EMPTY });
    expect(guess).toEqual({
      title: { value: 'Hot Cha', source: 'pageTop' },
      composer: { value: 'Jr Walker', source: 'pageCredit' },
      pageKey: { value: 'bf', source: 'pageKeyLine', concertKey: 'bf' },
      writtenFor: { value: 'C', source: 'fileName' },
    });
  });

  it('shows a Concert Key line as the page key of the file name part', () => {
    const guess = combineGuesses({
      fileName: 'Flying Home - Bb clarinet.pdf',
      info: {},
      page: {
        concertKey: { value: 'ef', source: 'pageKeyLine' },
        writtenFor: { value: 'C', source: 'pageKeyLine' },
      },
      catalog: EMPTY,
    });
    expect(guess.writtenFor).toEqual({ value: 'Bb', source: 'fileName' });
    expect(guess.pageKey).toEqual({ value: 'f', source: 'pageKeyLine', concertKey: 'ef' });
  });

  it('a Concert Key line beats the file name key, and an instrument line gives written for', () => {
    const guess = combineGuesses({
      fileName: 'Wave - G.pdf',
      info: {},
      page: {
        concertKey: { value: 'ef', source: 'pageKeyLine' },
        writtenFor: { value: 'Bb', source: 'pageTop' },
      },
      catalog: EMPTY,
    });
    expect(guess.writtenFor).toEqual({ value: 'Bb', source: 'pageTop' });
    expect(guess.pageKey).toEqual({ value: 'f', source: 'pageKeyLine', concertKey: 'ef' });
  });

  it('takes the page title when the file name runs its words together', () => {
    const guess = combineGuesses({
      fileName: 'NewOrleans(Hoagy).CONCERT.pdf',
      info: {},
      page: { title: { value: 'New Orleans', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'New Orleans', source: 'pageTop' });
  });

  it('two titles agree when one starts with the other and the shorter has four characters or more', () => {
    const longer = combineGuesses({
      fileName: 'Body and Soul.pdf',
      info: {},
      page: { title: { value: 'Body and Soul (Ballad)', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(longer.title).toEqual({ value: 'Body and Soul (Ballad)', source: 'pageTop' });
    const short = combineGuesses({
      fileName: 'Bye.pdf',
      info: {},
      page: { title: { value: 'Bye Bye Blackbird', source: 'pageTop' } },
      catalog: EMPTY,
    });
    expect(short.title).toEqual({ value: 'Bye', source: 'fileName' });
  });

  describe('All My Love: properties that agree, an Author, the catalog', () => {
    const input = {
      fileName: 'All My Love.concert.pdf',
      info: { title: 'all My Love', author: 'Bernice Maslan' },
      page: { title: { value: 'All My Love', source: 'pageTop' } } as PageGuess,
    };

    it('takes the page title, and no composer from the Author', () => {
      const guess = combineGuesses({ ...input, catalog: EMPTY });
      expect(guess.title).toEqual({ value: 'All My Love', source: 'pageTop' });
      expect(guess.composer).toBeUndefined();
    });

    it('takes the catalog composer', () => {
      const guess = combineGuesses({ ...input, catalog: catalogTitleIndex([hosted('All My Love', 'Paul Durand')]) });
      expect(guess.composer).toEqual({ value: 'Paul Durand', source: 'catalog' });
    });
  });

  it('the file name carries a title the page guesser refuses as junk (Concert for Cootie)', () => {
    const guess = combineGuesses({
      fileName: 'Concert for Cootie.pdf',
      info: {},
      page: { composer: { value: 'Duke Ellington', source: 'pageCredit' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'Concert for Cootie', source: 'fileName' });
    expect(guess.writtenFor).toBeUndefined();
  });

  it('the file name carries a title the page guesser read as a credit (By the River)', () => {
    const guess = combineGuesses({
      fileName: 'By the River.pdf',
      info: {},
      page: { composer: { value: 'the River', source: 'pageCredit', label: 'By' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'By the River', source: 'fileName' });
    // "By the River", read as one line, is the title: not a credit.
    expect(guess.composer).toBeUndefined();
  });

  it('keeps a credit whose line only starts like the title (Music, Music by Cole Porter)', () => {
    const guess = combineGuesses({
      fileName: 'Music.pdf',
      info: {},
      page: { composer: { value: 'Cole Porter', source: 'pageCredit', label: 'Music by' } },
      catalog: EMPTY,
    });
    expect(guess.title).toEqual({ value: 'Music', source: 'fileName' });
    expect(guess.composer).toEqual({ value: 'Cole Porter', source: 'pageCredit', label: 'Music by' });
  });

  it('keeps a credit whose line does not read as the title', () => {
    const guess = combineGuesses({
      fileName: 'Wave.pdf',
      info: {},
      page: { composer: { value: 'Antonio Carlos Jobim', source: 'pageCredit', label: 'Music by' } },
      catalog: EMPTY,
    });
    expect(guess.composer).toEqual({ value: 'Antonio Carlos Jobim', source: 'pageCredit', label: 'Music by' });
  });
});

describe('heldChartsOfShelf', () => {
  it('keeps Drive rows only, with the format, and for a PDF its key, written for and hash', () => {
    const shelf = [
      ST_LOUIS,
      { title: 'P', song_id: 'drv:p', format: 'pdf-upload', pdf_file_id: 'p', default_key: '', written_for: 'Bb' },
      {
        title: 'Q',
        song_id: 'drv:q',
        format: 'pdf-upload',
        pdf_file_id: 'q',
        default_key: 'f',
        chart_sha256: 'c'.repeat(64),
      },
      { title: 'Wave', song_id: 'drv:w', format: 'barstock', chart_content: 'x', default_key: 'g' },
      { title: 'Core', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', default_key: 'c' },
    ] as SongSummary[];
    expect(heldChartsOfShelf(shelf)).toEqual([
      { id: 'drv:p', title: 'P', format: 'pdf-upload', writtenFor: 'Bb' },
      { id: 'drv:q', title: 'Q', format: 'pdf-upload', defaultKey: 'f', sha256: 'c'.repeat(64) },
      { id: 'drv:w', title: 'Wave', format: 'barstock' },
      { id: 'drv:l', title: 'Core', format: 'lilypond' },
    ]);
  });
});

describe('initialReview', () => {
  const state = initialReview([ST_LOUIS_FILE, AYG_FILE, TEXT_FILE, BIG_FILE], 'C');

  it('makes a row per file, filled from the file name, invalid files left out and read', () => {
    expect(state.rows.map((r) => r.id)).toEqual(['row-0', 'row-1', 'row-2', 'row-3']);
    const r0 = row(state, 'row-0');
    expect(r0.draft).toEqual({ title: 'St Louis Blues', composer: '', writtenFor: 'C', pageKey: 'g' });
    expect(r0.marks).toEqual({ title: { source: 'fileName' }, pageKey: { source: 'fileName' } });
    expect(r0.read).toBe('pending');
    expect(r0.skipped).toBe(false);
    expect(r0.invalid).toBeNull();
    expect(r0.size).toBe(1000);
    expect(r0.fileName).toBe('St Louis Blues - G.pdf');
    expect(r0.sha256).toBeNull();
    const r1 = row(state, 'row-1');
    expect(r1.draft.writtenFor).toBe('Bb');
    expect(r1.marks.writtenFor).toEqual({ source: 'fileName' });
    expect(row(state, 'row-2')).toMatchObject({ invalid: 'notPdf', skipped: true, read: 'done' });
    expect(row(state, 'row-3')).toMatchObject({ invalid: 'tooBig', skipped: true, read: 'done' });
  });

  it('defaults written for to the person’s instrument, unmarked', () => {
    const r = row(initialReview([pdf('Wave.pdf')], 'Eb'), 'row-0');
    expect(r.draft.writtenFor).toBe('Eb');
    expect(r.marks.writtenFor).toBeUndefined();
  });

  it('sums up before anything is read', () => {
    expect(reviewSummary(state, rowNotes(state, [], EMPTY))).toEqual({
      included: 2,
      pages: 0,
      reading: 2,
      blocked: 0,
      canImport: false,
    });
  });

  it('gives an invalid row only its reason', () => {
    const notes = rowNotes(state, [], EMPTY);
    expect(notes.get('row-2')).toEqual([{ kind: 'notPdf' }]);
    expect(notes.get('row-3')).toEqual([{ kind: 'tooBig' }]);
  });
});

describe('reviewReducer', () => {
  const start = () => initialReview([ST_LOUIS_FILE, AYG_FILE, TEXT_FILE, BIG_FILE], 'C');
  const stLouisGuess = combineGuesses({ fileName: 'St Louis Blues - G.pdf', info: {}, page: PAGE_A, catalog: CATALOG });
  const aygGuess = combineGuesses({ fileName: 'after_youve_gone_Bb_tenor.pdf', info: {}, page: PAGE_B, catalog: CATALOG });

  it('READ fills the guessed fields and their marks', () => {
    const s = run(start(), read('row-0', stLouisGuess, { pages: 2, sha256: 'a'.repeat(64) }));
    const r = row(s, 'row-0');
    expect(r.draft).toEqual({ title: 'St. Louis Blues', composer: 'W. C. Handy', writtenFor: 'C', pageKey: 'g' });
    expect(r.marks).toEqual({
      title: { source: 'pageTop' },
      composer: { source: 'pageCredit' },
      pageKey: { source: 'fileName' },
    });
    expect(r.pages).toBe(2);
    expect(r.hasText).toBe(true);
    expect(r.read).toBe('done');
    expect(r.sha256).toBe('a'.repeat(64));
    expect(r.skipped).toBe(false);
  });

  it('READ never writes over a field the person changed', () => {
    const s = run(start(), { type: 'EDIT', id: 'row-1', field: 'title', value: 'AYG' }, read('row-1', aygGuess));
    const r = row(s, 'row-1');
    expect(r.draft.title).toBe('AYG');
    expect(r.marks.title).toBeUndefined();
    expect(r.draft.composer).toBe('Turner Layton');
    expect(r.marks.composer).toEqual({ source: 'pageCredit', label: 'Music by' });
  });

  it('READ keeps what a guess lacks', () => {
    const s = run(start(), read('row-0', fileGuess('St Louis Blues - G.pdf')));
    expect(row(s, 'row-0').draft).toEqual({ title: 'St Louis Blues', composer: '', writtenFor: 'C', pageKey: 'g' });
  });

  it('skips a row with the same labels as a held PDF: Already in your charts', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:h', title: 'St. Louis Blues', format: 'pdf-upload', defaultKey: 'g' }];
    const s = run(start(), read('row-0', stLouisGuess, { pages: 2, held }));
    expect(row(s, 'row-0').skipped).toBe(true);
    expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
  });

  it('does not skip a row titled like a held score: another version of the song', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:s', title: 'St. Louis Blues', format: 'barstock' }];
    const s = run(start(), read('row-0', stLouisGuess, { held }));
    expect(row(s, 'row-0').skipped).toBe(false);
    expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'otherCopyHeld' }]);
    expect(reviewSummary(s, rowNotes(s, held, EMPTY)).blocked).toBe(0);
  });

  it('a row titled like a held score also notes the catalog when the catalog has it', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:s', title: 'St. Louis Blues', format: 'lilypond' }];
    const s = run(start(), read('row-0', stLouisGuess, { held }));
    expect(rowNotes(s, held, CATALOG).get('row-0')).toEqual([{ kind: 'alsoInCatalog' }, { kind: 'otherCopyHeld' }]);
  });

  describe('two rows with the same labels', () => {
    const waves = () =>
      run(
        initialReview([pdf('Wave.pdf'), pdf('Wave (1).pdf')], 'C'),
        read('row-0', fileGuess('Wave.pdf'), { sha256: 'a'.repeat(64) }),
        read('row-1', fileGuess('Wave (1).pdf'), { sha256: 'b'.repeat(64) }),
      );

    it('skips the later one: Same as Wave.pdf; a label change clears the note, Include includes it', () => {
      let s = waves();
      expect(row(s, 'row-1').skipped).toBe(true);
      expect(rowNotes(s, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Wave.pdf' }]);
      s = run(s, { type: 'EDIT', id: 'row-1', field: 'writtenFor', value: 'Bb' });
      expect(rowNotes(s, [], EMPTY).get('row-1')).toEqual([]);
      expect(row(s, 'row-1').skipped).toBe(true);
      s = run(s, { type: 'INCLUDE', id: 'row-1' });
      expect(reviewSummary(s, rowNotes(s, [], EMPTY))).toMatchObject({ included: 2, blocked: 0, canImport: true });
    });

    it('a skipped row clashes with nothing', () => {
      const s = run(
        waves(),
        { type: 'SKIP', id: 'row-0' },
        { type: 'INCLUDE', id: 'row-1' },
      );
      expect(row(s, 'row-1').draft.writtenFor).toBe('C');
      expect(rowNotes(s, [], EMPTY).get('row-1')).toEqual([]);
      expect(reviewSummary(s, rowNotes(s, [], EMPTY))).toMatchObject({ included: 1, blocked: 0, canImport: true });
    });
  });

  it('INCLUDE leaves an invalid row out', () => {
    const s = run(start(), { type: 'INCLUDE', id: 'row-2' });
    expect(row(s, 'row-2').skipped).toBe(true);
  });

  it('EDIT writtenFor takes only a written for value', () => {
    const s = run(start(), { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'tuba' });
    expect(row(s, 'row-0').draft.writtenFor).toBe('C');
  });

  it('EDIT pageKey takes only a key choice or nothing', () => {
    let s = run(start(), { type: 'EDIT', id: 'row-0', field: 'pageKey', value: 'zz' });
    expect(row(s, 'row-0').draft.pageKey).toBe('g');
    expect(row(s, 'row-0').edited).toEqual([]);
    s = run(s, { type: 'EDIT', id: 'row-0', field: 'pageKey', value: 'efm' });
    expect(row(s, 'row-0').draft.pageKey).toBe('efm');
    s = run(s, { type: 'EDIT', id: 'row-0', field: 'pageKey', value: '' });
    expect(row(s, 'row-0').draft.pageKey).toBe('');
  });

  it('READ shows a Concert Key line in the written for the person chose', () => {
    const guess = combineGuesses({
      fileName: 'Wave.pdf',
      info: {},
      page: { concertKey: { value: 'ef', source: 'pageKeyLine' }, writtenFor: { value: 'C', source: 'pageKeyLine' } },
      catalog: EMPTY,
    });
    expect(guess.pageKey).toEqual({ value: 'ef', source: 'pageKeyLine', concertKey: 'ef' });
    const s = run(
      initialReview([pdf('Wave.pdf')], 'C'),
      { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' },
      read('row-0', guess),
    );
    expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'Bb', pageKey: 'f' });
    expect(row(s, 'row-0').marks.pageKey).toEqual({ source: 'pageKeyLine', concertKey: 'ef' });
  });

  describe('a key derived from a concert key follows a corrected written for', () => {
    // A page with "Transposed for Clarinet" and "Concert Key Eb": written for guessed C, the page key E♭.
    const concertEbGuess = () =>
      combineGuesses({
        fileName: 'Wave.pdf',
        info: {},
        page: { concertKey: { value: 'ef', source: 'pageKeyLine' }, writtenFor: { value: 'C', source: 'pageKeyLine' } },
        catalog: EMPTY,
      });

    it('a Concert Key line: B♭ shows F, E♭ shows C, the mark kept', () => {
      let s = run(initialReview([pdf('Wave.pdf')], 'C'), read('row-0', concertEbGuess()));
      expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'C', pageKey: 'ef' });
      s = run(s, { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' });
      expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'Bb', pageKey: 'f' });
      expect(row(s, 'row-0').marks.pageKey).toEqual({ source: 'pageKeyLine', concertKey: 'ef' });
      expect(row(s, 'row-0').edited).toEqual(['writtenFor']);
      s = run(s, { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Eb' });
      expect(row(s, 'row-0').draft.pageKey).toBe('c');
      expect(importItemsOf(s, rowNotes(s, [], EMPTY))[0].details).toMatchObject({ key: 'ef', writtenFor: 'Eb' });
    });

    it('a key the person changed is never touched', () => {
      const s = run(
        initialReview([pdf('Wave.pdf')], 'C'),
        read('row-0', concertEbGuess()),
        { type: 'EDIT', id: 'row-0', field: 'pageKey', value: 'g' },
        { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' },
      );
      expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'Bb', pageKey: 'g' });
    });

    it('a key read from the chords, not from a concert key, stays as it is', () => {
      const s = run(
        initialReview([pdf('Wave.pdf')], 'C'),
        read('row-0', { title: { value: 'Wave', source: 'fileName' }, pageKey: { value: 'g', source: 'pageChords' } }),
        { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' },
      );
      expect(row(s, 'row-0').draft.pageKey).toBe('g');
    });

    it('a file name key next to a B♭ part (Decision 4): written for set to C shows D♭', () => {
      const s = run(initialReview([pdf('Body and Soul - Db - Bb tenor.pdf')], 'C'), {
        type: 'EDIT',
        id: 'row-0',
        field: 'writtenFor',
        value: 'C',
      });
      expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'C', pageKey: 'df' });
      expect(row(s, 'row-0').marks.pageKey).toEqual({ source: 'fileName', concertKey: 'df' });
    });

    it('READ with no written for in the guess shows the concert key in the row’s written for', () => {
      const guess: ImportGuess = { pageKey: { value: 'ef', source: 'pageKeyLine', concertKey: 'ef' } };
      const s = run(initialReview([pdf('Wave.pdf')], 'Bb'), read('row-0', guess));
      expect(row(s, 'row-0').draft).toMatchObject({ writtenFor: 'Bb', pageKey: 'f' });
    });
  });

  it('an empty title blocks the import', () => {
    const s = run(
      initialReview([pdf('Wave.pdf')], 'C'),
      read('row-0', fileGuess('Wave.pdf'), { pages: 1 }),
      { type: 'EDIT', id: 'row-0', field: 'title', value: '  ' },
    );
    const notes = rowNotes(s, [], EMPTY);
    expect(notes.get('row-0')).toContainEqual({ kind: 'noTitle' });
    expect(reviewSummary(s, notes)).toEqual({ included: 1, pages: 1, reading: 0, blocked: 1, canImport: false });
  });

  it('notes a title also in the catalog', () => {
    const s = run(start(), read('row-0', stLouisGuess));
    expect(rowNotes(s, [], CATALOG).get('row-0')).toEqual([{ kind: 'alsoInCatalog' }]);
  });

  it('notes another held copy of the title, and does not skip the row', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:w', title: 'Wave', format: 'pdf-upload', writtenFor: 'Bb' }];
    const s = run(initialReview([pdf('Wave.pdf')], 'C'), read('row-0', fileGuess('Wave.pdf'), { held }));
    expect(row(s, 'row-0').skipped).toBe(false);
    expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'otherCopyHeld' }]);
  });

  it('notes a held score of the same loose title among other held charts (any format counts)', () => {
    const held: TitleClashCandidate[] = [
      { id: 'drv:a', title: 'Autumn Leaves', format: 'lilypond' },
      { id: 'drv:s', title: 'WAVE!', format: 'lilypond' },
      { id: 'drv:b', title: 'Blue Bossa', format: 'barstock' },
    ];
    const s = run(initialReview([pdf('Wave.pdf')], 'C'), read('row-0', fileGuess('Wave.pdf'), { held }));
    expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'otherCopyHeld' }]);
    expect(rowNotes(s, held.filter((c) => c.id !== 'drv:s'), EMPTY).get('row-0')).toEqual([]);
  });

  describe('the same bytes (part D)', () => {
    it('a held PDF with the same hash: Already in your charts, which no label change clears', () => {
      const held: TitleClashCandidate[] = [
        { id: 'drv:h2', title: 'Something Else', format: 'pdf-upload', sha256: 'a'.repeat(64) },
      ];
      let s = run(start(), read('row-0', stLouisGuess, { held, sha256: 'a'.repeat(64) }));
      expect(row(s, 'row-0').skipped).toBe(true);
      expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
      s = run(
        s,
        { type: 'EDIT', id: 'row-0', field: 'title', value: 'New Title' },
        { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Eb' },
        { type: 'INCLUDE', id: 'row-0' },
      );
      expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
      expect(reviewSummary(s, rowNotes(s, held, EMPTY))).toMatchObject({ blocked: 1, canImport: false });
    });

    it('a held score with the same hash is not the same file', () => {
      const held: TitleClashCandidate[] = [{ id: 'drv:b', title: 'Other', format: 'barstock', sha256: 'a'.repeat(64) }];
      const s = run(start(), read('row-0', stLouisGuess, { held, sha256: 'a'.repeat(64) }));
      expect(row(s, 'row-0').skipped).toBe(false);
      expect(rowNotes(s, held, EMPTY).get('row-0')).toEqual([]);
    });

    it('an earlier included row with the same hash: Same file as, which no label change clears', () => {
      const files = [pdf('Georgia Cabin.pdf'), pdf('Georgia Cabin.ArntzenLyrics.concert(1).pdf')];
      let s = run(
        initialReview(files, 'C'),
        read('row-0', fileGuess(files[0].name), { sha256: 'd'.repeat(64) }),
        read('row-1', fileGuess(files[1].name), { sha256: 'd'.repeat(64) }),
      );
      expect(row(s, 'row-1').skipped).toBe(true);
      expect(rowNotes(s, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameFile', fileName: 'Georgia Cabin.pdf' }]);
      s = run(s, { type: 'EDIT', id: 'row-1', field: 'writtenFor', value: 'Bb' }, { type: 'INCLUDE', id: 'row-1' });
      expect(rowNotes(s, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameFile', fileName: 'Georgia Cabin.pdf' }]);
      expect(reviewSummary(s, rowNotes(s, [], EMPTY))).toMatchObject({ included: 2, blocked: 1, canImport: false });
    });

    it('leaving out the first copy frees the second: no note, and it imports', () => {
      const files = [pdf('Georgia Cabin.pdf'), pdf('Georgia Cabin.ArntzenLyrics.concert(1).pdf')];
      const s = run(
        initialReview(files, 'C'),
        read('row-0', fileGuess(files[0].name), { sha256: 'd'.repeat(64) }),
        read('row-1', fileGuess(files[1].name), { sha256: 'd'.repeat(64) }),
        { type: 'SKIP', id: 'row-0' },
        { type: 'INCLUDE', id: 'row-1' },
      );
      const notes = rowNotes(s, [], EMPTY);
      expect(notes.get('row-1')).toEqual([]);
      expect(reviewSummary(s, notes)).toMatchObject({ included: 1, blocked: 0, canImport: true });
      expect(importItemsOf(s, notes).map((i) => i.rowId)).toEqual(['row-1']);
    });

    it('at READ, an earlier copy already left out does not skip the later one', () => {
      const files = [pdf('Georgia Cabin.pdf'), pdf('Georgia Cabin.ArntzenLyrics.concert(1).pdf')];
      const s = run(
        initialReview(files, 'C'),
        read('row-0', fileGuess(files[0].name), { sha256: 'd'.repeat(64) }),
        { type: 'SKIP', id: 'row-0' },
        read('row-1', fileGuess(files[1].name), { sha256: 'd'.repeat(64) }),
      );
      expect(row(s, 'row-1').skipped).toBe(false);
    });

    it('a row with a different hash and different labels is not skipped', () => {
      const files = [pdf('Wave.pdf'), pdf('Wave - Bb.pdf')];
      const s = run(
        initialReview(files, 'C'),
        read('row-0', fileGuess(files[0].name), { sha256: 'a'.repeat(64) }),
        read('row-1', fileGuess(files[1].name), { sha256: 'b'.repeat(64) }),
      );
      expect(row(s, 'row-1').skipped).toBe(false);
    });
  });
});

describe('reviewSummary', () => {
  it('a file still reading but left out does not hold up the import', () => {
    const s = run(
      initialReview([pdf('Wave.pdf'), pdf('Stuck.pdf')], 'C'),
      read('row-0', fileGuess('Wave.pdf'), { pages: 1 }),
      { type: 'SKIP', id: 'row-1' },
    );
    expect(row(s, 'row-1').read).toBe('pending');
    expect(reviewSummary(s, rowNotes(s, [], EMPTY))).toEqual({
      included: 1,
      pages: 1,
      reading: 0,
      blocked: 0,
      canImport: true,
    });
  });

  it('a file still reading and included holds up the import', () => {
    const s = run(initialReview([pdf('Wave.pdf'), pdf('Stuck.pdf')], 'C'), read('row-0', fileGuess('Wave.pdf')));
    expect(reviewSummary(s, rowNotes(s, [], EMPTY))).toMatchObject({ reading: 1, canImport: false });
  });
});

describe('isBlockingNote', () => {
  it('blocks on a clash, the same file and no title; not on the catalog or another copy', () => {
    expect(isBlockingNote({ kind: 'alreadyHeld' })).toBe(true);
    expect(isBlockingNote({ kind: 'sameAsRow', fileName: 'x' })).toBe(true);
    expect(isBlockingNote({ kind: 'sameFile', fileName: 'x' })).toBe(true);
    expect(isBlockingNote({ kind: 'noTitle' })).toBe(true);
    expect(isBlockingNote({ kind: 'alsoInCatalog' })).toBe(false);
    expect(isBlockingNote({ kind: 'otherCopyHeld' })).toBe(false);
  });
});

describe('importItemsOf', () => {
  it('gives the included rows with no blocking note, in order, with their details as saved', () => {
    const stLouisGuess = combineGuesses({ fileName: 'St Louis Blues - G.pdf', info: {}, page: PAGE_A, catalog: CATALOG });
    const s = run(
      initialReview([ST_LOUIS_FILE, AYG_FILE, TEXT_FILE], 'C'),
      read('row-0', stLouisGuess, { pages: 2 }),
      { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' },
      read('row-1', fileGuess(AYG_FILE.name), { pages: 1 }),
      { type: 'EDIT', id: 'row-1', field: 'title', value: '' },
    );
    expect(importItemsOf(s, rowNotes(s, [], EMPTY))).toEqual([
      {
        rowId: 'row-0',
        fileName: 'St Louis Blues - G.pdf',
        title: 'St. Louis Blues',
        pageKey: 'g',
        pages: 2,
        details: { composer: 'W. C. Handy', key: 'f', writtenFor: 'Bb' },
      },
    ]);
  });
});

describe('importSummaryLine', () => {
  // The first argument is the count of files included (not left out), which reviewSummary(...).included gives; it is
  // not the number of rows in the list.
  it('says "It is saved" for one included file and "They are saved" for more', () => {
    expect(importSummaryLine(1, 0)).toBe('1 file. It is saved to your Google Drive.');
    expect(importSummaryLine(1, 3)).toBe('1 file, 3 pages. It is saved to your Google Drive.');
    expect(importSummaryLine(2, 0)).toBe('2 files. They are saved to your Google Drive.');
    expect(importSummaryLine(2, 5)).toBe('2 files, 5 pages. They are saved to your Google Drive.');
  });

  it('follows the included count, not the row count', () => {
    // Two rows; the second is not a PDF, so it is left out and only one file is included.
    const state = initialReview([ST_LOUIS_FILE, TEXT_FILE], 'C');
    const { included, pages } = reviewSummary(state, rowNotes(state, [], EMPTY));
    expect(state.rows).toHaveLength(2);
    expect(included).toBe(1);
    expect(importSummaryLine(included, pages)).toMatch(/^1 file\. It is saved/);
  });
});

describe('importColumns', () => {
  it('only PDF rows (and an empty list) keep the headers as they were', () => {
    expect(importColumns([{ kind: 'pdf' }])).toEqual({ key: 'page', writtenFor: true });
    expect(importColumns([{ kind: 'pdf' }, { kind: 'pdf' }])).toEqual({ key: 'page', writtenFor: true });
    expect(importColumns([])).toEqual({ key: 'page', writtenFor: true });
  });

  it('only score rows: the key is just "Key" and nothing is written for', () => {
    expect(importColumns([{ kind: 'score' }])).toEqual({ key: 'plain', writtenFor: false });
    expect(importColumns([{ kind: 'score' }, { kind: 'score' }])).toEqual({ key: 'plain', writtenFor: false });
  });

  it('PDFs and scores together: "Key", and the written for column stays for the PDFs', () => {
    expect(importColumns([{ kind: 'pdf' }, { kind: 'score' }])).toEqual({ key: 'plain', writtenFor: true });
    expect(importColumns([{ kind: 'score' }, { kind: 'pdf' }])).toEqual({ key: 'plain', writtenFor: true });
  });
});

describe('labels', () => {
  it('counts pages and files', () => {
    expect(pagesLabel(1)).toBe('1 page');
    expect(pagesLabel(3)).toBe('3 pages');
    expect(pagesLabel(null)).toBe('');
    expect(filesLabel(1)).toBe('1 file');
    expect(filesLabel(8)).toBe('8 files');
  });

  it('gives a file size', () => {
    expect(fileSizeLabel(1000)).toBe('1 KB');
    expect(fileSizeLabel(188416)).toBe('184 KB');
    expect(fileSizeLabel(1258291)).toBe('1.2 MB');
    expect(fileSizeLabel(20971520)).toBe('20 MB');
  });

  it('names a page key as the selects do', () => {
    expect(pageKeyLabel('g')).toBe('G Major');
    expect(pageKeyLabel('efm')).toBe('E♭ Minor');
    expect(pageKeyLabel('')).toBe('');
  });

  it('says where a guess came from', () => {
    expect(importSourceLine({ source: 'pageCredit', label: 'Music by' })).toBe('Read from "Music by" on page 1');
    expect(importSourceLine({ source: 'pageCredit' })).toBe('Read from the top of page 1');
    expect(importSourceLine({ source: 'fileName' })).toBe('Read from the file name');
    expect(importSourceLine({ source: 'pageKeyLine' })).toBe('Read from "Concert Key" on page 1');
  });

  it('words a note', () => {
    expect(noteLine({ kind: 'sameAsRow', fileName: 'Wave.pdf' })).toBe('Same as Wave.pdf');
    expect(noteLine({ kind: 'sameFile', fileName: 'Georgia Cabin.pdf' })).toBe('Same file as Georgia Cabin.pdf');
    expect(noteLine({ kind: 'otherCopyHeld' })).toBe('You have another version of this song');
    expect(noteLine({ kind: 'alreadyHeld' })).toBe('Already in your charts');
  });
});
