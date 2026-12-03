import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn((...args: unknown[]) => ({ __doc: args })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  updateDoc: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: vi.fn(),
}));

vi.mock('./bandApi', () => ({
  bandApi: { join: vi.fn(), lookup: vi.fn() },
  bandJsonToGroup: vi.fn((b: { id: string; name: string; code: string }) => ({
    id: b.id, name: b.name, code: b.code, createdAt: new Date(), updatedAt: new Date(),
  })),
  ALREADY_MEMBER_ERROR: 'Already a member of this band',
}));

import { doc, getDoc } from 'firebase/firestore';
import { bandApi } from './bandApi';
import { joinGroup } from './groupService';
import { GROUP_JOIN_CONFIRM_TIMEOUT_MS, JoinUnconfirmedError } from './groupJoinLogic';

const bandJson = { id: 'g1', name: 'Friday Band', code: 'blue-tale-voicing', ownerId: null, createdAt: null, updatedAt: null };
const timeoutError = () => Object.assign(new Error('Request timed out'), { mfTimeout: true });
const memberSnap = (exists: boolean) => ({ exists: () => exists }) as unknown as Awaited<ReturnType<typeof getDoc>>;

describe('joinGroup after a join timeout (#339)', () => {
  beforeEach(() => {
    vi.mocked(bandApi.join).mockReset();
    vi.mocked(bandApi.lookup).mockReset();
    vi.mocked(getDoc).mockReset();
    vi.mocked(doc).mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('treats an existing member doc as joined, reading the caller own doc', async () => {
    vi.mocked(bandApi.join).mockRejectedValue(timeoutError());
    vi.mocked(bandApi.lookup).mockResolvedValue(bandJson);
    vi.mocked(getDoc).mockResolvedValue(memberSnap(true));

    const group = await joinGroup('blue-tale-voicing', 'u1');

    expect(group.id).toBe('g1');
    expect(vi.mocked(doc)).toHaveBeenCalledWith({}, 'groups', 'g1', 'members', 'u1');
  });

  it('reports not-joined when the member doc is absent', async () => {
    vi.mocked(bandApi.join).mockRejectedValue(timeoutError());
    vi.mocked(bandApi.lookup).mockResolvedValue(bandJson);
    vi.mocked(getDoc).mockResolvedValue(memberSnap(false));

    await expect(joinGroup('blue-tale-voicing', 'u1')).rejects.toMatchObject({ name: 'JoinUnconfirmedError', state: 'not-joined' });
  });

  it('reports unknown, never joined, when the member read fails', async () => {
    vi.mocked(bandApi.join).mockRejectedValue(timeoutError());
    vi.mocked(bandApi.lookup).mockResolvedValue(bandJson);
    vi.mocked(getDoc).mockRejectedValue(new Error('unavailable'));

    await expect(joinGroup('blue-tale-voicing', 'u1')).rejects.toMatchObject({ state: 'unknown' });
  });

  it('reports unknown when the group id cannot be resolved', async () => {
    vi.mocked(bandApi.join).mockRejectedValue(timeoutError());
    vi.mocked(bandApi.lookup).mockRejectedValue(new Error('offline'));

    await expect(joinGroup('blue-tale-voicing', 'u1')).rejects.toBeInstanceOf(JoinUnconfirmedError);
    expect(getDoc).not.toHaveBeenCalled();
  });

  it('gives the member read its own deadline', async () => {
    vi.useFakeTimers();
    vi.mocked(bandApi.join).mockRejectedValue(timeoutError());
    vi.mocked(bandApi.lookup).mockResolvedValue(bandJson);
    vi.mocked(getDoc).mockImplementation(() => new Promise(() => {}));

    const result = joinGroup('blue-tale-voicing', 'u1').then(() => 'resolved', (e) => e);
    await vi.advanceTimersByTimeAsync(GROUP_JOIN_CONFIRM_TIMEOUT_MS);
    expect(await result).toMatchObject({ state: 'unknown' });
  });

  it('does not check membership for a non-timeout failure', async () => {
    vi.mocked(bandApi.join).mockRejectedValue(new Error('Band not found'));

    await expect(joinGroup('nope', 'u1')).rejects.toThrow('Band not found');
    expect(bandApi.lookup).not.toHaveBeenCalled();
    expect(getDoc).not.toHaveBeenCalled();
  });
});
