import { describe, it, expect } from 'vitest';
import { collapseConsecutiveHistory, collapsedCountLabel } from './historyCollapseLogic';
import type { HistoryEntry } from '@/types/history';

let seq = 0;

/** History is most-recent-first, so callers list entries newest to oldest. */
function entry(songTitle: string, timestamp: number, over: Partial<HistoryEntry> = {}): HistoryEntry {
  const concertKey = over.concertKey ?? 'c';
  const octaveOffset = over.octaveOffset ?? 0;
  return {
    id: `id-${seq++}`,
    songTitle,
    concertKey,
    instrumentId: 'concert',
    octaveOffset,
    timestamp,
    chartRendition: { title: songTitle, concertKey, octaveOffset },
    ...over,
  };
}

describe('collapseConsecutiveHistory', () => {
  it('no rows → no rows', () => {
    expect(collapseConsecutiveHistory([])).toEqual([]);
  });

  it('one row → one row with count 1', () => {
    const a = entry('All of Me', 1000);
    expect(collapseConsecutiveHistory([a])).toEqual([{ entry: a, count: 1 }]);
  });

  it('three identical consecutive rows → one row, count 3, the most recent entry and time', () => {
    const newest = entry('All of Me', 3000);
    const rows = collapseConsecutiveHistory([newest, entry('All of Me', 2000), entry('All of Me', 1000)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(rows[0].entry).toBe(newest);
    expect(rows[0].entry.timestamp).toBe(3000);
  });

  it('same song in a different key does not collapse', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { concertKey: 'f' }),
      entry('All of Me', 1000, { concertKey: 'c' }),
    ]);
    expect(rows.map((r) => r.count)).toEqual([1, 1]);
  });

  it('the same key in both spellings collapses (API `ef` next to chart `Eb`, docs/key-form-canonicalization.md)', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { concertKey: 'ef', chartRendition: { title: 'All of Me', concertKey: 'ef', octaveOffset: 0 } }),
      entry('All of Me', 1000, { concertKey: 'Eb', chartRendition: { title: 'All of Me', concertKey: 'Eb', octaveOffset: 0 } }),
    ]);
    expect(rows.map((r) => r.count)).toEqual([2]);
  });

  it('same song at a different octave does not collapse', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { octaveOffset: 1 }),
      entry('All of Me', 1000),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('same song with different rendition options does not collapse', () => {
    const base = { title: 'All of Me', concertKey: 'c', octaveOffset: 0 };
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { chartRendition: { ...base, options: { showChords: false } } }),
      entry('All of Me', 1000, { chartRendition: { ...base, options: { showChords: true } } }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('options compare by value, not key order', () => {
    const base = { title: 'All of Me', concertKey: 'c', octaveOffset: 0 };
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { chartRendition: { ...base, options: { a: true, b: 'x' } } }),
      entry('All of Me', 1000, { chartRendition: { ...base, options: { b: 'x', a: true } } }),
    ]);
    expect(rows).toEqual([expect.objectContaining({ count: 2 })]);
  });

  it('same song on a different instrument does not collapse', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { instrumentId: 'trumpet' }),
      entry('All of Me', 1000),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('A B A stays three rows', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 3000),
      entry('Every Morning', 2000),
      entry('All of Me', 1000),
    ]);
    expect(rows.map((r) => [r.entry.songTitle, r.count])).toEqual([
      ['All of Me', 1],
      ['Every Morning', 1],
      ['All of Me', 1],
    ]);
  });

  it('the brief smoke: A, B, A, A reads A, B, A ×2', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 4000),
      entry('Every Morning', 3000),
      entry('All of Me', 2000),
      entry('All of Me', 1000),
    ]);
    expect(rows.map((r) => [r.entry.songTitle, r.count, r.entry.timestamp])).toEqual([
      ['All of Me', 1, 4000],
      ['Every Morning', 1, 3000],
      ['All of Me', 2, 2000],
    ]);
  });

  it('song identity is songID first: a renamed title with the same songID collapses', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me (rev)', 2000, { songID: 'all-of-me' }),
      entry('All of Me', 1000, { songID: 'all-of-me' }),
    ]);
    expect(rows).toHaveLength(1);
  });

  it('different songIDs never collapse, even under one title', () => {
    const rows = collapseConsecutiveHistory([
      entry('Blues', 2000, { songID: 'nico/blues' }),
      entry('Blues', 1000, { songID: 'neonscribe/blues' }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('falls back to the title when either row has no songID', () => {
    expect(collapseConsecutiveHistory([
      entry('All of Me', 2000, { songID: 'all-of-me' }),
      entry('All of Me', 1000),
    ])).toHaveLength(1);
    expect(collapseConsecutiveHistory([
      entry('All of Me', 2000),
      entry('Body and Soul', 1000),
    ])).toHaveLength(2);
  });

  it('null and absent optional fields compare equal (what is stored, nothing added)', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { tempoBpm: null, timeSignature: null }),
      entry('All of Me', 1000),
    ]);
    expect(rows).toHaveLength(1);
  });

  it('a different stored tempo does not collapse', () => {
    const rows = collapseConsecutiveHistory([
      entry('All of Me', 2000, { tempoBpm: 140 }),
      entry('All of Me', 1000, { tempoBpm: 120 }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('never changes or drops the input log', () => {
    const log = [entry('All of Me', 2000), entry('All of Me', 1000)];
    const copy = [...log];
    collapseConsecutiveHistory(log);
    expect(log).toEqual(copy);
  });
});

describe('collapsedCountLabel', () => {
  it('is empty for a single row and "×N" over one', () => {
    expect(collapsedCountLabel(1)).toBeNull();
    expect(collapsedCountLabel(2)).toBe('×2');
    expect(collapsedCountLabel(3)).toBe('×3');
  });
});
