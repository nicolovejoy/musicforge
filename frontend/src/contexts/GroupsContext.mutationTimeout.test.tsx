// @vitest-environment jsdom
/**
 * #822: a band mutation that times out may well have finished on the
 * backend, so the context refetches the list (a band that is gone drops out,
 * one that is not stays) and still rejects, so the dialog can say so. Any
 * other rejection is a plain failure: nothing changed, no refetch.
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

const api = vi.hoisted(() => ({ disband: vi.fn(), evict: vi.fn(), transfer: vi.fn() }));
vi.mock('@/services/bandApi', () => ({ bandApi: api }));

import { GroupsProvider, useGroups } from './GroupsContext';

const group = (id: string) => ({ id, name: `Band ${id}`, code: `c-${id}`, ownerId: 'u1' });
const wrapper = ({ children }: { children: ReactNode }) => <GroupsProvider>{children}</GroupsProvider>;
// The shape fetchWithTimeout rejects with on a deadline.
const timeoutError = () => Object.assign(new Error('Request timed out'), { mfTimeout: true });

type Ctx = ReturnType<typeof useGroups>;
const mutations: Array<[string, keyof typeof api, (c: Ctx) => Promise<unknown>]> = [
  ['disbandGroup', 'disband', (c) => c.disbandGroup('a')],
  ['evictMember', 'evict', (c) => c.evictMember('a', 'u2')],
  ['transferOwnership', 'transfer', (c) => c.transferOwnership('a', 'u2')],
];

async function mountLoaded() {
  service.getUserGroups.mockResolvedValue({ groups: [group('a'), group('b')], failedIds: [] });
  const view = renderHook(() => useGroups(), { wrapper });
  await waitFor(() => expect(view.result.current.loaded).toBe(true));
  return view;
}

describe('GroupsContext: a band mutation that times out', () => {
  beforeEach(() => {
    auth.user = { uid: 'u1' };
    service.getUserGroups.mockReset();
    api.disband.mockReset();
    api.evict.mockReset();
    api.transfer.mockReset();
  });

  it.each(mutations)('%s re-throws the timeout and refetches the list once', async (_name, call, run) => {
    const { result } = await mountLoaded();
    const loadsBefore = service.getUserGroups.mock.calls.length;
    const err = timeoutError();
    api[call].mockRejectedValue(err);
    // The band was in fact deleted on the backend: the refetch drops it.
    service.getUserGroups.mockResolvedValue({ groups: [group('b')], failedIds: [] });

    let caught: unknown;
    await act(async () => { await run(result.current).catch((e) => { caught = e; }); });

    expect(caught).toBe(err);
    await waitFor(() => expect(result.current.groups.map((g) => g.id)).toEqual(['b']));
    expect(service.getUserGroups.mock.calls.length - loadsBefore).toBe(1);
  });

  it.each(mutations)('%s on any other rejection re-throws and does not refetch', async (_name, call, run) => {
    const { result } = await mountLoaded();
    const loadsBefore = service.getUserGroups.mock.calls.length;
    const err = new Error("Only the band's owner can do that");
    api[call].mockRejectedValue(err);

    let caught: unknown;
    await act(async () => { await run(result.current).catch((e) => { caught = e; }); });

    expect(caught).toBe(err);
    expect(service.getUserGroups.mock.calls.length - loadsBefore).toBe(0);
    expect(result.current.groups.map((g) => g.id)).toEqual(['a', 'b']);
  });
});
