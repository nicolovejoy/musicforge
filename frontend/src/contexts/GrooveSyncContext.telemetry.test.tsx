// @vitest-environment happy-dom
// Task 3 (2026-08-29 groove-sync-telemetry plan): pins the two beacon call
// sites in GrooveSyncContext. `groove_lead` must fire only when a NEW
// session starts — not on a song change within a live session (the
// leadingGroupId === groupId early-return branch in shareSong), and not when
// the leader's writer recreates a lost doc (#1073), which never goes through
// shareSong's new-session path.
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('@/services/usageBeacon', () => ({
  sendTelemetry: vi.fn(),
  getAnonId: vi.fn(() => 'anon-1'),
}));

// No vi.importActual here: the real grooveSyncService module transitively
// imports '@/firebase' (getAuth), which throws auth/invalid-api-key in any
// environment without Firebase env vars — CI has none, so importActual made
// this file error at mock-setup time in CI while passing locally (frontend/.env
// supplies a real key there). Enumerate every named export GrooveSyncContext.tsx
// actually imports from this module (see its import block, lines 6-24) instead.
vi.mock('@/services/grooveSyncService', () => ({
  subscribeToSessions: vi.fn(() => () => {}),
  writeLeaderSession: vi.fn().mockResolvedValue(undefined),
  readSessionFromServer: vi.fn().mockResolvedValue(null),
  getSessionLiveness: vi.fn(() => null),
  sessionListContentEqual: vi.fn(() => false),
  stopSharing: vi.fn().mockResolvedValue(undefined),
  joinSession: vi.fn().mockResolvedValue(undefined),
  leaveSession: vi.fn().mockResolvedValue(undefined),
  heartbeat: vi.fn().mockResolvedValue(undefined),
}));

// GrooveSyncProvider requires an authenticated user + a profile. Stub both
// contexts to a signed-in user, following the provider-stubbing pattern used
// in GrooveSyncFollower.test.tsx (which mocks the CONSUMING side; here we
// need the PROVIDER side, since we're exercising GrooveSyncContext itself).
//
// Harness adaptation: the objects returned must be referentially STABLE
// across renders (module-level constants, not object literals inside the
// mock factory). GrooveSyncContext's session-subscription effect depends on
// `user` by identity; a fresh `{ user: {...} }` on every call makes that
// effect re-run on every re-render and dispatch RESET (userGroupIds is
// empty), silently wiping leadingGroupId right after shareSong sets it —
// the real AuthContext keeps `user` stable via onAuthStateChanged and never
// hits this.
const mockUser = { uid: 'user-1' };
const mockProfile = { displayName: 'Nico', instrument: 'piano', groups: [] as string[] };

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('./UserProfileContext', () => ({
  useUserProfile: () => ({ profile: mockProfile }),
}));

import { sendTelemetry } from '@/services/usageBeacon';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';

function renderGrooveSyncHook() {
  return renderHook(() => useGrooveSync(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <GrooveSyncProvider>{children}</GrooveSyncProvider>
    ),
  });
}

describe('GrooveSync telemetry', () => {
  beforeEach(() => vi.clearAllMocks());

  it('emits groove_lead when a new session starts', async () => {
    const { result } = renderGrooveSyncHook();
    await act(async () => {
      await result.current.shareSong('group-1', { title: 'All of Me' } as never);
    });
    expect(sendTelemetry).toHaveBeenCalledWith('groove_lead', {
      groupId: 'group-1',
      songTitle: 'All of Me',
      leaderId: 'user-1',
    });
  });

  // #683: telemetry never gets a user-held chart's title.
  it.each([
    ['userHeld', { title: 'My Tune', source: 'barstock', userHeld: true }],
    ["a 'pdf' source", { title: 'My Tune', source: 'pdf' }],
  ])('emits groove_lead with no songTitle for a user-held song (%s)', async (_label, song) => {
    const { result } = renderGrooveSyncHook();
    await act(async () => {
      await result.current.shareSong('group-1', song as never);
    });
    const lead = vi.mocked(sendTelemetry).mock.calls.find(([event]) => event === 'groove_lead');
    expect(lead?.[1]).toEqual({ groupId: 'group-1', leaderId: 'user-1' });
    expect(lead?.[1]).not.toHaveProperty('songTitle');
  });

  it('does NOT emit groove_lead when only the song changes in an existing session', async () => {
    const { result } = renderGrooveSyncHook();
    await act(async () => {
      await result.current.shareSong('group-1', { title: 'All of Me' } as never);
    });
    vi.clearAllMocks();
    await act(async () => {
      await result.current.shareSong('group-1', { title: 'Con Alma' } as never);
    });
    expect(sendTelemetry).not.toHaveBeenCalledWith(
      'groove_lead',
      expect.anything(),
    );
  });

  it('emits groove_follow when following starts', () => {
    const { result } = renderGrooveSyncHook();
    act(() => {
      // participants: {} is a harness adaptation, not in the brief's snippet —
      // the real reducer stores the session verbatim and the provider's
      // `participants` memo unconditionally reads session.participants on
      // every render, so a bare {groupId, leaderName} fixture throws before
      // the assertion below ever runs. The asserted fields are unaffected.
      result.current.startFollowing({ groupId: 'group-1', leaderId: 'leader-sam', leaderName: 'Sam', participants: {} } as never);
    });
    expect(sendTelemetry).toHaveBeenCalledWith('groove_follow', {
      groupId: 'group-1',
      leaderId: 'leader-sam',
    });
  });
});
