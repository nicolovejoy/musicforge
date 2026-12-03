// @vitest-environment happy-dom
// Device library, Phase 3: the context's write of the notice's seen stamp goes
// through the service for the signed-in account.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { UserProfileProvider, useUserProfile } from './UserProfileContext';
import type { UserProfile } from '@/types/userProfile';

const service = vi.hoisted(() => ({ setDeviceRenderNoticeSeen: vi.fn(async () => {}) }));
const profileValue = vi.hoisted(() => ({ current: null as Partial<UserProfile> | null }));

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
  setBarstockWrittenPitch: vi.fn(),
  setDeviceRenderNoticeSeen: service.setDeviceRenderNoticeSeen,
}));

function Probe() {
  const { profile, setDeviceRenderNoticeSeen } = useUserProfile();
  return (
    <div>
      <span data-testid="stamp">{profile?.deviceRenderNoticeSeenAt ?? 'none'}</span>
      <button onClick={() => void setDeviceRenderNoticeSeen()}>seen</button>
    </div>
  );
}

const base: Partial<UserProfile> = {
  instrument: 'trumpet', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0),
};

afterEach(() => {
  cleanup();
  service.setDeviceRenderNoticeSeen.mockClear();
});

describe('UserProfileContext.setDeviceRenderNoticeSeen', () => {
  it('writes through the service for the signed-in user', () => {
    profileValue.current = base;
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    fireEvent.click(screen.getByText('seen'));
    expect(service.setDeviceRenderNoticeSeen).toHaveBeenCalledTimes(1);
    expect(service.setDeviceRenderNoticeSeen).toHaveBeenCalledWith('u1');
  });

  it('hands the stored stamp to its readers', () => {
    profileValue.current = { ...base, deviceRenderNoticeSeenAt: '2026-11-21T18:00:00.000Z' };
    render(<UserProfileProvider><Probe /></UserProfileProvider>);
    expect(screen.getByTestId('stamp').textContent).toBe('2026-11-21T18:00:00.000Z');
  });
});
