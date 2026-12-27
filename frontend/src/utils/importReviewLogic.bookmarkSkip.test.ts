import { describe, expect, it } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import {
  catalogTitleIndex,
  combineGuesses,
  importItemsOf,
  initialReview,
  isBlockingNote,
  noteLine,
  reviewReducer,
  reviewSummary,
  rowNotes,
  type CatalogTitleIndex,
  type ReviewAction,
  type ReviewState,
} from './importReviewLogic';
import type { OutlineNode } from './pdfOutlineLogic';
import type { HeldBook } from './removeBookLogic';

const SHA = 'b'.repeat(64);
const leaf = (title: string, page: number): OutlineNode => ({ title, page, children: [] });

/** A country book: a contents bookmark, a song the catalog has, one it lacks, and a pair in two keys. */
const BOOK: OutlineNode[] = [
  leaf('Table of Contents', 1),
  leaf('Act Naturally - E Chords', 2),
  leaf('My Own Tune', 3),
  leaf('Devil in Disguise - E', 4),
  leaf('Devil in Disguise - G', 5),
];
const hosted = (...titles: string[]) =>
  catalogTitleIndex(titles.map((title) => ({ title, song_id: title, format: 'standard' }) as SongSummary));
const ACT: CatalogTitleIndex = hosted('Act Naturally');

function pdf(name: string): File {
  return new File(['%PDF'], name, { type: 'application/pdf' });
}
const start = () => initialReview([pdf('Country Book.pdf')], 'C');

function read(state: ReviewState, extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {}): ReviewState {
  return reviewReducer(state, {
    type: 'READ', id: 'row-0', pages: 6, hasText: true, guess: {}, sha256: SHA, held: [], outline: BOOK, ...extra,
  });
}
const act = (state: ReviewState, action: Record<string, unknown>) =>
  reviewReducer(state, { id: 'row-0', ...action } as ReviewAction);
const entries = (s: ReviewState) => s.rows[0].collection!.entries;
const byTitle = (s: ReviewState, title: string) => entries(s).find((e) => e.title === title)!;

describe('READ with the catalog: bookmark songs the catalog already has', () => {
  it('arrive left out and marked in the catalog, matched with the key and "Chords" dropped', () => {
    const s = read(start(), { catalog: hosted('Act Naturally', 'Devil in Disguise') });
    expect(entries(s).map((e) => [e.title, e.included, e.inCatalog ?? null])).toEqual([
      ['Act Naturally - E Chords', false, true],
      ['My Own Tune', true, null],
      ['Devil in Disguise - E', false, true],
      ['Devil in Disguise - G', false, true],
    ]);
    expect(s.rows[0].skipped).toBe(false);
  });

  it('without a catalog every song is in, as before', () => {
    expect(entries(read(start())).every((e) => e.included && e.inCatalog === undefined)).toBe(true);
    expect(entries(read(start(), { catalog: new Map() })).every((e) => e.included)).toBe(true);
  });

  it('cannot be included, edited, or carried into the import', () => {
    let s = read(start(), { catalog: ACT });
    const key = byTitle(s, 'Act Naturally - E Chords').key;
    expect(act(s, { type: 'ENTRY_INCLUDE', entryKey: key })).toBe(s);
    expect(act(s, { type: 'ENTRY_EDIT', entryKey: key, field: 'title', value: 'Mine' })).toBe(s);
    s = act(s, { type: 'MAKE_SETLIST', on: true });
    const items = importItemsOf(s, rowNotes(s, [], ACT));
    expect(items).toHaveLength(1);
    const collection = items[0].collection;
    expect(collection?.entries.map((e) => e.title)).toEqual([
      'My Own Tune', 'Devil in Disguise - E', 'Devil in Disguise - G',
    ]);
  });
});

describe('READ with the catalog: every bookmark song already in the catalog', () => {
  const all = () => read(start(), { catalog: hosted('Act Naturally', 'My Own Tune', 'Devil in Disguise') });

  it('leaves the row out, and Include does not bring it back', () => {
    const s = all();
    expect(s.rows[0].skipped).toBe(true);
    expect(s.rows[0].collection!.entries.every((e) => e.inCatalog)).toBe(true);
    expect(act(s, { type: 'INCLUDE' })).toBe(s);
  });

  it('says why in place of "Include at least one song"', () => {
    const notes = rowNotes(all(), [], ACT).get('row-0') ?? [];
    expect(notes.map(noteLine)).toEqual([
      'The catalog already has every song in this PDF, so there is nothing to add.',
    ]);
  });

  it('is in as one chart, and out again as its songs', () => {
    const one = act(all(), { type: 'AS_ONE', asOne: true });
    expect(one.rows[0].skipped).toBe(false);
    const back = act(one, { type: 'AS_ONE', asOne: false });
    expect(back.rows[0].skipped).toBe(true);
  });

  it('a row the person left out while reading stays out as one chart', () => {
    const skipped = act(start(), { type: 'SKIP' });
    const s = read(skipped, { catalog: hosted('Act Naturally', 'My Own Tune', 'Devil in Disguise') });
    expect(s.rows[0].skipped).toBe(true);
    expect(act(s, { type: 'AS_ONE', asOne: true }).rows[0].skipped).toBe(true);
  });

  it('a song the catalog lacks keeps the row in', () => {
    expect(read(start(), { catalog: hosted('Act Naturally', 'Devil in Disguise') }).rows[0].skipped).toBe(false);
  });
});

describe('Keep both on a row whose every bookmark song the catalog already has', () => {
  // "Country Book (1).pdf" is a near copy of the held Country Book. While the row is out for the catalog it carries no Keep
  // both offer (nothing to add); the reducer still refuses to let a Keep both that reaches it import an empty book.
  const OLDER: HeldBook = { id: 'old', title: 'Country Book', sha256: 'a'.repeat(64), songCount: 246, lineCount: 0 };
  const FULL = hosted('Act Naturally', 'My Own Tune', 'Devil in Disguise');
  const title = combineGuesses({ fileName: 'Country Book (1).pdf', info: {}, page: null, catalog: new Map() }).title!;
  const copy = () =>
    read(initialReview([pdf('Country Book (1).pdf')], 'C'), {
      catalog: FULL, books: [OLDER], guess: { title }, fileTitle: title,
    });

  it('is out with the calm line and does not block the rest of the import', () => {
    const s = copy();
    expect(s.rows[0]).toMatchObject({ skipped: true, outForCatalog: true });
    const notes = rowNotes(s, [], FULL, [], [OLDER]).get('row-0') ?? [];
    expect(notes.map((n) => n.kind)).toEqual(['allInCatalog']);
    expect(notes.filter(isBlockingNote)).toEqual([]);
  });

  it('is in with no songs to add, so it blocks and imports nothing', () => {
    const s = act(copy(), { type: 'KEEP_BOTH', books: [OLDER] });
    expect(s.rows[0]).toMatchObject({ skipped: false, keepBoth: true });
    const notes = rowNotes(s, [], FULL, [], [OLDER]);
    expect((notes.get('row-0') ?? []).map((n) => n.kind)).toContain('noEntries');
    expect(importItemsOf(s, notes)).toEqual([]);
    expect(reviewSummary(s, notes).canImport).toBe(false);
    expect(s.rows[0].outForCatalog).toBe(false);
  });
});

describe('A held PDF of the title, on a row whose every bookmark song the catalog already has', () => {
  // The older book is no reason to remove anything: the new file adds no song, so the row offers neither way out.
  const OLDER: HeldBook = { id: 'old', title: 'Country Book', sha256: 'a'.repeat(64), songCount: 246, lineCount: 0 };
  const FULL = hosted('Act Naturally', 'My Own Tune', 'Devil in Disguise');
  const out = () => read(start(), { catalog: FULL, books: [OLDER] });

  it('is out with only the calm line: no older-book note to remove or keep both, nothing blocking', () => {
    const s = out();
    expect(s.rows[0]).toMatchObject({ skipped: true, outForCatalog: true });
    const notes = rowNotes(s, [], FULL, [], [OLDER]);
    expect((notes.get('row-0') ?? []).map((n) => n.kind)).toEqual(['allInCatalog']);
    expect(reviewSummary(s, notes).blocked).toBe(0);
  });

  it('stays out when "Remove the older one" reaches the reducer anyway', () => {
    const s = act(out(), { type: 'BOOK_REMOVED', books: [] });
    expect(s.rows[0]).toMatchObject({ skipped: true, outForCatalog: true });
    const notes = rowNotes(s, [], FULL, [], []);
    expect((notes.get('row-0') ?? []).map((n) => n.kind)).toEqual(['allInCatalog']);
  });
});
