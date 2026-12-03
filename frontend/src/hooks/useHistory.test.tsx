// @vitest-environment happy-dom
//
// #320 — useHistory reads/writes ONLY the signed-in user's namespaced
// localStorage key. The storage/migration decisions are pinned in
// historyStorageLogic.test.ts; this pins the hook's job: per-uid isolation,
// the signed-out no-read/no-write posture, and that the one-time migration
// actually lands in localStorage.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useHistory } from './useHistory';
import type { HistoryEntry } from '@/types/history';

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

const addable = (songTitle: string): Omit<HistoryEntry, 'timestamp' | 'id'> => ({
  songTitle,
  concertKey: 'c',
  instrumentId: 'concert',
  octaveOffset: 0,
  chartRendition: { title: songTitle, concertKey: 'c', octaveOffset: 0, options: {} },
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('useHistory per-user keying (#320)', () => {
  it('loads from the uid-namespaced key', () => {
    localStorage.setItem('musicforge_history_v2_userA', JSON.stringify([entry('a', 1)]));
    const { result } = renderHook(() => useHistory('userA'));
    expect(result.current.history.map(e => e.id)).toEqual(['a']);
  });

  it('user B does not see user A history', () => {
    localStorage.setItem('musicforge_history_v2_userA', JSON.stringify([entry('a', 1)]));
    const { result } = renderHook(() => useHistory('userB'));
    expect(result.current.history).toEqual([]);
  });

  it('addEntry writes to the uid-namespaced key only', () => {
    const { result } = renderHook(() => useHistory('userA'));
    act(() => result.current.addEntry(addable('Lush Life')));
    const stored = JSON.parse(localStorage.getItem('musicforge_history_v2_userA')!) as HistoryEntry[];
    expect(stored).toHaveLength(1);
    expect(stored[0].songTitle).toBe('Lush Life');
    expect(localStorage.getItem('musicforge_history_v2')).toBeNull();
  });

  it('switching uid swaps the visible history to the new user', () => {
    localStorage.setItem('musicforge_history_v2_userA', JSON.stringify([entry('a', 1)]));
    localStorage.setItem('musicforge_history_v2_userB', JSON.stringify([entry('b', 2)]));
    const { result, rerender } = renderHook(({ uid }: { uid: string | null }) => useHistory(uid), {
      initialProps: { uid: 'userA' as string | null },
    });
    expect(result.current.history.map(e => e.id)).toEqual(['a']);
    rerender({ uid: 'userB' });
    expect(result.current.history.map(e => e.id)).toEqual(['b']);
    // A's storage untouched by the switch.
    expect(JSON.parse(localStorage.getItem('musicforge_history_v2_userA')!)).toHaveLength(1);
  });

  it('clearHistory removes only the current user key', () => {
    localStorage.setItem('musicforge_history_v2_userA', JSON.stringify([entry('a', 1)]));
    localStorage.setItem('musicforge_history_v2_userB', JSON.stringify([entry('b', 2)]));
    const { result } = renderHook(() => useHistory('userA'));
    act(() => result.current.clearHistory());
    expect(result.current.history).toEqual([]);
    expect(localStorage.getItem('musicforge_history_v2_userA')).toBeNull();
    expect(localStorage.getItem('musicforge_history_v2_userB')).not.toBeNull();
  });
});

describe('useHistory signed-out posture (#320)', () => {
  it('signed out (uid null): shows no history even when legacy data exists', () => {
    localStorage.setItem('musicforge_history_v2', JSON.stringify([entry('legacy', 1)]));
    const { result } = renderHook(() => useHistory(null));
    expect(result.current.history).toEqual([]);
    // No migration, no clobber: the legacy key is left for the next sign-in.
    expect(localStorage.getItem('musicforge_history_v2')).not.toBeNull();
  });

  it('signed out: addEntry is a no-op that writes nothing', () => {
    const { result } = renderHook(() => useHistory(null));
    act(() => result.current.addEntry(addable('Lush Life')));
    expect(result.current.history).toEqual([]);
    expect(localStorage.length).toBe(0);
  });

  it('sign-out after sign-in blanks the visible history but keeps storage', () => {
    localStorage.setItem('musicforge_history_v2_userA', JSON.stringify([entry('a', 1)]));
    const { result, rerender } = renderHook(({ uid }: { uid: string | null }) => useHistory(uid), {
      initialProps: { uid: 'userA' as string | null },
    });
    expect(result.current.history).toHaveLength(1);
    rerender({ uid: null });
    expect(result.current.history).toEqual([]);
    expect(localStorage.getItem('musicforge_history_v2_userA')).not.toBeNull();
  });
});

describe('useHistory one-time migration (#320)', () => {
  it('assigns legacy un-namespaced entries to the signing-in user and deletes the legacy key', () => {
    localStorage.setItem('musicforge_history_v2', JSON.stringify([entry('legacy', 1)]));
    const { result } = renderHook(() => useHistory('userA'));
    expect(result.current.history.map(e => e.id)).toEqual(['legacy']);
    expect(localStorage.getItem('musicforge_history_v2')).toBeNull();
    expect(
      (JSON.parse(localStorage.getItem('musicforge_history_v2_userA')!) as HistoryEntry[]).map(e => e.id),
    ).toEqual(['legacy']);
  });

  it('merges legacy entries into an existing namespaced log, newest first, no dedupe', () => {
    localStorage.setItem(
      'musicforge_history_v2_userA',
      JSON.stringify([entry('n1', 30, 'Lush Life')]),
    );
    localStorage.setItem('musicforge_history_v2', JSON.stringify([entry('l1', 20, 'Lush Life')]));
    const { result } = renderHook(() => useHistory('userA'));
    expect(result.current.history.map(e => e.id)).toEqual(['n1', 'l1']);
    expect(localStorage.getItem('musicforge_history_v2')).toBeNull();
  });

  it('a second user signing in later does NOT inherit the (already-migrated) legacy entries', () => {
    localStorage.setItem('musicforge_history_v2', JSON.stringify([entry('legacy', 1)]));
    const first = renderHook(() => useHistory('userA'));
    expect(first.result.current.history).toHaveLength(1);
    first.unmount();
    const second = renderHook(() => useHistory('userB'));
    expect(second.result.current.history).toEqual([]);
  });

  it('wipes the pre-R-4 v1 key on load', () => {
    localStorage.setItem('musicforge_history', 'anything');
    renderHook(() => useHistory('userA'));
    expect(localStorage.getItem('musicforge_history')).toBeNull();
  });
});
