// A users/{uid} document written before the Chart Viewing Options rework still
// carries `viewerToolbar` and `clefDisplacement`. The reader ignores them.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { getDoc } from 'firebase/firestore';
import { getProfile } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

describe('retired profile fields', () => {
  it('a document that still carries viewerToolbar and clefDisplacement loads without them', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({
      ...base,
      printNoteNames: true,
      viewerToolbar: { metronome: true, print: false },
      clefDisplacement: '_8',
    }) as never);
    const profile = await getProfile('uid1');
    expect(profile?.printNoteNames).toBe(true);
    expect(profile).not.toHaveProperty('viewerToolbar');
    expect(profile).not.toHaveProperty('clefDisplacement');
  });
});
