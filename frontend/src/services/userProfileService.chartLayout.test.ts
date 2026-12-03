// The two chart preferences on the profile (#987): a stored layout reads back
// only when it is a known non-default level; Hide lyrics only when a boolean.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
  deleteField: vi.fn(() => 'DELETE_FIELD'),
}));

import { getDoc, updateDoc } from 'firebase/firestore';
import { getProfile, setChartLayout, setHideLyricsPreference } from './userProfileService';

const snap = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data });
const base = { instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0) };

async function profileWith(extra: Record<string, unknown>) {
  vi.mocked(getDoc).mockResolvedValueOnce(snap({ ...base, ...extra }) as never);
  return getProfile('uid1');
}

describe('chartLayout and hideLyrics on the profile', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('keeps compact and extraCompact', async () => {
    expect((await profileWith({ chartLayout: 'compact' }))?.chartLayout).toBe('compact');
    expect((await profileWith({ chartLayout: 'extraCompact' }))?.chartLayout).toBe('extraCompact');
  });

  it('drops an unknown string, a non-string, and a stored spacious', async () => {
    expect((await profileWith({ chartLayout: 'tiny' }))?.chartLayout).toBeUndefined();
    expect((await profileWith({ chartLayout: 7 }))?.chartLayout).toBeUndefined();
    expect((await profileWith({ chartLayout: 'spacious' }))?.chartLayout).toBeUndefined();
    expect((await profileWith({}))?.chartLayout).toBeUndefined();
  });

  it('keeps hideLyrics only when it is a boolean', async () => {
    expect((await profileWith({ hideLyrics: true }))?.hideLyrics).toBe(true);
    expect((await profileWith({ hideLyrics: false }))?.hideLyrics).toBe(false);
    expect((await profileWith({ hideLyrics: 'yes' }))?.hideLyrics).toBeUndefined();
  });

  it('setChartLayout writes a level, and deletes the field for spacious', async () => {
    await setChartLayout('uid1', 'compact');
    expect(vi.mocked(updateDoc).mock.calls.at(-1)?.[1]).toMatchObject({ chartLayout: 'compact' });
    await setChartLayout('uid1', 'spacious');
    expect(vi.mocked(updateDoc).mock.calls.at(-1)?.[1]).toMatchObject({ chartLayout: 'DELETE_FIELD' });
  });

  it('setHideLyricsPreference writes the boolean', async () => {
    await setHideLyricsPreference('uid1', true);
    expect(vi.mocked(updateDoc).mock.calls.at(-1)?.[1]).toMatchObject({ hideLyrics: true });
  });
});
