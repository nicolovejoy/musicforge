// Score rows in the import list (MusicXML import, Task 5): a .musicxml, .xml or .mxl file beside PDFs.
import { describe, expect, it } from 'vitest';
import type { TitleClashCandidate } from '@/storage/chartStore';
import type { ImportedScore } from '@/lib/musicXml/musicXmlToBarstock';
import type { ImportResult } from '@/lib/musicXml/musicXmlOpen';
import type { SongSummary } from '@/types/catalog';
import {
  catalogTitleIndex,
  importItemsOf,
  importListHeading,
  importSourceLine,
  initialReview,
  isBlockingNote,
  noteLine,
  reviewReducer,
  reviewSummary,
  rowNotes,
  type CatalogTitleIndex,
  type ReviewState,
} from './importReviewLogic';

const EMPTY: CatalogTitleIndex = new Map();
const xml = (name: string) => new File(['<score-partwise/>'], name);
const pdf = (name: string) => new File(['%PDF'], name, { type: 'application/pdf' });

function score(over: Partial<ImportedScore> = {}): ImportedScore {
  return {
    title: 'Blue Tune',
    composer: 'A. Writer',
    key: 'Bb',
    tempoBpm: null,
    time: '4/4',
    part: null,
    barstock: 'Title: Blue Tune\nAuthor: A. Writer\nKey: Bb\nTime: 4/4\n\n| Bb | F7 |',
    notes: [],
    ...over,
  };
}
const ok = (s: ImportedScore = score()): ImportResult => ({ ok: true, score: s });

function readScore(state: ReviewState, id: string, result: ImportResult, sha256: string | null = 'f'.repeat(64), heldSources: { sha256: string }[] = []) {
  return reviewReducer(state, { type: 'READ_SCORE', id, result, sha256, heldSources });
}
const row = (state: ReviewState, id: string) => state.rows.find((r) => r.id === id)!;
const notesOf = (state: ReviewState, id: string, held: TitleClashCandidate[] = [], catalog = EMPTY, sources: { sha256: string }[] = []) =>
  rowNotes(state, held, catalog, sources).get(id) ?? [];

describe('importListHeading', () => {
  it('counts files when a score is in the list, one file in the singular', () => {
    expect(importListHeading(1, true)).toBe('Import 1 file');
    expect(importListHeading(3, true)).toBe('Import 3 files');
  });

  it('counts PDFs when the list is PDFs only, one PDF in the singular', () => {
    expect(importListHeading(1, false)).toBe('Import 1 PDF');
    expect(importListHeading(2, false)).toBe('Import 2 PDFs');
    expect(importListHeading(3, false)).toBe('Import 3 PDFs');
  });
});

describe('initialReview with MusicXML files', () => {
  it('makes a score row for each MusicXML file, titled from its file name, waiting to be read, in concert', () => {
    const state = initialReview([pdf('One.pdf'), xml('Blue Tune.musicxml'), xml('b.MXL')], 'Bb');
    expect(row(state, 'row-0').kind).toBe('pdf');
    expect(row(state, 'row-1')).toMatchObject({
      kind: 'score', read: 'pending', invalid: null, skipped: false, score: null,
      draft: { title: 'Blue Tune', composer: '', writtenFor: 'C', pageKey: '' },
    });
    expect(row(state, 'row-1').marks.title).toEqual({ source: 'fileName' });
    expect(row(state, 'row-2')).toMatchObject({ kind: 'score', draft: { title: 'b' } });
  });

  it('a MusicXML file over 20 MB is left out with its reason', () => {
    const big = xml('big.musicxml');
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    expect(row(initialReview([big], 'C'), 'row-0')).toMatchObject({ kind: 'score', invalid: 'tooBig', skipped: true, read: 'done' });
  });
});

describe('READ_SCORE', () => {
  it('fills title, composer and key from the file, marked as read from it', () => {
    const state = readScore(initialReview([xml('x.musicxml')], 'C'), 'row-0', ok());
    const r = row(state, 'row-0');
    expect(r).toMatchObject({ read: 'done', sha256: 'f'.repeat(64), draft: { title: 'Blue Tune', composer: 'A. Writer', pageKey: 'bf', writtenFor: 'C' } });
    expect(r.score?.barstock).toContain('| Bb | F7 |');
    expect(r.marks).toEqual({ title: { source: 'scoreFile' }, composer: { source: 'scoreFile' }, pageKey: { source: 'scoreFile' } });
    expect(importSourceLine({ source: 'scoreFile' })).toBe('Read from the MusicXML file');
  });

  it('keeps the file name title when the file has none, and never writes over an edited field', () => {
    let state = initialReview([xml('Named.musicxml')], 'C');
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'composer', value: 'Typed' });
    state = readScore(state, 'row-0', ok(score({ title: null })));
    expect(row(state, 'row-0').draft).toMatchObject({ title: 'Named', composer: 'Typed', pageKey: 'bf' });
    expect(row(state, 'row-0').marks.title).toEqual({ source: 'fileName' });
  });

  it.each([
    ['notMusicXml', 'This file could not be read as MusicXML'],
    ['noChords', 'No chord symbols in this file'],
    ['timewise', 'This kind of MusicXML is not read yet'],
  ] as const)('a file that is not imported (%s) is left out with its reason alone, and cannot be included', (reason, line) => {
    let state = readScore(initialReview([xml('x.musicxml')], 'C'), 'row-0', { ok: false, reason });
    expect(row(state, 'row-0')).toMatchObject({ invalid: reason, skipped: true, read: 'done', score: null });
    state = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(row(state, 'row-0').skipped).toBe(true);
    const notes = notesOf(state, 'row-0');
    expect(notes).toEqual([{ kind: reason }]);
    expect(isBlockingNote(notes[0])).toBe(true);
    expect(noteLine(notes[0])).toBe(line);
  });

  it('a source already held is left out: You imported this file already', () => {
    const sources = [{ sha256: 'f'.repeat(64) }];
    const state = readScore(initialReview([xml('x.musicxml')], 'C'), 'row-0', ok(), 'f'.repeat(64), sources);
    expect(row(state, 'row-0').skipped).toBe(true);
    const notes = notesOf(state, 'row-0', [], EMPTY, sources);
    expect(notes).toEqual([{ kind: 'sourceHeld' }]);
    expect(isBlockingNote(notes[0])).toBe(true);
    expect(noteLine(notes[0])).toBe('You imported this file already');
  });

  it('the same source twice in a batch: the second is left out and names the first; leaving out the first frees it', () => {
    let state = initialReview([xml('a.musicxml'), xml('b.mxl')], 'C');
    state = readScore(state, 'row-0', ok());
    state = readScore(state, 'row-1', ok());
    expect(row(state, 'row-1').skipped).toBe(true);
    expect(notesOf(state, 'row-1')).toEqual([{ kind: 'sourceHeld', fileName: 'a.musicxml' }]);
    expect(noteLine({ kind: 'sourceHeld', fileName: 'a.musicxml' })).toBe('Same file as a.musicxml');
    state = reviewReducer(state, { type: 'SKIP', id: 'row-0' });
    state = reviewReducer(state, { type: 'INCLUDE', id: 'row-1' });
    expect(notesOf(state, 'row-1').some(isBlockingNote)).toBe(false);
  });
});

describe('score row notes', () => {
  const read = (files: File[], ...results: ImportResult[]) => {
    let state = initialReview(files, 'C');
    results.forEach((r, i) => { state = readScore(state, `row-${i}`, r, String(i).repeat(64)); });
    return state;
  };

  it('a title held as a score blocks the row until renamed; the rule is the save’s (case and spaces ignored)', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:1', title: ' blue tune ', format: 'barstock' }];
    let state = read([xml('x.musicxml')], ok());
    expect(notesOf(state, 'row-0', held)).toEqual([{ kind: 'scoreTitleHeld' }]);
    expect(isBlockingNote({ kind: 'scoreTitleHeld' })).toBe(true);
    expect(noteLine({ kind: 'scoreTitleHeld' })).toBe('You already have a chart with this title. Change it or leave this file out.');
    expect(row(state, 'row-0').skipped).toBe(false);
    expect(reviewSummary(state, rowNotes(state, held, EMPTY, [])).canImport).toBe(false);
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: 'Blue Tune 2' });
    expect(notesOf(state, 'row-0', held)).toEqual([]);
  });

  it('a title held only as a PDF is allowed: another version of the song', () => {
    const held: TitleClashCandidate[] = [{ id: 'drv:1', title: 'Blue Tune', format: 'pdf-upload' }];
    const state = read([xml('x.musicxml')], ok());
    expect(notesOf(state, 'row-0', held)).toEqual([{ kind: 'otherCopyHeld' }]);
  });

  it('a title in the catalog is allowed and noted', () => {
    const catalog = catalogTitleIndex([{ title: 'Blue Tune', composer: null, song_id: 's-1', default_key: 'c' } as SongSummary]);
    const state = read([xml('x.musicxml')], ok());
    expect(notesOf(state, 'row-0', [], catalog)).toEqual([{ kind: 'alsoInCatalog' }]);
  });

  it('two score rows with one title: the second is blocked, naming the first', () => {
    const state = read([xml('a.musicxml'), xml('b.musicxml')], ok(), ok());
    expect(notesOf(state, 'row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'a.musicxml' }]);
  });

  it('a PDF and a score with one title in one batch do not block each other', () => {
    let state = initialReview([pdf('Blue Tune.pdf'), xml('Blue Tune.musicxml')], 'C');
    state = readScore(state, 'row-1', ok());
    expect(notesOf(state, 'row-0').some(isBlockingNote)).toBe(false);
    expect(notesOf(state, 'row-1').some(isBlockingNote)).toBe(false);
  });

  it('an emptied title blocks', () => {
    let state = read([xml('x.musicxml')], ok());
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: ' ' });
    expect(notesOf(state, 'row-0')).toEqual([{ kind: 'noTitle' }]);
  });

  it('a score row takes no written for and no empty key', () => {
    let state = read([xml('x.musicxml')], ok());
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'writtenFor', value: 'Bb' });
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'pageKey', value: '' });
    expect(row(state, 'row-0').draft).toMatchObject({ writtenFor: 'C', pageKey: 'bf' });
  });

  it('a score row still reading holds up the import', () => {
    const state = initialReview([xml('x.musicxml')], 'C');
    expect(reviewSummary(state, rowNotes(state, [], EMPTY, [])).reading).toBe(1);
  });
});

describe('importItemsOf with scores', () => {
  it('a score item carries its BarStock text with the row’s edits in the header; a PDF item none', () => {
    let state = initialReview([pdf('One.pdf'), xml('x.musicxml')], 'C');
    state = readScore(state, 'row-1', ok());
    state = reviewReducer(state, { type: 'EDIT', id: 'row-1', field: 'title', value: 'Renamed' });
    state = reviewReducer(state, { type: 'EDIT', id: 'row-1', field: 'pageKey', value: 'g' });
    const items = importItemsOf(state, rowNotes(state, [], EMPTY, []));
    expect(items[0].score).toBeUndefined();
    expect(items[1]).toMatchObject({
      rowId: 'row-1', fileName: 'x.musicxml', title: 'Renamed', pageKey: 'g', pages: null,
      details: { composer: 'A. Writer', key: 'g', writtenFor: 'C' },
      score: { barstock: 'Title: Renamed\nAuthor: A. Writer\nKey: G\nTime: 4/4\n\n| Bb | F7 |' },
    });
  });
});
