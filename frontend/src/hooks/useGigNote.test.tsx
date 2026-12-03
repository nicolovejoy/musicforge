// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';

const state = vi.hoisted(() => ({
  setlist: null as Setlist | null,
  loading: false,
  uid: null as string | null,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: state.setlist, loading: state.loading }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: state.uid ? { uid: state.uid } : null }),
}));

import { useGigNote } from './useGigNote';

const ownedSetlist: Setlist = {
  id: 'sl-1',
  name: 'Friday',
  ownerId: 'owner-1',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [{ id: 'item-1', songTitle: 'Autumn Leaves', position: 0, notes: 'Start softly' }],
};

afterEach(() => {
  cleanup();
  state.setlist = null;
  state.loading = false;
  state.uid = null;
});

describe('useGigNote ownership', () => {
  it.each([
    { name: 'loading before ownership is known', setlist: null, loading: true, uid: 'owner-1', canEdit: false },
    { name: 'signed-in owner', setlist: ownedSetlist, loading: false, uid: 'owner-1', canEdit: true },
    { name: 'signed-in reader', setlist: ownedSetlist, loading: false, uid: 'reader-1', canEdit: false },
    { name: 'unknown viewer', setlist: ownedSetlist, loading: false, uid: null, canEdit: false },
  ])('$name: canEdit=$canEdit', ({ setlist, loading, uid, canEdit }) => {
    state.setlist = setlist;
    state.loading = loading;
    state.uid = uid;

    const { result } = renderHook(() => useGigNote('sl-1', 'item-1'));

    expect(result.current.canEdit).toBe(canEdit);
  });

  it.each(['reader-1', 'owner-1'])('waits for the requested setlist before resolving %s ownership or content', (ownerId) => {
    state.setlist = ownedSetlist;
    state.uid = 'owner-1';
    const { result, rerender } = renderHook(({ id }) => useGigNote(id, 'item-1'), {
      initialProps: { id: 'sl-1' },
    });
    expect(result.current.canEdit).toBe(true);
    expect(result.current.note).toBe('Start softly');

    // useSetlist retains the old document and loading=false on the first render.
    rerender({ id: 'sl-2' });
    expect(result.current).toEqual({
      target: { setlistId: 'sl-2', itemId: 'item-1' },
      note: '', hasNote: false, canEdit: false, loading: true,
    });
    state.loading = true;
    rerender({ id: 'sl-2' });
    expect(result.current.note).toBe('');
    expect(result.current.canEdit).toBe(false);

    state.setlist = {
      ...ownedSetlist, id: 'sl-2', ownerId,
      items: [{ ...ownedSetlist.items[0], notes: 'Second setlist note' }],
    };
    state.loading = false;
    rerender({ id: 'sl-2' });
    expect(result.current).toEqual({
      target: { setlistId: 'sl-2', itemId: 'item-1' },
      note: 'Second setlist note', hasNote: true, canEdit: ownerId === 'owner-1', loading: false,
    });
  });

});
