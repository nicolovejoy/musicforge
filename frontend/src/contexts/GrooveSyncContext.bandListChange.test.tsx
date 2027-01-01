// @vitest-environment happy-dom
// The account's band list changes during a Groove Sync session (an invite
// accepted, a band left): the listeners start again, and the band that
// answers first, with no sessions, must not end leading or following. The
// real provider over the real service and the in-memory Firestore.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';
import type { SharedSong } from '@/services/grooveSyncService';
import { fakeFirestore, firestoreModule as fs } from '@/test/fakeSessionFirestore';
import { LEADING_MARKER_KEY } from '@/utils/grooveSyncLeaderResumeLogic';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
const mockUser = { uid: 'user1', email: 'test@test.com' };
const mockProfile = { displayName: 'Nico', instrument: 'piano', groups: ['bandA', 'bandB'] };
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
vi.mock('./UserProfileContext', () => ({ useUserProfile: () => ({ profile: mockProfile, loading: false }) }));

type Data = Record<string, unknown>;
const T0 = new Date('2026-12-31T18:00:00Z');
const B = 'groups/bandB/session';

const pdf = (title: string, extra: Partial<SharedSong> = {}): SharedSong =>
  ({ title, concertKey: 'c', source: 'standard', currentPage: 0, ...extra });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function mount() {
  return renderHook(() => useGrooveSync(), {
    wrapper: ({ children }: { children: ReactNode }) => <GrooveSyncProvider>{children}</GrooveSyncProvider>,
  });
}

/** The profile arrives with another band list; band B's new listener is held
 *  so the other bands answer first. */
async function bandListChanges(view: ReturnType<typeof mount>, groups: string[]) {
  const bandB = fakeFirestore.holdNextListener(B);
  mockProfile.groups = groups;
  view.rerender();
  await advance(0);
  return bandB;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  fakeFirestore.reset();
  localStorage.clear();
  mockProfile.groups = ['bandA', 'bandB'];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the band list changes while leading', () => {
  async function leadInBandB() {
    const view = mount();
    await advance(0);
    await act(async () => { await view.result.current.shareSong('bandB', pdf('A', { pageCount: 3 })); });
    await advance(0);
    expect(view.result.current.leadingGroupId).toBe('bandB');
    return view;
  }

  it('a band joined: the empty bands answer first, and the account is still leading', async () => {
    const view = await leadInBandB();
    const bandB = await bandListChanges(view, ['bandA', 'bandB', 'bandC']);
    // Bands A and C have answered, both empty; band B has not.
    expect(view.result.current.isLeading).toBe(true);
    expect(view.result.current.leadingGroupId).toBe('bandB');
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();

    bandB.answer();
    await advance(0);
    expect(view.result.current.isLeading).toBe(true);
    expect(view.result.current.activeSessions.map((s) => `${s.groupId}/${s.leaderId}`)).toEqual(['bandB/user1']);

    // And the leader's next page still reaches the doc.
    act(() => { void view.result.current.shareSong('bandB', pdf('A', { currentPage: 1, pageCount: 3 }), { startIfNotLeading: false }); });
    await advance(100);
    expect((fakeFirestore.docs.get(`${B}/user1`)?.currentSong as Data).currentPage).toBe(1);
  });

  it('a band left: the same', async () => {
    mockProfile.groups = ['bandA', 'bandB', 'bandC'];
    const view = await leadInBandB();
    const bandB = await bandListChanges(view, ['bandA', 'bandB']);
    expect(view.result.current.isLeading).toBe(true);
    bandB.answer();
    await advance(0);
    expect(view.result.current.leadingGroupId).toBe('bandB');
  });

  it("a band left, and the remaining band's new listener fails once: still leading, before and after its retry", async () => {
    const view = await leadInBandB();
    const bandB = await bandListChanges(view, ['bandB']);
    bandB.fail('unavailable');
    await advance(0);
    expect(view.result.current.isLeading).toBe(true);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();

    await advance(1000);
    expect(view.result.current.isLeading).toBe(true);
    expect(view.result.current.leadingGroupId).toBe('bandB');
    expect(view.result.current.activeSessions.map((s) => `${s.groupId}/${s.leaderId}`)).toEqual(['bandB/user1']);
  });

  it('a session that did end while the listeners restarted is still ended, once every band has answered', async () => {
    const view = await leadInBandB();
    const bandB = await bandListChanges(view, ['bandA', 'bandB', 'bandC']);
    fakeFirestore.removeDoc(`${B}/user1`);
    bandB.answer();
    await advance(0);
    expect(view.result.current.isLeading).toBe(false);
  });
});

describe('the band list changes while following', () => {
  it('the empty bands answer first, and the follower stays in the follower view', async () => {
    await fs.setDoc({ path: `${B}/leader1` }, {
      leaderId: 'leader1',
      leaderName: 'Leader',
      startedAt: T0,
      lastActivityAt: T0,
      songStartedAt: T0,
      currentSong: { title: 'Blue Bossa', concertKey: 'c', source: 'standard' },
      participants: { leader1: { name: 'Leader', joinedAt: T0, lastHeartbeatAt: T0 } },
    });
    const view = mount();
    await advance(0);
    act(() => view.result.current.startFollowing(view.result.current.activeSessions[0]));
    await advance(0);
    expect(view.result.current.isFollowing).toBe(true);
    expect(view.result.current.showFollowerView).toBe(true);

    const bandB = await bandListChanges(view, ['bandA', 'bandB', 'bandC']);
    expect(view.result.current.isFollowing).toBe(true);
    expect(view.result.current.showFollowerView).toBe(true);

    bandB.answer();
    await advance(0);
    expect(view.result.current.isFollowing).toBe(true);
    expect(view.result.current.followingSession?.leaderId).toBe('leader1');
  });
});
