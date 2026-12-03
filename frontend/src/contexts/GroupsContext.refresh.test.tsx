// @vitest-environment jsdom
/**
 * #818 ruling 3: a refresh of an already-loaded list is `refreshing`, not
 * `loading`. `loading` is true only while nothing has been loaded for the
 * current user (the first load, or a switch of account), so a consumer that
 * swaps to a loading or empty state on `loading` never does so over a list
 * it already showed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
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

const api = vi.hoisted(() => ({ disband: vi.fn() }));
vi.mock('@/services/bandApi', () => ({ bandApi: api }));

import { GroupsProvider, useGroups } from './GroupsContext';

const group = (id: string) => ({ id, name: `Band ${id}`, code: `c-${id}`, ownerId: 'x' });

const wrapper = ({ children }: { children: ReactNode }) => (
  <GroupsProvider>{children}</GroupsProvider>
);

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('GroupsContext: loading versus refreshing', () => {
  beforeEach(() => {
    auth.user = { uid: 'u1' };
    service.getUserGroups.mockReset();
    api.disband.mockReset();
  });

  it('the first load is loading, not refreshing', async () => {
    const first = deferred<{ groups: unknown[]; failedIds: string[] }>();
    service.getUserGroups.mockReturnValue(first.promise);
    const { result } = renderHook(() => useGroups(), { wrapper });

    expect(result.current.loading).toBe(true);
    expect(result.current.refreshing).toBe(false);

    await act(async () => { first.resolve({ groups: [group('a')], failedIds: [] }); });
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(false);
  });

  it('a refresh keeps the list and is refreshing, never loading', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });
    const { result } = renderHook(() => useGroups(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    const second = deferred<{ groups: unknown[]; failedIds: string[] }>();
    service.getUserGroups.mockReturnValue(second.promise);
    let refreshed: Promise<void> = Promise.resolve();
    act(() => { refreshed = result.current.refreshGroups(); });

    expect(result.current.refreshing).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.loaded).toBe(true);
    expect(result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);

    await act(async () => {
      second.resolve({ groups: [group('b')], failedIds: [] });
      await refreshed;
    });
    expect(result.current.refreshing).toBe(false);
    expect(result.current.groups.map((g) => g.id)).toEqual(['b']);
  });

  it('a disband resolves when the backend returns and the refetch runs on, refreshing', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });
    const { result } = renderHook(() => useGroups(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    api.disband.mockResolvedValue({ membersRemoved: 1, setlistsDeleted: 0 });
    const second = deferred<{ groups: unknown[]; failedIds: string[] }>();
    service.getUserGroups.mockReturnValue(second.promise);
    let done: Promise<unknown> = Promise.resolve();
    await act(async () => {
      done = result.current.disbandGroup('a');
      // The dialog that awaits this closes here, before the list is refetched.
      await done;
    });

    expect(result.current.refreshing).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);

    await act(async () => { second.resolve({ groups: [group('b')], failedIds: [] }); });
    expect(result.current.refreshing).toBe(false);
    expect(result.current.groups.map((g) => g.id)).toEqual(['b']);
  });

  it('a disband refreshes without ever flipping loading', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });
    const { result } = renderHook(() => useGroups(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    api.disband.mockResolvedValue({ membersRemoved: 1, setlistsDeleted: 0 });
    const second = deferred<{ groups: unknown[]; failedIds: string[] }>();
    service.getUserGroups.mockReturnValue(second.promise);
    let done: Promise<unknown> = Promise.resolve();
    await act(async () => { done = result.current.disbandGroup('a'); });

    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(true);
    expect(result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);

    await act(async () => {
      second.resolve({ groups: [group('b')], failedIds: [] });
      await done;
    });
    expect(result.current.refreshing).toBe(false);
    expect(result.current.groups.map((g) => g.id)).toEqual(['b']);
  });

  it('a different account is loading again, not refreshing', async () => {
    service.getUserGroups.mockResolvedValue({ groups: [group('a')], failedIds: [] });
    const view = renderHook(() => useGroups(), { wrapper });
    await waitFor(() => expect(view.result.current.loading).toBe(false));

    const next = deferred<{ groups: unknown[]; failedIds: string[] }>();
    service.getUserGroups.mockReturnValue(next.promise);
    auth.user = { uid: 'u2' };
    view.rerender();
    await act(async () => {});

    expect(view.result.current.loading).toBe(true);
    expect(view.result.current.refreshing).toBe(false);
    expect(view.result.current.loaded).toBe(false);

    await act(async () => { next.resolve({ groups: [], failedIds: [] }); });
    expect(view.result.current.loading).toBe(false);
  });
});
