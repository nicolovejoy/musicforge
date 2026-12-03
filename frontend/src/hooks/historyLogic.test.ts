import { describe, it, expect } from 'vitest';
import { addHistoryEntry, MAX_HISTORY_ITEMS, visibleHistory } from './historyLogic';
import type { HistoryEntry } from '@/types/history';
import type { SongSummary } from '@/types/catalog';

function entry(songTitle: string, timestamp = 1000): HistoryEntry {
  return {
    id: `id-${songTitle}-${timestamp}`,
    songTitle,
    concertKey: 'c',
    instrumentId: 'concert',
    octaveOffset: 0,
    timestamp,
    chartRendition: { title: songTitle, concertKey: 'c', octaveOffset: 0 },
  };
}

// ============================================================================
// addHistoryEntry
// ============================================================================

function newEntry(songTitle: string, concertKey = 'c', octaveOffset = 0): Omit<HistoryEntry, 'timestamp' | 'id'> {
  return {
    songTitle,
    concertKey,
    instrumentId: 'concert',
    octaveOffset,
    chartRendition: { title: songTitle, concertKey, octaveOffset },
  };
}

describe('addHistoryEntry', () => {
  it('adds entry to empty history', () => {
    const result = addHistoryEntry([], newEntry('A'), 5000);
    expect(result).toHaveLength(1);
    expect(result[0].songTitle).toBe('A');
    expect(result[0].timestamp).toBe(5000);
  });

  it('prepends new entry (most recent first)', () => {
    const history = [entry('Old', 1000)];
    const result = addHistoryEntry(history, newEntry('New', 'g'), 2000);
    expect(result[0].songTitle).toBe('New');
    expect(result[1].songTitle).toBe('Old');
  });

  it('keeps every same-title entry as its own row (sequential log, no dedupe)', () => {
    // Each view is its own row — opening A, bumping octave, toggling lyrics
    // each produce a distinct entry. See docs/data-model.md.
    const history = [entry('B', 2000), entry('A', 1000)];
    const result = addHistoryEntry(history, newEntry('A', 'g'), 3000);
    expect(result).toHaveLength(3);
    expect(result.map(e => e.songTitle)).toEqual(['A', 'B', 'A']);
    expect(result[0].timestamp).toBe(3000);
    expect(result[0].concertKey).toBe('g');
    expect(result[2].concertKey).toBe('c');
  });

  it('caps at MAX_HISTORY_ITEMS', () => {
    const history: HistoryEntry[] = [];
    for (let i = 0; i < MAX_HISTORY_ITEMS; i++) {
      history.push(entry(`Song ${i}`, i));
    }
    const result = addHistoryEntry(history, newEntry('Overflow'), 99999);
    expect(result).toHaveLength(MAX_HISTORY_ITEMS);
    expect(result[0].songTitle).toBe('Overflow');
    // Song 99 (last in original array) got pushed out
    expect(result[result.length - 1].songTitle).toBe('Song 98');
  });

  it('preserves order when prepending', () => {
    const history = [entry('C', 3000), entry('B', 2000), entry('A', 1000)];
    const result = addHistoryEntry(history, newEntry('D'), 4000);
    expect(result.map(e => e.songTitle)).toEqual(['D', 'C', 'B', 'A']);
  });

  it('uses Date.now() as default timestamp', () => {
    const before = Date.now();
    const result = addHistoryEntry([], newEntry('A'));
    const after = Date.now();
    expect(result[0].timestamp).toBeGreaterThanOrEqual(before);
    expect(result[0].timestamp).toBeLessThanOrEqual(after);
  });

  it('mints a unique id for each new entry, even within the same millisecond', () => {
    // Same timestamp simulates the "two views in the same ms" case that was
    // tripping React's duplicate-key warning (Lush Life-1778336694031).
    let h: HistoryEntry[] = [];
    h = addHistoryEntry(h, newEntry('Lush Life', 'd'), 1778336694031);
    h = addHistoryEntry(h, newEntry('Lush Life', 'd', 1), 1778336694031);
    expect(h).toHaveLength(2);
    expect(h[0].id).not.toBe(h[1].id);
    expect(typeof h[0].id).toBe('string');
    expect(h[0].id.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// visibleHistory (renderable filter)
// ============================================================================

describe('visibleHistory', () => {
  function e(title: string, songID?: string): HistoryEntry {
    return {
      id: `id-${title}`,
      songTitle: title,
      songID,
      concertKey: 'c',
      instrumentId: 'concert',
      octaveOffset: 0,
      timestamp: 1000,
      chartRendition: { title, concertKey: 'c', octaveOffset: 0 },
    };
  }

  // Minimal catalog stubs — only title + song_id matter for resolution.
  function cat(specs: Array<[string, string?]>): SongSummary[] {
    return specs.map(([title, song_id]) => ({ title, song_id } as SongSummary));
  }

  it('returns full list when catalog is undefined', () => {
    const history = [e('A'), e('B'), e('C')];
    expect(visibleHistory(history, undefined)).toBe(history);
  });

  it('filters out entries whose title is not in the catalog', () => {
    const history = [e('A'), e('B'), e('C')];
    const result = visibleHistory(history, cat([['A'], ['C']]));
    expect(result.map(x => x.songTitle)).toEqual(['A', 'C']);
  });

  it('returns empty array when nothing matches', () => {
    const history = [e('A'), e('B')];
    expect(visibleHistory(history, cat([]))).toEqual([]);
  });

  it('preserves order of surviving entries', () => {
    const history = [e('Z'), e('A'), e('M'), e('B')];
    const result = visibleHistory(history, cat([['A'], ['B'], ['Z']]));
    expect(result.map(x => x.songTitle)).toEqual(['Z', 'A', 'B']);
  });

  it('keeps a renamed entry visible via its songID (#88)', () => {
    // Entry stored the old title; catalog has renamed it but kept the songID.
    const history = [e('Old Title', 'id-1')];
    const result = visibleHistory(history, cat([['New Title', 'id-1']]));
    expect(result).toHaveLength(1);
  });
});
