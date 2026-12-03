// @vitest-environment jsdom
/**
 * GroupsContext surfaces a PARTIAL group load instead of discarding everything
 * (B14).
 *
 * Two behaviours that pull in opposite directions and are both required:
 *
 *   1. Some groups loaded, some were denied → show the ones that loaded, say
 *      the rest are missing. Discarding the healthy ones leaves Share with no
 *      targets.
 *   2. EVERY group was denied → `groups` is `[]`, and that empty array must NOT
 *      be published as an answer. `loaded` is what the empty-band gates read to
 *      decide "does this user have bands" (#334); claiming an answer here makes
 *      a user who has bands read as band-less.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const auth = vi.hoisted(() => ({ user: { uid: 'u1' } as { uid: string } | null }));
vi.mock('./AuthContext', () => ({ useAuth: () => auth }));

const profileCtx = vi.hoisted(() => ({ profile: { groups: ['a', 'b'] } as unknown }));
vi.mock('./UserProfileContext', () => ({ useUserProfile: () => profileCtx }));

vi.mock('@/e2e/seam', () => ({ IS_E2E: false }));

const service = vi.hoisted(() => ({ getUserGroups: vi.fn() }));
vi.mock('@/services/groupService', () => ({
  getUserGroups: service.getUserGroups,
  createGroup: vi.fn(),
  joinGroup: vi.fn(),
  leaveGroup: vi.fn(),
  getGroupMembers: vi.fn(),
  setLastUsedGroup: vi.fn(),
}));

vi.mock('@/services/bandApi', () => ({ bandApi: {} }));

import { GroupsProvider, useGroups } from './GroupsContext';

const group = (id: string) => ({ id, name: `Band ${id}`, code: `c-${id}`, ownerId: 'x' });

const wrapper = ({ children }: { children: ReactNode }) => (
  <GroupsProvider>{children}</GroupsProvider>
);

async function renderGroups() {
  const view = renderHook(() => useGroups(), { wrapper });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

describe('GroupsContext partial load', () => {
  beforeEach(() => {
    auth.user = { uid: 'u1' };
    service.getUserGroups.mockReset();
  });

  it('shows the groups that loaded and names how many are missing', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a')], failedIds: ['b'] });

    const { result } = await renderGroups();

    expect(result.current.groups.map((g) => g.id)).toEqual(['a']);
    expect(result.current.error).toBe("Some bands couldn't be loaded. 1 of 2 are shown.");
  });

  it('still counts as loaded on a partial read, so the UI is usable', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a')], failedIds: ['b'] });

    const { result } = await renderGroups();

    expect(result.current.loaded).toBe(true);
  });

  it('does NOT claim an answer when every group read failed', async () => {
    // The #334 trap: `groups === []` here means "we could not read", not "this
    // user has no bands". Publishing it as loaded shows the empty-band UI to
    // someone who has bands.
    service.getUserGroups.mockResolvedValue({ groups: [], failedIds: ['a', 'b'] });

    const { result } = await renderGroups();

    expect(result.current.groups).toEqual([]);
    expect(result.current.loaded).toBe(false);
    expect(result.current.error).toBe('Failed to load bands');
  });

  it('a genuinely band-less user is loaded with no error', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [], failedIds: [] });

    const { result } = await renderGroups();

    expect(result.current.groups).toEqual([]);
    expect(result.current.loaded).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('a clean load clears a previous error', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });

    const { result } = await renderGroups();

    expect(result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);
    expect(result.current.error).toBeNull();
    expect(result.current.loaded).toBe(true);
  });

  it('a thrown profile read is still an all-or-nothing failure', async () => {
    service.getUserGroups.mockRejectedValue(new Error('permission-denied'));

    const { result } = await renderGroups();

    expect(result.current.error).toBe('Failed to load bands');
    expect(result.current.loaded).toBe(false);
  });

  it('a total load failure keeps whatever groups were already shown', async () => {
    // First load succeeds with two groups...
    service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });
    const view = await renderGroups();
    expect(view.result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);

    // ...then a refresh fails totally. The stale list must survive — clearing
    // it to [] would make a user with two live bands look band-less.
    service.getUserGroups.mockResolvedValue({ groups: [], failedIds: ['a', 'b'] });
    await view.result.current.refreshGroups();
    await waitFor(() => expect(view.result.current.error).toBe('Failed to load bands'));

    expect(view.result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);
  });

  it('signing out clears a previous load error, so it cannot survive into the next account', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [], failedIds: ['a', 'b'] });
    const view = renderHook(() => useGroups(), { wrapper });
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    expect(view.result.current.error).toBe('Failed to load bands');

    auth.user = null;
    view.rerender();
    await waitFor(() => expect(view.result.current.loading).toBe(false));

    expect(view.result.current.error).toBeNull();
  });
});
