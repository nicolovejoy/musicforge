// Device library, Phase 3: the seen stamp of the one-time notice on the
// profile. An ISO string in UTC; anything else stored there reads as absent.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  runTransaction: vi.fn(),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
  deleteField: vi.fn(() => 'DELETE_FIELD'),
}));

import { getDoc, runTransaction, updateDoc } from 'firebase/firestore';
import { createProfile, getProfile, setDeviceRenderNoticeSeen } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

async function profileWith(extra: Record<string, unknown>) {
  vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, ...extra }) as never);
  return getProfile('uid1');
}

/** True for a string `new Date().toISOString()` could have made. */
function isIsoInstant(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

describe('deviceRenderNoticeSeenAt on the profile', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('the write sends an ISO string and names no other field but updatedAt', async () => {
    await setDeviceRenderNoticeSeen('uid1');
    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [ref, patch] = vi.mocked(updateDoc).mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(ref).toEqual({ path: 'users/uid1' });
    expect(Object.keys(patch).sort()).toEqual(['deviceRenderNoticeSeenAt', 'updatedAt']);
    expect(isIsoInstant(patch.deviceRenderNoticeSeenAt)).toBe(true);
    expect(patch.updatedAt).toBe('SERVER_TS');
  });

  it('the decoder keeps a string', async () => {
    const stamp = '2026-11-21T18:00:00.000Z';
    expect((await profileWith({ deviceRenderNoticeSeenAt: stamp }))?.deviceRenderNoticeSeenAt).toBe(stamp);
  });

  it('the decoder reads a number, a Firestore timestamp, null or nothing as absent', async () => {
    expect((await profileWith({ deviceRenderNoticeSeenAt: 1763748000000 }))?.deviceRenderNoticeSeenAt).toBeUndefined();
    expect((await profileWith({ deviceRenderNoticeSeenAt: { toDate: () => new Date(0) } }))?.deviceRenderNoticeSeenAt).toBeUndefined();
    expect((await profileWith({ deviceRenderNoticeSeenAt: null }))?.deviceRenderNoticeSeenAt).toBeUndefined();
    expect((await profileWith({}))?.deviceRenderNoticeSeenAt).toBeUndefined();
  });
});

// Ruled 2026-11-21: a brand-new account never sees the notice, so a profile is
// born with the stamp. A document that already exists is owed the notice.
describe('createProfile and the seen stamp', () => {
  const tx = { get: vi.fn(), set: vi.fn(), update: vi.fn() };
  const FORM = { instrument: 'trumpet', displayName: 'Nico' };

  function stored(data: Record<string, unknown> | null) {
    tx.get.mockResolvedValue({ exists: () => data !== null, data: () => data ?? undefined });
  }

  beforeEach(() => {
    tx.get.mockReset();
    tx.set.mockReset();
    tx.update.mockReset();
    vi.mocked(runTransaction).mockReset();
    vi.mocked(runTransaction).mockImplementation(async (_db, fn) => fn(tx as never));
  });

  it('stamps a profile it creates', async () => {
    stored(null);
    await createProfile('uid1', FORM);
    expect(tx.set).toHaveBeenCalledTimes(1);
    expect(isIsoInstant(tx.set.mock.calls[0][1].deviceRenderNoticeSeenAt)).toBe(true);
  });

  it('does not stamp a document that exists with a createdAt', async () => {
    stored({ instrument: 'kazoo', displayName: 'Old name', createdAt: new Date(0) });
    await createProfile('uid1', FORM);
    expect(tx.set).not.toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls[0][1]).not.toHaveProperty('deviceRenderNoticeSeenAt');
  });

  it('does not stamp a document that exists without a createdAt', async () => {
    stored({ groups: ['g1'] });
    await createProfile('uid1', FORM);
    expect(tx.set).not.toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls[0][1]).not.toHaveProperty('deviceRenderNoticeSeenAt');
  });
});
