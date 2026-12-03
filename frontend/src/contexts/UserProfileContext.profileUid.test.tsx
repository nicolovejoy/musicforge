// @vitest-environment happy-dom
// #580: the provider knows whose profile it holds. When the Auth uid changes
// straight from account A to account B (no null user between, e.g. sign-out and
// sign-in done in another tab), consumers must never see A's profile paired
// with user B: the consent gate's latch would mark B as having agreed.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { UserProfileProvider, useUserProfile } from './UserProfileContext';

const h = vi.hoisted(() => ({
  user: null as null | { uid: string; displayName: string | null },
  emit: null as null | ((p: unknown) => void),
  subscribedUid: null as string | null,
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock('@/services/api', () => ({ setPersonalRenderParams: vi.fn() }));
vi.mock('@/services/perSongPrefs', () => ({}));
vi.mock('@/services/consentService', () => ({ recordConsent: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({
  subscribeToProfile: (uid: string, onNext: (p: unknown) => void) => {
    h.subscribedUid = uid;
    h.emit = onNext;
    return () => {};
  },
  createProfile: vi.fn(),
  updateProfile: vi.fn(async () => {}),
  setMetronomeAutoStart: vi.fn(),
  setPrintNoteNames: vi.fn(),
  setMultiMeasureChords: vi.fn(),
  setBarstockWrittenPitch: vi.fn(),
  setListenService: vi.fn(),
  setMetronomePreviewItem: vi.fn(),
  setMailingListItem: vi.fn(),
}));

const profile = (displayName: string, updatedAt = 0) => ({
  instrument: 'trumpet', displayName, createdAt: new Date(0), updatedAt: new Date(updatedAt),
});

// Every render's (uid, profile, loading) triple, so a torn pair in ANY render is caught.
type Seen = { uid: string | null; name: string | null; loading: boolean };
let seen: Seen[] = [];

function Probe() {
  const { profile: p, loading } = useUserProfile();
  seen.push({ uid: h.user?.uid ?? null, name: p ? p.displayName : null, loading });
  return null;
}

const tree = () => (
  <UserProfileProvider>
    <Probe />
  </UserProfileProvider>
);

const last = () => seen[seen.length - 1];

beforeEach(() => {
  h.user = { uid: 'A', displayName: 'Alice' };
  h.emit = null;
  h.subscribedUid = null;
  seen = [];
});
afterEach(() => cleanup());

describe('UserProfileContext knows whose profile it holds (#580)', () => {
  it('a straight change from A to B never shows A\'s profile with B', () => {
    const { rerender } = render(tree());
    act(() => h.emit!(profile('Alice')));
    expect(last()).toEqual({ uid: 'A', name: 'Alice', loading: false });

    seen = [];
    h.user = { uid: 'B', displayName: 'Bob' };
    rerender(tree());

    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.uid).toBe('B');
      expect(s.name).toBeNull();
      expect(s.loading).toBe(true);
    }
  });

  it('B\'s snapshot with a profile: the profile is B\'s and loading is false', () => {
    const { rerender } = render(tree());
    act(() => h.emit!(profile('Alice')));
    h.user = { uid: 'B', displayName: 'Bob' };
    rerender(tree());
    expect(h.subscribedUid).toBe('B');
    act(() => h.emit!(profile('Bob')));
    expect(last()).toEqual({ uid: 'B', name: 'Bob', loading: false });
  });

  it('B\'s snapshot with no doc: profile null and loading false (onboarding)', () => {
    const { rerender } = render(tree());
    act(() => h.emit!(profile('Alice')));
    h.user = { uid: 'B', displayName: 'Bob' };
    rerender(tree());
    act(() => h.emit!(null));
    expect(last()).toEqual({ uid: 'B', name: null, loading: false });
  });

  it('a later snapshot for the same user does not flicker loading', () => {
    render(tree());
    act(() => h.emit!(profile('Alice')));
    seen = [];
    act(() => h.emit!(profile('Alice Renamed', 5)));
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s.loading).toBe(false);
    expect(last().name).toBe('Alice Renamed');
  });

  it('a new user object for the same uid keeps the held profile without loading', () => {
    const { rerender } = render(tree());
    act(() => h.emit!(profile('Alice')));
    seen = [];
    h.user = { uid: 'A', displayName: 'Alice' };
    rerender(tree());
    for (const s of seen) expect(s).toEqual({ uid: 'A', name: 'Alice', loading: false });
  });

  it('sign-out clears the profile and is not loading', () => {
    const { rerender } = render(tree());
    act(() => h.emit!(profile('Alice')));
    h.user = null;
    rerender(tree());
    expect(last()).toEqual({ uid: null, name: null, loading: false });
  });
});
