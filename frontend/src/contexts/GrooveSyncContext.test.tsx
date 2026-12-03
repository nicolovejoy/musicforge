// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import { makeSession } from '@/test/grooveSyncSession';
import { StrictMode, type ReactNode } from 'react';
import * as grooveSyncService from '@/services/grooveSyncService';

// --- Mocks ---

// Track the subscription callbacks so we can push session updates. A list,
// not one: the #55 race tests mount two providers (two followers' clients)
// on the same feed.
let sessionCallbacks: ((sessions: GrooveSyncSession[]) => void)[] = [];

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

vi.mock('@/services/grooveSyncService', () => ({
  subscribeToSessions: vi.fn((_groupIds: string[], cb: (sessions: GrooveSyncSession[]) => void) => {
    sessionCallbacks.push(cb);
    return vi.fn(() => {
      sessionCallbacks = sessionCallbacks.filter((c) => c !== cb);
    }); // unsubscribe
  }),
  stopSharing: vi.fn().mockResolvedValue(undefined),
  endSessionForEveryone: vi.fn().mockResolvedValue(undefined),
  endSessionIfLeaderTimedOut: vi.fn().mockResolvedValue({ kind: 'ended' }),
  joinSession: vi.fn().mockResolvedValue(undefined),
  leaveSession: vi.fn().mockResolvedValue(undefined),
  heartbeat: vi.fn().mockResolvedValue(undefined),
  writeLeaderSession: vi.fn().mockResolvedValue(undefined),
  readSessionFromServer: vi.fn().mockResolvedValue(null),
  getSessionLiveness: vi.fn(() => null),
  // Real gating behavior is exercised in the service tests; here every push
  // should reach the reducer.
  sessionListContentEqual: vi.fn(() => false),
}));

const mockUser = { uid: 'user1', email: 'test@test.com' };
const mockProfile = { displayName: 'Nico', instrument: 'piano', groups: ['group1', 'group2'] };

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: mockUser, loading: false }),
}));

vi.mock('./UserProfileContext', () => ({
  useUserProfile: () => ({ profile: mockProfile, loading: false }),
}));

// Typed mocked references
const mockedService = vi.mocked(grooveSyncService);

// --- Helpers ---

function makeSong(overrides: Partial<SharedSong> = {}): SharedSong {
  return { title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, ...overrides };
}

function wrapper({ children }: { children: ReactNode }) {
  return <GrooveSyncProvider>{children}</GrooveSyncProvider>;
}

function pushSessions(sessions: GrooveSyncSession[]) {
  act(() => {
    for (const cb of sessionCallbacks) cb(sessions);
  });
}

// --- Tests ---

describe('GrooveSyncContext integration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionCallbacks = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('provides initial state', () => {
    const { result } = renderHook(() => useGrooveSync(), { wrapper });

    expect(result.current.isFollowing).toBe(false);
    expect(result.current.showFollowerView).toBe(false);
    expect(result.current.isLeading).toBe(false);
    expect(result.current.participants).toEqual([]);
  });

  it('subscribes to sessions on mount', () => {
    renderHook(() => useGrooveSync(), { wrapper });

    expect(mockedService.subscribeToSessions).toHaveBeenCalledWith(
      ['group1', 'group2'],
      expect.any(Function),
      'user1', // currentUserId: gates leader-only stale-participant cleanup
      expect.any(Function), // leadsHere: and only on the device that leads (#1073)
    );
  });

  it('updates activeSessions when subscription fires', () => {
    const { result } = renderHook(() => useGrooveSync(), { wrapper });
    const session = makeSession();

    pushSessions([session]);

    expect(result.current.activeSessions).toHaveLength(1);
    expect(result.current.hasJoinableSession).toBe(true);
  });

  describe('following flow', () => {
    it('startFollowing sets isFollowing and showFollowerView', () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession();

      act(() => {
        result.current.startFollowing(session);
      });

      expect(result.current.isFollowing).toBe(true);
      expect(result.current.showFollowerView).toBe(true);
      expect(result.current.followingSession).toBeTruthy();
    });

    it('startFollowing calls joinSession service', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession();

      act(() => {
        result.current.startFollowing(session);
      });

      // Side effect is queued via microtask
      await vi.advanceTimersByTimeAsync(0);

      expect(mockedService.joinSession).toHaveBeenCalledWith('group1', 'leader1', 'user1', 'Nico');
    });

    it('stopFollowing clears state and calls leaveSession', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession();

      act(() => {
        result.current.startFollowing(session);
      });
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.stopFollowing();
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.isFollowing).toBe(false);
      expect(result.current.showFollowerView).toBe(false);
      expect(mockedService.leaveSession).toHaveBeenCalledWith('group1', 'leader1', 'user1');
    });
  });

  describe('minimize / return flow', () => {
    it('hideFollowerView hides view but keeps following', () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });

      act(() => {
        result.current.hideFollowerView();
      });

      expect(result.current.showFollowerView).toBe(false);
      expect(result.current.isFollowing).toBe(true);
    });

    it('returnToFollowerView restores view', () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      act(() => {
        result.current.hideFollowerView();
      });
      act(() => {
        result.current.returnToFollowerView();
      });

      expect(result.current.showFollowerView).toBe(true);
    });
  });

  describe('change notifications', () => {
    it('shows key change notification and auto-clears after 3s', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession();

      act(() => {
        result.current.startFollowing(session);
      });
      await vi.advanceTimersByTimeAsync(0);

      // Push session with different key
      const updated = makeSession({ currentSong: makeSong({ concertKey: 'ef' }) });
      pushSessions([updated]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.keyChangeNotification).toBe('Key: E♭');

      // Advance 3 seconds
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      expect(result.current.keyChangeNotification).toBeNull();
    });

    it('shows octave change notification and auto-clears after 3s', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession();

      act(() => {
        result.current.startFollowing(session);
      });
      await vi.advanceTimersByTimeAsync(0);

      const updated = makeSession({ currentSong: makeSong({ octaveOffset: 1 }) });
      pushSessions([updated]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.octaveChangeNotification).toBe('Octave: +1');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      expect(result.current.octaveChangeNotification).toBeNull();
    });
  });

  describe('song change banner while browsing', () => {
    it('shows banner when song changes while follower view is hidden', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      // Minimize
      act(() => {
        result.current.hideFollowerView();
      });

      // Leader changes song
      const updated = makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) });
      pushSessions([updated]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.songChangeBanner).toEqual({
        title: 'Autumn Leaves',
        leaderName: 'Eric',
      });
    });

    it('auto-returns to follower view after 5s', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.hideFollowerView();
      });

      const updated = makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) });
      pushSessions([updated]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.showFollowerView).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(result.current.showFollowerView).toBe(true);
      expect(result.current.songChangeBanner).toBeNull();
    });

    it('dismissSongChangeBanner clears banner without returning', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.hideFollowerView();
      });

      const updated = makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) });
      pushSessions([updated]);
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.dismissSongChangeBanner();
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.songChangeBanner).toBeNull();
      expect(result.current.showFollowerView).toBe(false);

      // Auto-return should be cancelled
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(result.current.showFollowerView).toBe(false);
    });
  });

  describe('session ended while following', () => {
    it('clears following state when session disappears', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      // Session disappears
      pushSessions([]);

      expect(result.current.isFollowing).toBe(false);
      expect(result.current.followingSession).toBeNull();
      expect(result.current.showFollowerView).toBe(false);
    });
  });

  describe('concurrent leaders (multi-leader)', () => {
    it("another leader's session in the same group does not demote us", async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      // Become leader
      await act(async () => {
        await result.current.shareSong('group1', makeSong());
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.isLeading).toBe(true);
      expect(mockedService.writeLeaderSession).toHaveBeenCalledWith('group1', 'user1', 'Nico', expect.objectContaining({ kind: 'create' }), expect.any(String));

      // A second leader appears alongside our own session doc
      const mySession = makeSession({ leaderId: 'user1', leaderName: 'Nico', docId: 'user1' });
      const otherSession = makeSession({ leaderId: 'other-user', leaderName: 'Eric', docId: 'other-user' });
      pushSessions([mySession, otherSession]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.isLeading).toBe(true);
      expect(result.current.activeSessions).toHaveLength(2);
    });

    it('clears leading when our own session doc disappears (no takeover toast)', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      await act(async () => {
        await result.current.shareSong('group1', makeSong());
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(result.current.isLeading).toBe(true);

      // Only someone else's session remains — ours was deleted
      const otherSession = makeSession({ leaderId: 'other-user', leaderName: 'Eric', docId: 'other-user' });
      pushSessions([otherSession]);
      await vi.advanceTimersByTimeAsync(0);

      expect(result.current.isLeading).toBe(false);
    });
  });

  describe('participants', () => {
    it('derives participant list from followingSession', () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      const session = makeSession({
        participants: {
          leader1: { name: 'Eric', joinedAt: new Date(), lastHeartbeatAt: new Date() },
          user1: { name: 'Nico', joinedAt: new Date(), lastHeartbeatAt: new Date() },
        },
      });

      act(() => {
        result.current.startFollowing(session);
      });

      expect(result.current.participants).toHaveLength(2);
    });

    it('returns empty when not following', () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });
      expect(result.current.participants).toEqual([]);
    });
  });

  describe('side effects run exactly once (StrictMode)', () => {
    // StrictMode double-invokes setState updaters and mounts effects twice.
    // The reducer's side effects must still execute exactly once per
    // dispatched action — the old queueMicrotask-inside-updater pattern
    // wrote every follower join to Firestore twice (#229).
    function strictWrapper({ children }: { children: ReactNode }) {
      return (
        <StrictMode>
          <GrooveSyncProvider>{children}</GrooveSyncProvider>
        </StrictMode>
      );
    }

    it('startFollowing joins the session exactly once', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper: strictWrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(mockedService.joinSession).toHaveBeenCalledTimes(1);
      expect(mockedService.joinSession).toHaveBeenCalledWith('group1', 'leader1', 'user1', 'Nico');
    });

    it('stopFollowing leaves the session exactly once', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper: strictWrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.stopFollowing();
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(mockedService.leaveSession).toHaveBeenCalledTimes(1);
    });
  });

  describe('heartbeat', () => {
    it('starts heartbeat interval when following', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      // Advance past one heartbeat interval
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      // Follower heartbeat: full identity, isLeading=false (must not refresh
      // lastActivityAt), against the followed leader's own doc.
      expect(mockedService.heartbeat).toHaveBeenCalledWith('group1', 'leader1', 'user1', 'Nico', false);
    });

    it('leader heartbeat passes isLeading=true', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      await act(async () => {
        await result.current.shareSong('group1', makeSong());
      });
      await vi.advanceTimersByTimeAsync(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(mockedService.heartbeat).toHaveBeenCalledWith('group1', 'user1', 'user1', 'Nico', true);
    });

    it('stops heartbeat when following stops', async () => {
      const { result } = renderHook(() => useGrooveSync(), { wrapper });

      act(() => {
        result.current.startFollowing(makeSession());
      });
      await vi.advanceTimersByTimeAsync(0);

      act(() => {
        result.current.stopFollowing();
      });
      await vi.advanceTimersByTimeAsync(0);

      mockedService.heartbeat.mockClear();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(mockedService.heartbeat).not.toHaveBeenCalled();
    });
  });
});

// --- Session end (#55) ---

describe('session end (#55)', () => {
  const T0 = new Date('2026-10-20T18:00:00Z');
  const OFFLINE = 'Session ended: leader offline';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    sessionCallbacks = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  /** The leader's doc as of `at`: activity and its own heartbeat then. */
  function sessionAt(at: Date, overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
    return makeSession({
      docId: 'leader1',
      lastActivityAt: at,
      participants: {
        leader1: { name: 'Eric', joinedAt: T0, lastHeartbeatAt: at },
        user1: { name: 'Nico', joinedAt: T0, lastHeartbeatAt: at },
      },
      ...overrides,
    });
  }

  /** A follower's client: follows the session and records every notice it renders. */
  async function follower() {
    const notices: (string | null)[] = [];
    const hook = renderHook(() => {
      const g = useGrooveSync();
      notices.push(g.sessionEndNotice);
      return g;
    }, { wrapper });
    act(() => {
      hook.result.current.startFollowing(sessionAt(T0));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    return { ...hook, notices };
  }

  /** How many times a notice appeared (null or a different value before it). */
  const appearances = (notices: (string | null)[]) =>
    notices.filter((n, i) => n !== null && notices[i - 1] !== n).length;

  async function advanceTo(seconds: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(T0.getTime() + seconds * 1000 - Date.now());
    });
  }

  it('299 s without a leader signal: still following, nothing written', async () => {
    const f = await follower();
    await advanceTo(299);
    expect(f.result.current.isFollowing).toBe(true);
    expect(mockedService.endSessionIfLeaderTimedOut).not.toHaveBeenCalled();
  });

  it('past 5 minutes the follower asks the server to end it, and toasts once when it does', async () => {
    const f = await follower();
    await advanceTo(311);
    expect(mockedService.endSessionIfLeaderTimedOut).toHaveBeenCalledTimes(1);
    expect(mockedService.endSessionIfLeaderTimedOut).toHaveBeenCalledWith('group1', 'leader1', 'leader1', 'user1');
    expect(f.result.current.isFollowing).toBe(false);
    expect(f.result.current.sessionEndNotice).toBe(OFFLINE);
    expect(mockedService.leaveSession).not.toHaveBeenCalled();

    // Its own delete comes back as the session vanishing: no second toast.
    pushSessions([]);
    await advanceTo(312);
    expect(appearances(f.notices)).toBe(1);
    expect(mockedService.endSessionIfLeaderTimedOut).toHaveBeenCalledTimes(1);

    // The toast clears on its own.
    await advanceTo(320);
    expect(f.result.current.sessionEndNotice).toBeNull();
  });

  it('its own delete echoing as a vanish before the end resolves is still one toast', async () => {
    mockedService.endSessionIfLeaderTimedOut.mockImplementationOnce(async () => {
      for (const cb of sessionCallbacks) cb([]);
      return { kind: 'ended' };
    });
    const f = await follower();
    await advanceTo(312);
    expect(f.result.current.isFollowing).toBe(false);
    expect(appearances(f.notices)).toBe(1);
  });

  it('two followers seeing the same timeout each toast once; the second finds the doc gone', async () => {
    mockedService.endSessionIfLeaderTimedOut
      .mockResolvedValueOnce({ kind: 'ended' })
      .mockResolvedValueOnce({ kind: 'gone' });
    const a = await follower();
    const b = await follower();
    await advanceTo(311);
    pushSessions([]);
    await advanceTo(312);

    expect(a.result.current.isFollowing).toBe(false);
    expect(b.result.current.isFollowing).toBe(false);
    expect(appearances(a.notices)).toBe(1);
    expect(appearances(b.notices)).toBe(1);
    expect(mockedService.endSessionIfLeaderTimedOut).toHaveBeenCalledTimes(2);
  });

  it('the server says the leader is live: keeps following, no toast, and a Stop Sharing right after is silent', async () => {
    mockedService.endSessionIfLeaderTimedOut.mockResolvedValueOnce({
      kind: 'alive', livenessAt: new Date(T0.getTime() + 305_000),
    });
    const f = await follower();
    await advanceTo(311);
    expect(f.result.current.isFollowing).toBe(true);
    pushSessions([]);
    await advanceTo(312);
    expect(f.result.current.isFollowing).toBe(false);
    expect(appearances(f.notices)).toBe(0);
  });

  it('a device that slept past the timeout concludes nothing on its first tick, and a Stop Sharing then is silent', async () => {
    const f = await follower();
    await advanceTo(5);
    // Asleep for six minutes: the clock moves, no timer runs.
    vi.setSystemTime(new Date(T0.getTime() + 365_000));
    await advanceTo(375);
    expect(mockedService.endSessionIfLeaderTimedOut).not.toHaveBeenCalled();
    expect(f.result.current.isFollowing).toBe(true);
    // The first snapshot after waking: the leader had pressed Stop Sharing.
    pushSessions([]);
    await advanceTo(376);
    expect(appearances(f.notices)).toBe(0);
  });

  it("prefers the liveness registry: a leader heartbeating there is live even when the delivered session's fields are old", async () => {
    mockedService.getSessionLiveness.mockImplementation(() => ({
      lastActivityAt: T0, leaderHeartbeatAt: new Date(Date.now() - 30_000),
    }));
    const f = await follower();
    await advanceTo(331);
    expect(f.result.current.isFollowing).toBe(true);
    expect(mockedService.endSessionIfLeaderTimedOut).not.toHaveBeenCalled();
    mockedService.getSessionLiveness.mockImplementation(() => null);
  });

  it('a follower that sees the session vanish before its own timeout toasts once and writes nothing', async () => {
    const b = await follower();
    await advanceTo(250);           // leader offline here, not yet ended
    pushSessions([]);               // another follower ended it
    await advanceTo(400);
    expect(b.result.current.isFollowing).toBe(false);
    expect(appearances(b.notices)).toBe(1);
    expect(b.result.current.sessionEndNotice).toBeNull(); // cleared after 5 s
    expect(mockedService.endSessionIfLeaderTimedOut).not.toHaveBeenCalled();
  });

  it('a leader that comes back at 200 s keeps the session going', async () => {
    const f = await follower();
    await advanceTo(200);
    pushSessions([sessionAt(new Date(T0.getTime() + 200_000))]);
    await advanceTo(331);
    expect(f.result.current.isFollowing).toBe(true);
    expect(mockedService.endSessionIfLeaderTimedOut).not.toHaveBeenCalled();
  });

  it('a session that vanishes while its leader is live closes silently (Stop Sharing, as before)', async () => {
    const f = await follower();
    await advanceTo(30);
    pushSessions([]);
    await advanceTo(31);
    expect(f.result.current.isFollowing).toBe(false);
    expect(appearances(f.notices)).toBe(0);
  });

  it('End for everyone deletes the followed session; its own delete echoing mid-write is no toast, no leave', async () => {
    mockedService.endSessionForEveryone.mockImplementationOnce(async () => {
      for (const cb of sessionCallbacks) cb([]);
    });
    const f = await follower();
    await advanceTo(250); // stale leader: the End Session button is this same action
    await act(async () => {
      await f.result.current.endForEveryone();
    });
    expect(mockedService.endSessionForEveryone).toHaveBeenCalledWith('group1', 'leader1');
    expect(f.result.current.isFollowing).toBe(false);
    expect(appearances(f.notices)).toBe(0);
    expect(mockedService.leaveSession).not.toHaveBeenCalled();
  });

  it('End for everyone that fails still takes you out: it leaves for you alone', async () => {
    mockedService.endSessionForEveryone.mockRejectedValueOnce(new Error('permission-denied'));
    const f = await follower();
    await act(async () => {
      await f.result.current.endForEveryone();
    });
    expect(f.result.current.isFollowing).toBe(false);
    expect(mockedService.leaveSession).toHaveBeenCalledWith('group1', 'leader1', 'user1');
  });
});
