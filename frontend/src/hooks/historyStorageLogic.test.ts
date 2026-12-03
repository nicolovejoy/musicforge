// #320 — per-user history keying + one-time legacy migration (pure logic).
import { describe, it, expect } from 'vitest';
import type { HistoryEntry } from '@/types/history';
import {
  historyStorageKey,
  parseHistoryJson,
  loadHistoryForUser,
  LEGACY_UNSCOPED_KEY,
  LEGACY_V1_KEY,
} from './historyStorageLogic';
import { MAX_HISTORY_ITEMS } from './historyLogic';

function entry(id: string, timestamp: number, songTitle = `Song ${id}`): HistoryEntry {
  return {
    id,
    songTitle,
    concertKey: 'c',
    instrumentId: 'concert',
    octaveOffset: 0,
    timestamp,
    chartRendition: { title: songTitle, concertKey: 'c', octaveOffset: 0, options: {} },
  };
}

describe('historyStorageKey', () => {
  it('namespaces the v2 key by uid', () => {
    expect(historyStorageKey('abc123')).toBe('musicforge_history_v2_abc123');
  });

  it('derives from the legacy key so a rename cannot silently fork them', () => {
    expect(historyStorageKey('u')).toBe(`${LEGACY_UNSCOPED_KEY}_u`);
  });

  it('distinct uids get distinct keys', () => {
    expect(historyStorageKey('userA')).not.toBe(historyStorageKey('userB'));
  });
});

describe('legacy key names', () => {
  it('match the historically-shipped literals', () => {
    expect(LEGACY_UNSCOPED_KEY).toBe('musicforge_history_v2');
    expect(LEGACY_V1_KEY).toBe('musicforge_history');
  });
});

describe('parseHistoryJson', () => {
  it('parses a valid array', () => {
    const e = entry('a', 1);
    expect(parseHistoryJson(JSON.stringify([e]))).toEqual([e]);
  });

  it('returns [] for null, invalid JSON, and non-arrays', () => {
    expect(parseHistoryJson(null)).toEqual([]);
    expect(parseHistoryJson('{not json')).toEqual([]);
    expect(parseHistoryJson('{"a":1}')).toEqual([]);
  });
});

describe('loadHistoryForUser', () => {
  it('no legacy key: returns namespaced entries, no write, no legacy removal', () => {
    const stored = [entry('a', 3), entry('b', 2)];
    const result = loadHistoryForUser(JSON.stringify(stored), null);
    expect(result.entries).toEqual(stored);
    expect(result.persist).toBeNull();
    expect(result.removeLegacyUnscoped).toBe(false);
  });

  it('no legacy key: caps on load', () => {
    const stored = Array.from({ length: MAX_HISTORY_ITEMS + 20 }, (_, i) =>
      entry(`e${i}`, 10_000 - i),
    );
    const result = loadHistoryForUser(JSON.stringify(stored), null);
    expect(result.entries).toHaveLength(MAX_HISTORY_ITEMS);
    expect(result.entries[0].id).toBe('e0');
  });

  it('legacy only: adopts legacy entries for this user and deletes the legacy key', () => {
    const legacy = [entry('a', 3), entry('b', 2)];
    const result = loadHistoryForUser(null, JSON.stringify(legacy));
    expect(result.entries).toEqual(legacy);
    expect(result.persist).toBe(JSON.stringify(legacy));
    expect(result.removeLegacyUnscoped).toBe(true);
  });

  it('both keys: merges legacy in, newest first, and persists the merge', () => {
    const namespaced = [entry('n2', 40), entry('n1', 10)];
    const legacy = [entry('l2', 30), entry('l1', 20)];
    const result = loadHistoryForUser(JSON.stringify(namespaced), JSON.stringify(legacy));
    expect(result.entries.map(e => e.id)).toEqual(['n2', 'l2', 'l1', 'n1']);
    expect(result.persist).toBe(JSON.stringify(result.entries));
    expect(result.removeLegacyUnscoped).toBe(true);
  });

  it('merge does NOT dedupe — history is a sequential log', () => {
    // Same song viewed in both eras: both rows survive.
    const namespaced = [entry('n1', 30, 'Lush Life')];
    const legacy = [entry('l1', 20, 'Lush Life')];
    const result = loadHistoryForUser(JSON.stringify(namespaced), JSON.stringify(legacy));
    expect(result.entries).toHaveLength(2);
    expect(result.entries.map(e => e.songTitle)).toEqual(['Lush Life', 'Lush Life']);
  });

  it('merge caps at MAX_HISTORY_ITEMS keeping the newest', () => {
    const namespaced = Array.from({ length: 80 }, (_, i) => entry(`n${i}`, 10_000 - i));
    const legacy = Array.from({ length: 80 }, (_, i) => entry(`l${i}`, 5_000 - i));
    const result = loadHistoryForUser(JSON.stringify(namespaced), JSON.stringify(legacy));
    expect(result.entries).toHaveLength(MAX_HISTORY_ITEMS);
    // All 80 namespaced (newer) survive; only the newest 20 legacy do.
    expect(result.entries.filter(e => e.id.startsWith('n'))).toHaveLength(80);
    expect(result.entries.filter(e => e.id.startsWith('l'))).toHaveLength(20);
  });

  it('migration is at-most-once: applying the result makes the next load a plain read', () => {
    const legacy = [entry('a', 1)];
    const first = loadHistoryForUser(null, JSON.stringify(legacy));
    expect(first.removeLegacyUnscoped).toBe(true);
    // Simulate the hook applying persist + removeLegacyUnscoped, then reloading.
    const second = loadHistoryForUser(first.persist, null);
    expect(second.entries).toEqual(legacy);
    expect(second.persist).toBeNull();
    expect(second.removeLegacyUnscoped).toBe(false);
  });

  it('corrupt legacy value: still consumed and removed, namespaced entries kept', () => {
    const namespaced = [entry('a', 2), entry('b', 1)];
    const result = loadHistoryForUser(JSON.stringify(namespaced), '{corrupt');
    expect(result.entries).toEqual(namespaced);
    expect(result.removeLegacyUnscoped).toBe(true);
  });
});
