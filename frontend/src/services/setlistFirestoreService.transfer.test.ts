import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `transferSetlist` reads the doc, refuses a sixth share up front, then makes
 * ONE transactional update: ownerId + the complete shares array, keeping
 * the group mirror first and the previous owner readable. The authenticated
 * emulator suite additionally verifies the persisted shape under real rules.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase` (CI blanks VITE_FIREBASE_*).
 */

const h = vi.hoisted(() => ({
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>().mockResolvedValue(undefined),
  getDoc: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: vi.fn(() => ({ id: 'copy-id' })),
  getDoc: h.getDoc,
  getDocs: vi.fn(),
  setDoc: h.setDoc,
  updateDoc: h.updateDoc,
  deleteDoc: vi.fn(),
  deleteField: vi.fn(() => '__deleteField__'),
  arrayUnion: vi.fn((...args: unknown[]) => ({ __arrayUnion: args })),
  onSnapshot: vi.fn(),
  runTransaction: h.runTransaction,
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  Timestamp: { fromDate: vi.fn((d: Date) => ({ __ts: d.toISOString() })) },
}));

const { transferSetlist } = await import('./setlistFirestoreService');

const withShares = (shares: unknown[]) => ({
  id: 'sl', exists: () => true,
  data: () => ({ name: 'Set', ownerId: 'alice', items: [], shares }),
});

beforeEach(() => {
  vi.clearAllMocks();
  h.runTransaction.mockImplementation(async (_db, update) => update({ get: h.getDoc, update: h.updateDoc }));
});

describe('transferSetlist', () => {
  it('writes ownerId and the preserved shares plus the previous owner in one update', async () => {
    h.getDoc.mockResolvedValue(withShares([{ kind: 'group', id: 'g1' }]));

    await transferSetlist('sl', 'bob', 'alice');

    expect(h.updateDoc).toHaveBeenCalledTimes(1);
    const [, data] = h.updateDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(data.ownerId).toBe('bob');
    expect(data.shares).toEqual([{ kind: 'group', id: 'g1' }, { kind: 'user', id: 'alice' }]);
    expect(data).not.toHaveProperty('groupId');
  });

  it('refuses a transfer whose previous-owner share would be a sixth share, and writes nothing', async () => {
    h.getDoc.mockResolvedValue(withShares([
      { kind: 'group', id: 'g1' },
      { kind: 'user', id: 'u1' }, { kind: 'user', id: 'u2' },
      { kind: 'user', id: 'u3' }, { kind: 'user', id: 'u4' },
    ]));

    await expect(transferSetlist('sl', 'bob', 'alice')).rejects.toThrow(/at most 5 shares/);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('allows a transfer at five shares when the previous owner is already shared', async () => {
    h.getDoc.mockResolvedValue(withShares([
      { kind: 'group', id: 'g1' },
      { kind: 'user', id: 'alice' }, { kind: 'user', id: 'u2' },
      { kind: 'user', id: 'u3' }, { kind: 'user', id: 'u4' },
    ]));

    await transferSetlist('sl', 'bob', 'alice');
    expect(h.updateDoc).toHaveBeenCalledTimes(1);
    expect(h.updateDoc.mock.calls[0][1].shares).toEqual([
      { kind: 'group', id: 'g1' },
      { kind: 'user', id: 'alice' }, { kind: 'user', id: 'u2' },
      { kind: 'user', id: 'u3' }, { kind: 'user', id: 'u4' },
    ]);
  });

  it('throws when the setlist does not exist', async () => {
    h.getDoc.mockResolvedValue({ exists: () => false });
    await expect(transferSetlist('sl', 'bob', 'alice')).rejects.toThrow('Setlist not found');
    expect(h.updateDoc).not.toHaveBeenCalled();
  });
});
