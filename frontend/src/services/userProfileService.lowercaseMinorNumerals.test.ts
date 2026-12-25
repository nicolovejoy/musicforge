// Tom's T4: `barstockLowercaseMinorNumerals` is a users/{uid} field.
// `toUserProfile` is an explicit allowlist, so a field left out of it is
// silently dropped on read; this pins that a stored true survives the read
// (absent stays undefined, which the context resolves to off) and that the
// setter writes the one field.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { getDoc, updateDoc } from 'firebase/firestore';
import { getProfile, setBarstockLowercaseMinorNumerals } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

describe('barstockLowercaseMinorNumerals profile field', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('a stored true survives the read; absent reads as undefined', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, barstockLowercaseMinorNumerals: true }) as never);
    expect((await getProfile('u1'))?.barstockLowercaseMinorNumerals).toBe(true);
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, barstockLowercaseMinorNumerals: false }) as never);
    expect((await getProfile('u1'))?.barstockLowercaseMinorNumerals).toBe(false);
    vi.mocked(getDoc).mockResolvedValueOnce(snap(base) as never);
    expect((await getProfile('u1'))?.barstockLowercaseMinorNumerals).toBeUndefined();
  });

  it('setBarstockLowercaseMinorNumerals writes the one field and bumps updatedAt', async () => {
    await setBarstockLowercaseMinorNumerals('u1', true);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [, patch] = vi.mocked(updateDoc).mock.calls[0];
    expect(patch).toEqual({ barstockLowercaseMinorNumerals: true, updatedAt: 'SERVER_TS' });
  });
});
