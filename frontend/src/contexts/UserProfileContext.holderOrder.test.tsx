// @vitest-environment happy-dom
// #987: React runs a child's passive effects before its parent's in one commit.
// A setlist row's fetch effect (a descendant of this provider) that depends on
// the profile's layout must find the personal render params holder already
// updated, or it starts a fetch that is drawn with the OLD layout and caches it
// under the NEW signature. The provider therefore fills the holder before any
// passive effect runs.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { useEffect } from 'react';
import { UserProfileProvider, useUserProfile } from './UserProfileContext';
import { getPersonalRenderParams, setPersonalRenderParams } from '@/services/api';
import type { UserProfile } from '@/types/userProfile';

const emit = vi.hoisted(() => ({ next: null as null | ((p: unknown) => void) }));

vi.mock('../firebase', () => ({ auth: { currentUser: null } }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/perSongPrefs', () => ({}));
vi.mock('@/services/consentService', () => ({ recordConsent: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({
  subscribeToProfile: (_uid: string, onNext: (p: unknown) => void) => {
    emit.next = onNext;
    return () => {};
  },
  createProfile: vi.fn(),
  updateProfile: vi.fn(),
}));

const base: Partial<UserProfile> = {
  instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0),
};

/** What a descendant's passive effect sees in the holder, per run. */
const seen: Array<{ layout: string; holder: Record<string, string | boolean> }> = [];

function Row() {
  const { chartLayout, hideLyricsPreference } = useUserProfile();
  useEffect(() => {
    seen.push({ layout: `${chartLayout}/${hideLyricsPreference}`, holder: { ...getPersonalRenderParams() } });
  }, [chartLayout, hideLyricsPreference]);
  return null;
}

beforeEach(() => {
  seen.length = 0;
  setPersonalRenderParams({});
});

afterEach(() => {
  cleanup();
  setPersonalRenderParams({});
});

describe('the personal render params holder is current when a descendant effect runs (#987)', () => {
  it('a layout change is already in the holder in the child effect of the same commit', () => {
    render(<UserProfileProvider><Row /></UserProfileProvider>);
    act(() => emit.next?.({ ...base }));
    seen.length = 0;

    act(() => emit.next?.({ ...base, chartLayout: 'compact' }));

    expect(seen).toEqual([{
      layout: 'compact/false',
      holder: { noManualBreaks: true, noManualPageBreaks: true },
    }]);
  });

  it('a hide-lyrics change is already in the holder in the child effect of the same commit', () => {
    render(<UserProfileProvider><Row /></UserProfileProvider>);
    act(() => emit.next?.({ ...base }));
    seen.length = 0;

    act(() => emit.next?.({ ...base, hideLyrics: true }));

    expect(seen).toEqual([{ layout: 'spacious/true', holder: { hideLyrics: true } }]);
  });
});
