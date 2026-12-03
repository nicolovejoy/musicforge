// #197: `barstockWrittenPitch` is a users/{uid} field. `toUserProfile` is an
// explicit allowlist, so a field left out of it is silently dropped on read;
// this pins that a stored `false` (the only value that changes anything, the
// default being on) survives the read.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { getDoc, updateDoc } from 'firebase/firestore';
import { getProfile, setBarstockWrittenPitch } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

describe('barstockWrittenPitch profile field (#197)', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('a stored false survives the read; absent reads as undefined', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, barstockWrittenPitch: false }) as never);
    expect((await getProfile('uid1'))?.barstockWrittenPitch).toBe(false);
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, barstockWrittenPitch: true }) as never);
    expect((await getProfile('uid1'))?.barstockWrittenPitch).toBe(true);
    vi.mocked(getDoc).mockResolvedValueOnce(snap(base) as never);
    expect((await getProfile('uid1'))?.barstockWrittenPitch).toBeUndefined();
  });

  it('setBarstockWrittenPitch writes the one field and bumps updatedAt', async () => {
    await setBarstockWrittenPitch('uid1', false);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [, patch] = vi.mocked(updateDoc).mock.calls[0];
    expect(patch).toEqual({ barstockWrittenPitch: false, updatedAt: 'SERVER_TS' });
  });
});
