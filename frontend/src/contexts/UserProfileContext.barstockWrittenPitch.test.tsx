// @vitest-environment happy-dom
// #197: the one pref that defaults ON. The context resolves an absent field
// to true (the other booleans resolve to false), and a stored false to false.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { UserProfileProvider, useUserProfile } from './UserProfileContext';
import type { UserProfile } from '@/types/userProfile';

const profileValue = vi.hoisted(() => ({ current: null as Partial<UserProfile> | null }));
const service = vi.hoisted(() => ({ setBarstockWrittenPitch: vi.fn(async () => {}) }));
const setPersonalRenderParams = vi.hoisted(() => vi.fn());

vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/api', () => ({ setPersonalRenderParams }));
vi.mock('@/services/perSongPrefs', () => ({}));
vi.mock('@/services/consentService', () => ({ recordConsent: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({
  subscribeToProfile: (_uid: string, onNext: (p: unknown) => void) => {
    onNext(profileValue.current);
    return () => {};
  },
  createProfile: vi.fn(),
  updateProfile: vi.fn(),
  setMetronomeAutoStart: vi.fn(),
  setPrintNoteNames: vi.fn(),
  setMultiMeasureChords: vi.fn(),
  setListenService: vi.fn(),
  setMetronomePreviewItem: vi.fn(),
  setMailingListItem: vi.fn(),
  setBarstockWrittenPitch: service.setBarstockWrittenPitch,
}));

function Probe() {
  const { barstockWrittenPitch, setBarstockWrittenPitch, loading } = useUserProfile();
  return (
    <div>
      <span data-testid="value">{loading ? 'loading' : String(barstockWrittenPitch)}</span>
      <button onClick={() => void setBarstockWrittenPitch(false)}>off</button>
    </div>
  );
}

const base: Partial<UserProfile> = {
  instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0),
};

afterEach(() => {
  cleanup();
  service.setBarstockWrittenPitch.mockClear();
  setPersonalRenderParams.mockClear();
});

describe('UserProfileContext.barstockWrittenPitch (#197)', () => {
  it('resolves an absent field to true (default on)', () => {
    profileValue.current = base;
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(screen.getByTestId('value').textContent).toBe('true');
  });

  it('resolves a stored false to false', () => {
    profileValue.current = { ...base, barstockWrittenPitch: false };
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(screen.getByTestId('value').textContent).toBe('false');
  });

  it('the setter writes through the service for the signed-in user', () => {
    profileValue.current = base;
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    fireEvent.click(screen.getByText('off'));
    expect(service.setBarstockWrittenPitch).toHaveBeenCalledWith('u1', false);
  });
});

// #987: the layout and hide-lyrics profile preferences reach the personal
// render params holder as true names only.
describe('UserProfileContext personal render params (#987)', () => {
  it('a Compact layout and hidden lyrics set the three true names', () => {
    profileValue.current = { ...base, chartLayout: 'compact', hideLyrics: true };
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(setPersonalRenderParams).toHaveBeenLastCalledWith({
      noManualBreaks: true, noManualPageBreaks: true, hideLyrics: true,
    });
  });
});
