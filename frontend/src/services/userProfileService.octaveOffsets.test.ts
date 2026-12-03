import { describe, it, expect, vi } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { getDoc } from 'firebase/firestore';
import { getProfile } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

describe('getProfile decodes preferredOctaveOffsets (#462)', () => {
  it('decodes numeric entries, drops a corrupt one, undefined when absent', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, preferredOctaveOffsets: { sng_stella: 1, corrupt: 'nope' } }) as never);
    expect((await getProfile('uid1'))?.preferredOctaveOffsets).toEqual({ sng_stella: 1 });
    vi.mocked(getDoc).mockResolvedValueOnce(snap(base) as never);
    expect((await getProfile('uid1'))?.preferredOctaveOffsets).toBeUndefined();
  });
});
