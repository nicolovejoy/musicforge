// @vitest-environment happy-dom
// Tom's T4: the lowercase-numerals switch defaults OFF. The context resolves
// an absent field to false and a stored true to true, and the setter writes
// through the service for the signed-in user.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { UserProfileProvider, useUserProfile } from './UserProfileContext';
import type { UserProfile } from '@/types/userProfile';

const profileValue = vi.hoisted(() => ({ current: null as Partial<UserProfile> | null }));
const service = vi.hoisted(() => ({ setBarstockLowercaseMinorNumerals: vi.fn(async () => {}) }));

vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/api', () => ({ setPersonalRenderParams: vi.fn() }));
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
  setBarstockLowercaseMinorNumerals: service.setBarstockLowercaseMinorNumerals,
}));

function Probe() {
  const { lowercaseMinorNumerals, setLowercaseMinorNumerals, loading } = useUserProfile();
  return (
    <div>
      <span data-testid="value">{loading ? 'loading' : String(lowercaseMinorNumerals)}</span>
      <button onClick={() => void setLowercaseMinorNumerals(true)}>on</button>
    </div>
  );
}

const base: Partial<UserProfile> = {
  instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0),
};

afterEach(() => {
  cleanup();
  service.setBarstockLowercaseMinorNumerals.mockClear();
});

describe('UserProfileContext.lowercaseMinorNumerals', () => {
  it('resolves an absent field to false (default off)', () => {
    profileValue.current = base;
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(screen.getByTestId('value').textContent).toBe('false');
  });

  it('resolves a stored true to true', () => {
    profileValue.current = { ...base, barstockLowercaseMinorNumerals: true };
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(screen.getByTestId('value').textContent).toBe('true');
  });

  it('the setter writes through the service for the signed-in user', () => {
    profileValue.current = base;
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    fireEvent.click(screen.getByText('on'));
    expect(service.setBarstockLowercaseMinorNumerals).toHaveBeenCalledWith('u1', true);
  });
});
