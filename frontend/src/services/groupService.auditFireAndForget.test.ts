import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((...args: unknown[]) => ({ __collection: args })),
  doc: vi.fn((...args: unknown[]) => ({ __doc: args })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  query: vi.fn((...args: unknown[]) => ({ __query: args })),
  where: vi.fn((...args: unknown[]) => ({ __where: args })),
  arrayUnion: vi.fn((v: unknown) => ({ __arrayUnion: v })),
  arrayRemove: vi.fn((v: unknown) => ({ __arrayRemove: v })),
}));

vi.mock('./bandApi', () => ({
  bandApi: { join: vi.fn(), lookup: vi.fn() },
  bandJsonToGroup: vi.fn((b: { id: string; name: string; code: string }) => ({
    id: b.id,
    name: b.name,
    code: b.code,
    createdAt: new Date(),
    updatedAt: new Date(),
  })),
  ALREADY_MEMBER_ERROR: 'Already a member of this band',
  BandApiError: class BandApiError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; this.name = 'BandApiError'; }
  },
}));

import { getDoc, getDocs, setDoc } from 'firebase/firestore';
import { bandApi } from './bandApi';
import {
  joinGroup,
} from './groupService';

describe('groupService server-owned join', () => {
  beforeEach(() => {
    vi.mocked(setDoc).mockReset();
    vi.mocked(getDoc).mockReset();
    vi.mocked(getDocs).mockReset();

  });

  it('joinGroup calls the backend and writes nothing to Firestore — the server owns the join (#429)', async () => {
    vi.mocked(bandApi.join).mockResolvedValue({
      id: 'group1',
      name: 'Test Band',
      code: 'bebop-monk-cool',
      ownerId: null,
      createdAt: null,
      updatedAt: null,
    });

    const group = await joinGroup('bebop-monk-cool', 'u1');

    expect(group.id).toBe('group1');
    expect(bandApi.join).toHaveBeenCalledWith('bebop-monk-cool');
    expect(setDoc).not.toHaveBeenCalled();
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

});
