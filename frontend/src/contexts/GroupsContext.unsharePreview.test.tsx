// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroupsProvider, useGroups } from './GroupsContext';
import { bandApi } from '@/services/bandApi';

const auth = vi.hoisted(() => ({ user: { uid: 'owner-1' } }));

vi.mock('./AuthContext', () => ({ useAuth: () => auth }));
vi.mock('./UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/e2e/seam', () => ({ IS_E2E: true }));
vi.mock('@/services/groupService', () => ({
  getUserGroups: vi.fn(async () => []),
  createGroup: vi.fn(),
  joinGroup: vi.fn(),
  leaveGroup: vi.fn(),
  getGroupMembers: vi.fn(),
  setLastUsedGroup: vi.fn(),
}));
vi.mock('@/services/bandApi', () => ({
  bandApi: {
    disband: vi.fn(),
    evict: vi.fn(),
    transfer: vi.fn(),
    unsharePreview: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('GroupsContext group deletion preview', () => {
  it('gets the authoritative unshare preview through bandApi', async () => {
    const preview = {
      count: 1,
      setlists: [{ id: 's1', title: 'Blue Bossa', ownerId: 'owner-2' }],
    };
    vi.mocked(bandApi.unsharePreview).mockResolvedValue(preview);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <GroupsProvider>{children}</GroupsProvider>
    );
    const { result } = renderHook(() => useGroups(), { wrapper });

    let received;
    await act(async () => {
      received = await result.current.getUnsharePreview('group/one');
    });
    expect(received).toEqual(preview);
  });
});
