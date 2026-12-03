// @vitest-environment happy-dom
// #891: the Firebase Auth name is mirrored into users/{uid}.displayName on
// sign-in when the two differ, at most once per sign-in.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { UserProfileProvider } from './UserProfileContext';

const h = vi.hoisted(() => ({
  authName: 'Nico Lovejoy' as string | null,
  emit: null as null | ((p: unknown) => void),
  updateProfile: vi.fn(async () => {}),
}));

const stable = vi.hoisted(() => ({ user: null as unknown }));

vi.mock('./AuthContext', () => ({
  useAuth: () => {
    stable.user ??= { uid: 'u1', displayName: h.authName };
    return { user: stable.user };
  },
}));
vi.mock('@/services/api', () => ({ setPersonalRenderParams: vi.fn() }));
vi.mock('@/services/perSongPrefs', () => ({}));
vi.mock('@/services/consentService', () => ({ recordConsent: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({
  subscribeToProfile: (_uid: string, onNext: (p: unknown) => void) => {
    h.emit = onNext;
    return () => {};
  },
  createProfile: vi.fn(),
  updateProfile: h.updateProfile,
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

beforeEach(() => {
  h.authName = 'Nico Lovejoy';
  stable.user = null;
  h.emit = null;
});
afterEach(() => {
  cleanup();
  h.updateProfile.mockClear();
});

describe('UserProfileContext name sync (#891)', () => {
  it('writes the Auth name once when the profile name differs', () => {
    render(<UserProfileProvider><span /></UserProfileProvider>);
    act(() => h.emit!(profile('Nicholas Lovejoy')));
    expect(h.updateProfile).toHaveBeenCalledTimes(1);
    expect(h.updateProfile).toHaveBeenCalledWith('u1', { displayName: 'Nico Lovejoy' });
  });

  it('does not write when the names already match', () => {
    render(<UserProfileProvider><span /></UserProfileProvider>);
    act(() => h.emit!(profile('Nico Lovejoy')));
    expect(h.updateProfile).not.toHaveBeenCalled();
  });

  it('does not write twice when a second snapshot still shows the stale name', () => {
    render(<UserProfileProvider><span /></UserProfileProvider>);
    act(() => h.emit!(profile('Nicholas Lovejoy')));
    act(() => h.emit!(profile('Nicholas Lovejoy', 5)));
    expect(h.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('does not write when there is no profile yet', () => {
    render(<UserProfileProvider><span /></UserProfileProvider>);
    act(() => h.emit!(null));
    expect(h.updateProfile).not.toHaveBeenCalled();
  });
});
