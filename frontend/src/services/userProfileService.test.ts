// Render on device, Task 3.2: `lastImportedRelease` is a users/{uid} field.
// `toUserProfile` is an explicit allowlist, so a field left out of it is
// silently dropped on read; this pins the read (absent, well formed, malformed)
// and the one write.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { getDoc, updateDoc } from 'firebase/firestore';
import { getProfile, setLastImportedRelease } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };
const RELEASE = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-05T18:00:00.000Z' };

describe('lastImportedRelease profile field (render on device, Task 3.2)', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('profile reader loads a doc without lastImportedRelease', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap(base) as never);
    const profile = await getProfile('uid1');
    expect(profile?.instrument).toBe('trumpet');
    expect(profile?.lastImportedRelease).toBeUndefined();
  });

  it('a stored release survives the read', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, lastImportedRelease: RELEASE }) as never);
    expect((await getProfile('uid1'))?.lastImportedRelease).toEqual(RELEASE);
  });

  it('a malformed release reads as absent', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, lastImportedRelease: { ordinal: '12', tag: 'bundle-12' } }) as never);
    expect((await getProfile('uid1'))?.lastImportedRelease).toBeUndefined();
  });

  it('setLastImportedRelease writes the one field and bumps updatedAt', async () => {
    await setLastImportedRelease('uid1', RELEASE);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [, patch] = vi.mocked(updateDoc).mock.calls[0];
    expect(patch).toEqual({ lastImportedRelease: RELEASE, updatedAt: 'SERVER_TS' });
  });
});

describe('preferredVersions profile field (chart import Phase 3)', () => {
  it('decodes entry by entry: a non-string entry is skipped, the map survives', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, preferredVersions: { 'autumn leaves': 'drv:a', bad: 7 } }) as never);
    expect((await getProfile('uid1'))?.preferredVersions).toEqual({ 'autumn leaves': 'drv:a' });
  });

  it('is absent when the document has none', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(snap(base) as never);
    expect((await getProfile('uid1'))?.preferredVersions).toBeUndefined();
  });
});
