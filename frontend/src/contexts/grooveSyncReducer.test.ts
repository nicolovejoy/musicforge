import { describe, it, expect, vi } from 'vitest';
import {
  grooveSyncReducer,
  initialState,
  type GrooveSyncState,
  type GrooveSyncAction,
} from './grooveSyncReducer';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import { makeSession as makeTestSession } from '@/test/grooveSyncSession';

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

// --- Test Helpers ---

function makeSession(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  return makeTestSession({
    leaderName: 'Nico',
    startedAt: new Date('2026-03-14T12:00:00Z'),
    lastActivityAt: new Date('2026-03-14T12:00:00Z'),
    participants: {
      leader1: { name: 'Nico', joinedAt: new Date(), lastHeartbeatAt: new Date() },
    },
    songStartedAt: new Date('2026-03-14T12:00:00Z'),
    ...overrides,
  });
}

function makeSong(overrides: Partial<SharedSong> = {}): SharedSong {
  return {
    title: 'Blue Bossa',
    concertKey: 'c',
    source: 'standard',
    octaveOffset: 0,
    ...overrides,
  };
}

function dispatch(state: GrooveSyncState, action: GrooveSyncAction): GrooveSyncState {
  return grooveSyncReducer(state, action).state;
}

function dispatchWithEffects(state: GrooveSyncState, action: GrooveSyncAction) {
  return grooveSyncReducer(state, action);
}

// --- START_FOLLOWING ---

describe('START_FOLLOWING', () => {
  it('sets following state and shows follower view', () => {
    const session = makeSession();
    const result = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Nico',
    });

    expect(result.isFollowing).toBe(true);
    expect(result.followingSession).toBe(session);
    expect(result.showFollowerView).toBe(true);
    expect(result.followingTarget).toEqual({ groupId: 'group1', leaderId: 'leader1', docId: 'leader1' });
    expect(result.prevSong).toBe(session.currentSong);
  });

  it('emits JOIN_SESSION side effect', () => {
    const session = makeSession();
    const { effects } = dispatchWithEffects(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Nico',
    });

    expect(effects).toHaveLength(1);
    expect(effects[0]).toEqual({
      type: 'JOIN_SESSION',
      groupId: 'group1',
      docId: 'leader1',
      userId: 'user1',
      userName: 'Nico',
    });
  });
});

// --- STOP_FOLLOWING ---

describe('STOP_FOLLOWING', () => {
  const followingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingSession: makeSession(),
    showFollowerView: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    prevSong: makeSong(),
    songChangeBanner: { title: 'Some Song', leaderName: 'Nico' },
  };

  it('clears all following state', () => {
    const result = dispatch(followingState, { type: 'STOP_FOLLOWING', userId: 'user1' });

    expect(result.isFollowing).toBe(false);
    expect(result.followingSession).toBeNull();
    expect(result.showFollowerView).toBe(false);
    expect(result.followingTarget).toBeNull();
    expect(result.prevSong).toBeNull();
    expect(result.songChangeBanner).toBeNull();
  });

  it('emits LEAVE_SESSION and CANCEL_AUTO_RETURN effects', () => {
    const { effects } = dispatchWithEffects(followingState, { type: 'STOP_FOLLOWING', userId: 'user1' });

    expect(effects).toContainEqual({ type: 'CANCEL_AUTO_RETURN' });
    expect(effects).toContainEqual({ type: 'LEAVE_SESSION', groupId: 'group1', docId: 'leader1', userId: 'user1' });
  });

  it('does not emit LEAVE_SESSION if not following anyone', () => {
    const { effects } = dispatchWithEffects(initialState, { type: 'STOP_FOLLOWING', userId: 'user1' });

    expect(effects).toContainEqual({ type: 'CANCEL_AUTO_RETURN' });
    expect(effects).not.toContainEqual(expect.objectContaining({ type: 'LEAVE_SESSION' }));
  });
});

// --- HIDE_FOLLOWER_VIEW / RETURN_TO_FOLLOWER_VIEW ---

describe('HIDE_FOLLOWER_VIEW', () => {
  it('hides follower view but keeps following', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      showFollowerView: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    };

    const result = dispatch(state, { type: 'HIDE_FOLLOWER_VIEW' });

    expect(result.showFollowerView).toBe(false);
    expect(result.isFollowing).toBe(true);
    expect(result.followingTarget).toEqual({ groupId: 'group1', leaderId: 'leader1', docId: 'leader1' });
  });
});

describe('RETURN_TO_FOLLOWER_VIEW', () => {
  it('shows follower view and clears song change banner', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      showFollowerView: false,
      songChangeBanner: { title: 'Autumn Leaves', leaderName: 'Nico' },
    };

    const result = dispatch(state, { type: 'RETURN_TO_FOLLOWER_VIEW' });

    expect(result.showFollowerView).toBe(true);
    expect(result.songChangeBanner).toBeNull();
  });

  it('emits CANCEL_AUTO_RETURN effect', () => {
    const { effects } = dispatchWithEffects(initialState, { type: 'RETURN_TO_FOLLOWER_VIEW' });
    expect(effects).toContainEqual({ type: 'CANCEL_AUTO_RETURN' });
  });
});

// --- SESSIONS_UPDATED: following session still active ---

describe('SESSIONS_UPDATED while following', () => {
  const baseFollowingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    followingSession: makeSession(),
    showFollowerView: true,
    prevSong: makeSong(),
  };

  it('updates followingSession with latest data', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ currentPage: 3 }),
    });

    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.followingSession?.currentSong?.currentPage).toBe(3);
    expect(result.isFollowing).toBe(true);
  });

  it('stops following when session disappears', () => {
    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [],
      userId: 'user1',
    });

    expect(result.isFollowing).toBe(false);
    expect(result.followingSession).toBeNull();
    expect(result.showFollowerView).toBe(false);
    expect(result.followingTarget).toBeNull();
    expect(result.prevSong).toBeNull();
  });

  it('stops following when leader changes (different leaderId)', () => {
    const newLeaderSession = makeSession({ leaderId: 'someone-else' });

    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [newLeaderSession],
      userId: 'user1',
    });

    // Original leader is gone, so following should stop
    expect(result.isFollowing).toBe(false);
    expect(result.followingTarget).toBeNull();
  });
});

// --- SESSIONS_UPDATED: change detection ---

describe('SESSIONS_UPDATED change detection', () => {
  const baseFollowingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    followingSession: makeSession(),
    showFollowerView: true,
    prevSong: makeSong({ concertKey: 'c', octaveOffset: 0 }),
  };

  it('detects key change and sets notification', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ concertKey: 'ef' }),
    });

    const { state, effects } = dispatchWithEffects(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.keyChangeNotification).toBe('Key: E♭');
    expect(effects).toContainEqual({
      type: 'SCHEDULE_CLEAR_NOTIFICATION',
      field: 'keyChangeNotification',
      delayMs: 3000,
    });
  });

  it('shows no key notification when the leader moves onto a PDF (#683: a PDF has no key)', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Set Notes', source: 'pdf', concertKey: 'ef' }),
    });

    const { state, effects } = dispatchWithEffects(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.keyChangeNotification).toBeNull();
    expect(effects).not.toContainEqual(
      expect.objectContaining({ field: 'keyChangeNotification' }),
    );
  });

  it('detects octave change and sets notification', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ octaveOffset: 1 }),
    });

    const { state, effects } = dispatchWithEffects(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.octaveChangeNotification).toBe('Octave: +1');
    expect(effects).toContainEqual({
      type: 'SCHEDULE_CLEAR_NOTIFICATION',
      field: 'octaveChangeNotification',
      delayMs: 3000,
    });
  });

  it('formats negative octave change', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ octaveOffset: -1 }),
    });

    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.octaveChangeNotification).toBe('Octave: -1');
  });

  it('does not set notifications when nothing changed', () => {
    const sameSession = makeSession({
      currentSong: makeSong({ concertKey: 'c', octaveOffset: 0 }),
    });

    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [sameSession],
      userId: 'user1',
    });

    expect(result.keyChangeNotification).toBeNull();
    expect(result.octaveChangeNotification).toBeNull();
  });

  it('updates prevSong after processing', () => {
    const newSong = makeSong({ concertKey: 'g' });
    const updatedSession = makeSession({ currentSong: newSong });

    const result = dispatch(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.prevSong).toEqual(newSong);
  });
});

// --- SESSIONS_UPDATED: song change while browsing ---

describe('SESSIONS_UPDATED song change while browsing', () => {
  const browsingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    followingSession: makeSession(),
    showFollowerView: false, // browsing freely
    prevSong: makeSong({ title: 'Blue Bossa' }),
  };

  it('shows song change banner when song changes while browsing', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Autumn Leaves' }),
    });

    const { state, effects } = dispatchWithEffects(browsingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.songChangeBanner).toEqual({
      title: 'Autumn Leaves',
      leaderName: 'Nico',
    });
    expect(effects).toContainEqual({
      type: 'SCHEDULE_AUTO_RETURN',
      delayMs: 5000,
    });
  });

  it('does not show banner when song changes while follower view is showing', () => {
    const viewingState = { ...browsingState, showFollowerView: true };
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Autumn Leaves' }),
    });

    const result = dispatch(viewingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.songChangeBanner).toBeNull();
  });

  it('shows the banner for the same title under a different chart id (#683)', () => {
    const state0: GrooveSyncState = {
      ...browsingState,
      prevSong: makeSong({ title: 'Blue Bossa', chartId: 'neonscribe/blue-bossa' }),
    };
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Blue Bossa', chartId: 'nico/blue-bossa', userHeld: true }),
    });

    const result = dispatch(state0, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.songChangeBanner).toEqual({ title: 'Blue Bossa', leaderName: 'Nico' });
  });

  it('does not show banner when only key changes (not song title)', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'ef' }),
    });

    const result = dispatch(browsingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.songChangeBanner).toBeNull();
  });
});

// --- SESSIONS_UPDATED: leader takeover ---

describe('SESSIONS_UPDATED leading-session lifecycle (multi-leader)', () => {
  const leadingState: GrooveSyncState = {
    ...initialState,
    leadingGroupId: 'group1',
  };

  it("another leader's concurrent session in the same group does NOT clear our leading", () => {
    const mySession = makeSession({ leaderId: 'leader1' });
    const otherSession = makeSession({ leaderId: 'other-user', leaderName: 'Eric' });

    const { state, effects } = dispatchWithEffects(leadingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [mySession, otherSession],
      userId: 'leader1',
    });

    expect(state.leadingGroupId).toBe('group1');
    expect(state.activeSessions).toHaveLength(2);
    expect(effects).toHaveLength(0);
  });

  it('clears leading state when our own session doc disappears', () => {
    // Only someone else's session remains — ours was deleted (stale cleanup,
    // or another member ended it). No takeover toast: concurrent leaders are
    // normal now and nobody can write OUR per-leader doc.
    const otherSession = makeSession({ leaderId: 'other-user', leaderName: 'Eric' });

    const { state, effects } = dispatchWithEffects(leadingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [otherSession],
      userId: 'original-leader',
    });

    expect(state.leadingGroupId).toBeNull();
    expect(effects).toHaveLength(0);
  });

  it('clears leading state when the group has no sessions at all', () => {
    const result = dispatch(leadingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [],
      userId: 'leader1',
    });

    expect(result.leadingGroupId).toBeNull();
  });

  it('does nothing if user is still the leader', () => {
    const sameSession = makeSession({ leaderId: 'leader1' });

    const result = dispatch(leadingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [sameSession],
      userId: 'leader1',
    });

    expect(result.leadingGroupId).toBe('group1');
  });
});

// --- SESSIONS_UPDATED: not following or leading ---

describe('SESSIONS_UPDATED when idle', () => {
  it('just updates activeSessions', () => {
    const sessions = [makeSession()];

    const result = dispatch(initialState, {
      type: 'SESSIONS_UPDATED',
      sessions,
      userId: 'user1',
    });

    expect(result.activeSessions).toBe(sessions);
    expect(result.isFollowing).toBe(false);
    expect(result.leadingGroupId).toBeNull();
  });
});

// --- CLEAR_FOLLOWING_FOR_LEAD ---

describe('CLEAR_FOLLOWING_FOR_LEAD', () => {
  it('clears following state and emits leave effect', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingSession: makeSession(),
      showFollowerView: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      prevSong: makeSong(),
    };

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'CLEAR_FOLLOWING_FOR_LEAD',
      userId: 'user1',
    });

    expect(newState.isFollowing).toBe(false);
    expect(newState.followingSession).toBeNull();
    expect(newState.followingTarget).toBeNull();
    expect(effects).toContainEqual({ type: 'LEAVE_SESSION', groupId: 'group1', docId: 'leader1', userId: 'user1' });
  });

  it('emits no leave effect if not following', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'CLEAR_FOLLOWING_FOR_LEAD',
      userId: 'user1',
    });

    expect(effects).toHaveLength(0);
  });
});

// --- Notification dismissals ---

describe('notification dismissals', () => {
  it('DISMISS_SONG_BANNER clears banner and cancels auto-return', () => {
    const state = { ...initialState, songChangeBanner: { title: 'Test', leaderName: 'Nico' } };
    const { state: newState, effects } = dispatchWithEffects(state, { type: 'DISMISS_SONG_BANNER' });
    expect(newState.songChangeBanner).toBeNull();
    expect(effects).toContainEqual({ type: 'CANCEL_AUTO_RETURN' });
  });

  it('CLEAR_KEY_NOTIFICATION clears key notification', () => {
    const state = { ...initialState, keyChangeNotification: 'Key: E♭' };
    const result = dispatch(state, { type: 'CLEAR_KEY_NOTIFICATION' });
    expect(result.keyChangeNotification).toBeNull();
  });

  it('CLEAR_OCTAVE_NOTIFICATION clears octave notification', () => {
    const state = { ...initialState, octaveChangeNotification: 'Octave: +1' };
    const result = dispatch(state, { type: 'CLEAR_OCTAVE_NOTIFICATION' });
    expect(result.octaveChangeNotification).toBeNull();
  });
});

// --- RESET ---

describe('RESET', () => {
  it('returns to initial state', () => {
    const dirtyState: GrooveSyncState = {
      activeSessions: [makeSession()],
      isFollowing: true,
      followingSession: makeSession(),
      showFollowerView: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      prevSong: makeSong(),
      leadingGroupId: 'group2',
      leadId: 'lead-a',
      leadSeen: true,
      keyChangeNotification: 'Key: G',
      octaveChangeNotification: 'Octave: +1',
      songChangeBanner: { title: 'Test', leaderName: 'Nico' },
      sessionRowsOpen: true,
      sessionEndNotice: 'Session ended: leader offline',
    };

    const result = dispatch(dirtyState, { type: 'RESET' });
    expect(result).toEqual(initialState);
  });
});

// --- Concurrent changes in single SESSIONS_UPDATED ---

describe('SESSIONS_UPDATED concurrent changes', () => {
  const baseFollowingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    followingSession: makeSession(),
    showFollowerView: true,
    prevSong: makeSong({ concertKey: 'c', octaveOffset: 0 }),
  };

  it('detects key + octave change simultaneously', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ concertKey: 'bf', octaveOffset: -1 }),
    });

    const { state, effects } = dispatchWithEffects(baseFollowingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.keyChangeNotification).toBe('Key: B♭');
    expect(state.octaveChangeNotification).toBe('Octave: -1');
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(2);
  });

  it('detects key + song change while browsing', () => {
    const browsingState = { ...baseFollowingState, showFollowerView: false };
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Autumn Leaves', concertKey: 'g' }),
    });

    const { state, effects } = dispatchWithEffects(browsingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    // Both key notification AND song banner
    expect(state.keyChangeNotification).toBe('Key: G');
    expect(state.songChangeBanner).toEqual({ title: 'Autumn Leaves', leaderName: 'Nico' });
    expect(effects).toContainEqual(expect.objectContaining({ type: 'SCHEDULE_AUTO_RETURN' }));
  });

  it('key + octave + song change all at once while browsing', () => {
    const browsingState = { ...baseFollowingState, showFollowerView: false };
    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Take Five', concertKey: 'ef', octaveOffset: 1 }),
    });

    const { state, effects } = dispatchWithEffects(browsingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(state.keyChangeNotification).toBe('Key: E♭');
    expect(state.octaveChangeNotification).toBe('Octave: +1');
    expect(state.songChangeBanner).toEqual({ title: 'Take Five', leaderName: 'Nico' });
    // 2 notification clears + 1 auto-return
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(2);
    expect(effects.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(1);
  });
});

// --- Rapid sequential updates ---

describe('SESSIONS_UPDATED rapid sequential updates', () => {
  it('prevSong tracks correctly across multiple song changes', () => {
    let state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: true,
      prevSong: makeSong({ title: 'Blue Bossa' }),
    };

    // First update: Blue Bossa → Autumn Leaves
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) })],
      userId: 'user1',
    });
    expect(state.prevSong?.title).toBe('Autumn Leaves');

    // Second update: Autumn Leaves → Take Five
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Take Five' }) })],
      userId: 'user1',
    });
    expect(state.prevSong?.title).toBe('Take Five');

    // Third update: same song, no change
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Take Five' }) })],
      userId: 'user1',
    });
    expect(state.prevSong?.title).toBe('Take Five');
    expect(state.songChangeBanner).toBeNull(); // no banner since follower view is showing
  });

  it('rapid song changes while browsing produce correct banners', () => {
    let state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: false, // browsing
      prevSong: makeSong({ title: 'Blue Bossa' }),
    };

    // Song changes to Autumn Leaves
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) })],
      userId: 'user1',
    });
    expect(state.songChangeBanner?.title).toBe('Autumn Leaves');

    // Song changes again to Take Five (still browsing)
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Take Five' }) })],
      userId: 'user1',
    });
    // Banner updates to latest song
    expect(state.songChangeBanner?.title).toBe('Take Five');
  });
});

// --- Following + leading combined ---

describe('SESSIONS_UPDATED following and leading simultaneously', () => {
  it('handles following + leading takeover in same update', () => {
    // User is following group1 AND leading group2
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession({ groupId: 'group1' }),
      showFollowerView: true,
      prevSong: makeSong({ concertKey: 'c' }),
      leadingGroupId: 'group2',
    };

    // Update: following session has key change; our own leading doc in
    // group2 is gone (only another leader's session remains there).
    const followedSession = makeSession({
      groupId: 'group1',
      currentSong: makeSong({ concertKey: 'g' }),
    });
    const otherLeaderSession = makeSession({
      groupId: 'group2',
      leaderId: 'other-user',
      leaderName: 'Eric',
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [followedSession, otherLeaderSession],
      userId: 'user1',
    });

    // Following path: key change detected
    expect(newState.keyChangeNotification).toBe('Key: G');
    expect(newState.isFollowing).toBe(true);

    // Leading path: our doc gone -> leading cleared, no toast (multi-leader)
    expect(newState.leadingGroupId).toBeNull();

    // Only the key-change notification schedule emitted
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(1);
  });
});

// --- Edge cases ---

describe('edge cases', () => {
  it('START_FOLLOWING while already following switches sessions', () => {
    const session1 = makeSession({ groupId: 'group1', leaderId: 'leader1' });
    const state = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session: session1,
      userId: 'user1',
      userName: 'Nico',
    });

    // Follow a different session without stopping first
    const session2 = makeSession({ groupId: 'group2', leaderId: 'leader2', leaderName: 'Eric' });
    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'START_FOLLOWING',
      session: session2,
      userId: 'user1',
      userName: 'Nico',
    });

    expect(newState.followingTarget).toEqual({ groupId: 'group2', leaderId: 'leader2', docId: 'leader2' });
    expect(newState.followingSession).toBe(session2);
    // JOIN_SESSION for new session (old session not explicitly left — context must handle)
    expect(effects).toContainEqual(expect.objectContaining({ type: 'JOIN_SESSION', groupId: 'group2' }));
  });

  it('STOPPED_LEADING when not leading is a no-op', () => {
    const result = dispatch(initialState, { type: 'STOPPED_LEADING' });
    expect(result.leadingGroupId).toBeNull();
    expect(result).toEqual({ ...initialState, leadingGroupId: null });
  });

  it('SESSIONS_UPDATED with null currentSong on followed session', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: true,
      prevSong: makeSong(),
    };

    // Session exists but currentSong is undefined
    const sessionNoSong = makeSession({ currentSong: undefined as unknown as SharedSong });

    // Should not throw
    const result = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [sessionNoSong],
      userId: 'user1',
    });

    expect(result.isFollowing).toBe(true);
    expect(result.followingSession).toBe(sessionNoSong);
  });
});

// --- Edge cases: session lifecycle ---

describe('edge cases — session lifecycle', () => {
  it('session reappears after disappearing — does not auto-resume following', () => {
    // 1. Following group1
    const session = makeSession({ groupId: 'group1', leaderId: 'leader1' });
    let state = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Follower',
    });
    expect(state.isFollowing).toBe(true);

    // 2. Session disappears — following cleared
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [],
      userId: 'user1',
    });
    expect(state.isFollowing).toBe(false);
    expect(state.followingTarget).toBeNull();

    // 3. Same session reappears in next update
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ groupId: 'group1', leaderId: 'leader1' })],
      userId: 'user1',
    });

    // Should stay cleared — not auto-resume
    expect(state.isFollowing).toBe(false);
    expect(state.followingTarget).toBeNull();
    expect(state.followingSession).toBeNull();
  });

  it('two sessions in same group — follows the one matching followingTarget', () => {
    // Multi-leader: several concurrent sessions per group are normal now;
    // the reducer picks the correct one by the followingTarget match.
    const target = { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' };
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: target,
      followingSession: makeSession({ groupId: 'group1', leaderId: 'leader1' }),
      showFollowerView: true,
      prevSong: makeSong({ title: 'Blue Bossa' }),
    };

    const sessionA = makeSession({
      groupId: 'group1',
      leaderId: 'leader1',
      currentSong: makeSong({ title: 'Autumn Leaves' }),
    });
    const sessionB = makeSession({
      groupId: 'group1',
      leaderId: 'leader2',
      leaderName: 'Eric',
      currentSong: makeSong({ title: 'Take Five' }),
    });

    // Both sessions in the update, target matches sessionA
    const result = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [sessionB, sessionA],
      userId: 'user1',
    });

    expect(result.isFollowing).toBe(true);
    expect(result.followingSession).toBe(sessionA);
    expect(result.prevSong?.title).toBe('Autumn Leaves');
  });

  it('followingTarget matches but currentSong is null — no notifications', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: true,
      prevSong: makeSong({ title: 'Blue Bossa' }),
    };

    // Leader has active session but hasn't picked a song yet
    const sessionNullSong = makeSession({ currentSong: null });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [sessionNullSong],
      userId: 'user1',
    });

    // detectChanges(prev, null) returns empty — no notifications
    expect(newState.isFollowing).toBe(true);
    expect(newState.keyChangeNotification).toBeNull();
    expect(newState.octaveChangeNotification).toBeNull();
    expect(newState.songChangeBanner).toBeNull();
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(0);
  });

  it('song changes to same title but different key — key notification, no banner', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: false, // browsing
      prevSong: makeSong({ title: 'Blue Bossa', concertKey: 'c' }),
    };

    const updatedSession = makeSession({
      currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'ef' }),
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    // Key changed — notification fires
    expect(newState.keyChangeNotification).toBe('Key: E♭');
    expect(effects).toContainEqual({
      type: 'SCHEDULE_CLEAR_NOTIFICATION',
      field: 'keyChangeNotification',
      delayMs: 3000,
    });

    // Title did not change — no banner
    expect(newState.songChangeBanner).toBeNull();
    expect(effects.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(0);
  });

  it('rapid session updates — identical data repeated produces no effects', () => {
    const song = makeSong({ title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 });
    const session = makeSession({ currentSong: song });

    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: session,
      showFollowerView: true,
      prevSong: song,
    };

    // First dispatch — same data
    const { state: state1, effects: effects1 } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 }) })],
      userId: 'user1',
    });
    expect(effects1.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(0);
    expect(effects1.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(0);
    expect(state1.keyChangeNotification).toBeNull();
    expect(state1.octaveChangeNotification).toBeNull();
    expect(state1.songChangeBanner).toBeNull();

    // Second dispatch — same data again
    const { state: state2, effects: effects2 } = dispatchWithEffects(state1, {
      type: 'SESSIONS_UPDATED',
      sessions: [makeSession({ currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 }) })],
      userId: 'user1',
    });
    expect(effects2.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(0);
    expect(effects2.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(0);
    expect(state2.keyChangeNotification).toBeNull();
    expect(state2.octaveChangeNotification).toBeNull();
    expect(state2.songChangeBanner).toBeNull();
  });

  it('followed group disappears but leading session stays — following clears, leading remains', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession({ groupId: 'group1' }),
      showFollowerView: true,
      prevSong: makeSong(),
      leadingGroupId: 'group2',
    };

    // Only group2 session present (group1 disappeared), user is still leader
    const leadingSession = makeSession({
      groupId: 'group2',
      leaderId: 'user1',
      leaderName: 'Nico',
    });

    const result = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [leadingSession],
      userId: 'user1',
    });

    // Following cleared
    expect(result.isFollowing).toBe(false);
    expect(result.followingSession).toBeNull();
    expect(result.followingTarget).toBeNull();

    // Leading remains
    expect(result.leadingGroupId).toBe('group2');
  });

  it('3+ sessions — follow group1, lead group2, group3 from another leader', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession({ groupId: 'group1', leaderId: 'leader1' }),
      showFollowerView: true,
      prevSong: makeSong({ title: 'Blue Bossa', concertKey: 'c' }),
      leadingGroupId: 'group2',
    };

    const followedSession = makeSession({
      groupId: 'group1',
      leaderId: 'leader1',
      currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'g' }),
    });
    const leadingSession = makeSession({
      groupId: 'group2',
      leaderId: 'user1',
      leaderName: 'Nico',
    });
    const otherSession = makeSession({
      groupId: 'group3',
      leaderId: 'someone-else',
      leaderName: 'Alice',
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [followedSession, leadingSession, otherSession],
      userId: 'user1',
    });

    // Following: key change detected on group1
    expect(newState.isFollowing).toBe(true);
    expect(newState.keyChangeNotification).toBe('Key: G');
    expect(newState.followingSession).toBe(followedSession);

    // Leading: still leading group2 (no takeover)
    expect(newState.leadingGroupId).toBe('group2');

    // group3 is just in activeSessions, no side effects for it
    expect(newState.activeSessions).toHaveLength(3);
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(1);
  });
});

// --- Edge cases: notifications ---

describe('edge cases — notifications', () => {
  it('first song arrives (prevSong was null) — no notifications', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession({ currentSong: null }),
      showFollowerView: true,
      prevSong: null, // No previous song
    };

    const sessionWithSong = makeSession({
      currentSong: makeSong({ title: 'Blue Bossa', concertKey: 'c' }),
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [sessionWithSong],
      userId: 'user1',
    });

    // detectChanges(null, song) returns empty — no notifications
    expect(newState.keyChangeNotification).toBeNull();
    expect(newState.octaveChangeNotification).toBeNull();
    expect(newState.songChangeBanner).toBeNull();
    expect(effects.filter(e => e.type === 'SCHEDULE_CLEAR_NOTIFICATION')).toHaveLength(0);
    expect(effects.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(0);
    // prevSong should now be set
    expect(newState.prevSong?.title).toBe('Blue Bossa');
  });

  it('octave change from undefined to 0 — no notification (both treated as 0)', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: true,
      prevSong: makeSong({ octaveOffset: undefined }),
    };

    const updatedSession = makeSession({
      currentSong: makeSong({ octaveOffset: 0 }),
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    // undefined ?? 0 === 0, and 0 === 0 — no change
    expect(newState.octaveChangeNotification).toBeNull();
    expect(effects.filter(e =>
      e.type === 'SCHEDULE_CLEAR_NOTIFICATION' && 'field' in e && e.field === 'octaveChangeNotification'
    )).toHaveLength(0);
  });

  it('song title changes to empty string — banner has empty title, no crash', () => {
    const state: GrooveSyncState = {
      ...initialState,
      isFollowing: true,
      followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
      followingSession: makeSession(),
      showFollowerView: false, // browsing
      prevSong: makeSong({ title: 'Blue Bossa' }),
    };

    const updatedSession = makeSession({
      currentSong: makeSong({ title: '' }),
    });

    const { state: newState, effects } = dispatchWithEffects(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    // songChanged is '' which is falsy — detectChanges sets songChanged = ''
    // but the reducer checks `changes.songChanged` which is falsy for ''
    // so no banner should appear
    expect(newState.songChangeBanner).toBeNull();
    expect(effects.filter(e => e.type === 'SCHEDULE_AUTO_RETURN')).toHaveLength(0);

    // prevSong should still update
    expect(newState.prevSong?.title).toBe('');
  });
});

// --- Multi-step scenarios ---

describe('multi-step scenarios', () => {
  it('follow → minimize → song change → auto-return banner appears', () => {
    const session = makeSession();

    // 1. Start following
    let state = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Follower',
    });
    expect(state.isFollowing).toBe(true);
    expect(state.showFollowerView).toBe(true);

    // 2. Minimize
    state = dispatch(state, { type: 'HIDE_FOLLOWER_VIEW' });
    expect(state.showFollowerView).toBe(false);
    expect(state.isFollowing).toBe(true);

    // 3. Leader changes song
    const newSession = makeSession({
      currentSong: makeSong({ title: 'Autumn Leaves' }),
    });
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [newSession],
      userId: 'user1',
    });
    expect(state.songChangeBanner).toEqual({
      title: 'Autumn Leaves',
      leaderName: 'Nico',
    });

    // 4. Return to follower view
    state = dispatch(state, { type: 'RETURN_TO_FOLLOWER_VIEW' });
    expect(state.showFollowerView).toBe(true);
    expect(state.songChangeBanner).toBeNull();
  });

  it('follow → leader ends session → clean state', () => {
    const session = makeSession();

    // 1. Start following
    let state = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Follower',
    });

    // 2. Session disappears
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [],
      userId: 'user1',
    });

    expect(state.isFollowing).toBe(false);
    expect(state.followingSession).toBeNull();
    expect(state.showFollowerView).toBe(false);
    expect(state.followingTarget).toBeNull();
  });

  it('leading → a second leader appears → both sessions coexist', () => {
    // 1. Start leading
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1' });
    expect(state.leadingGroupId).toBe('group1');

    // 2. Another member starts leading the same group (multi-leader): both
    // sessions are live, our leading state is untouched.
    const mySession = makeSession({ leaderId: 'me' });
    const otherSession = makeSession({ leaderId: 'other', leaderName: 'Eric' });
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [mySession, otherSession],
      userId: 'me',
    });
    expect(state.leadingGroupId).toBe('group1');
    expect(state.activeSessions).toHaveLength(2);

    // 3. Our own doc disappears -> leading clears quietly
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [otherSession],
      userId: 'me',
    });
    expect(state.leadingGroupId).toBeNull();
  });

  it('following → clear for lead → start leading', () => {
    const session = makeSession();

    // 1. Start following
    let state = dispatch(initialState, {
      type: 'START_FOLLOWING',
      session,
      userId: 'user1',
      userName: 'Nico',
    });

    // 2. Clear following to become leader
    state = dispatch(state, { type: 'CLEAR_FOLLOWING_FOR_LEAD', userId: 'user1' });
    expect(state.isFollowing).toBe(false);
    expect(state.followingTarget).toBeNull();

    // 3. Start leading
    state = dispatch(state, { type: 'STARTED_LEADING', groupId: 'group2' });
    expect(state.leadingGroupId).toBe('group2');
  });

  it('a re-subscription race loses leading: a list without the leader\'s session clears it, and its return does not restore it', () => {
    // Simulates the race when subscribeToSessions re-creates listeners:
    // first group fires with only its session, leader's group hasn't fired yet.
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group2' });
    expect(state.leadingGroupId).toBe('group2');

    // Intermediate update: only group1's session arrives (group2 hasn't fired yet)
    const otherSession = makeSession({ groupId: 'group1', leaderId: 'someone-else' });
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [otherSession],
      userId: 'user1',
    });
    // leadingGroupId cleared because group2 session is missing
    expect(state.leadingGroupId).toBeNull();

    // Full update: both groups' sessions arrive
    const leadingSession = makeSession({ groupId: 'group2', leaderId: 'user1', leaderName: 'Nico' });
    state = dispatch(state, {
      type: 'SESSIONS_UPDATED',
      sessions: [otherSession, leadingSession],
      userId: 'user1',
    });
    // leadingGroupId is NOT restored — the damage is done.
    // This test documents the existing behavior. The fix is in
    // GrooveSyncContext.tsx (stabilized userGroupIds prevents re-subscription).
    expect(state.leadingGroupId).toBeNull();
  });
});

// --- SESSIONS_UPDATED: leader rendition change propagates to rendered state (#189) ---
// The follower view renders from followingSession.currentSong. These guard that a
// leader key/octave/chord change actually lands on that field (not just on the
// transient notifications), so the follower re-renders at the leader's rendition.
describe('SESSIONS_UPDATED leader rendition propagation (#189)', () => {
  const followingState: GrooveSyncState = {
    ...initialState,
    isFollowing: true,
    followingTarget: { groupId: 'group1', leaderId: 'leader1', docId: 'leader1' },
    followingSession: makeSession({ currentSong: makeSong({ concertKey: 'c', octaveOffset: 0 }) }),
    showFollowerView: true,
    prevSong: makeSong({ concertKey: 'c', octaveOffset: 0 }),
  };

  it('propagates a leader key change to followingSession.currentSong', () => {
    const updatedSession = makeSession({ currentSong: makeSong({ concertKey: 'g' }) });

    const result = dispatch(followingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.followingSession?.currentSong?.concertKey).toBe('g');
  });

  it('propagates a leader octave change to followingSession.currentSong', () => {
    const updatedSession = makeSession({ currentSong: makeSong({ concertKey: 'c', octaveOffset: 1 }) });

    const result = dispatch(followingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.followingSession?.currentSong?.octaveOffset).toBe(1);
  });

  it('propagates a leader chord/param change to followingSession.currentSong', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ concertKey: 'c', params: { useAlternateChords: true } }),
    });

    const result = dispatch(followingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    expect(result.followingSession?.currentSong?.params).toEqual({ useAlternateChords: true });
  });

  it('propagates a simultaneous key+octave+chord change', () => {
    const updatedSession = makeSession({
      currentSong: makeSong({ concertKey: 'ef', octaveOffset: -1, params: { useAlternateChords: true } }),
    });

    const result = dispatch(followingState, {
      type: 'SESSIONS_UPDATED',
      sessions: [updatedSession],
      userId: 'user1',
    });

    const song = result.followingSession?.currentSong;
    expect(song?.concertKey).toBe('ef');
    expect(song?.octaveOffset).toBe(-1);
    expect(song?.params).toEqual({ useAlternateChords: true });
  });
});

// --- Session end (#55) ---

describe('session end (#55)', () => {
  const following = () => dispatch(initialState, {
    type: 'START_FOLLOWING', session: makeSession(), userId: 'user1', userName: 'Pseudo',
  });

  it('ENDED_FOR_EVERYONE clears following without a LEAVE write (the doc is gone)', () => {
    const { state, effects } = dispatchWithEffects(following(), { type: 'ENDED_FOR_EVERYONE', notice: null });
    expect(state.isFollowing).toBe(false);
    expect(state.followingTarget).toBeNull();
    expect(state.showFollowerView).toBe(false);
    expect(state.sessionEndNotice).toBeNull();
    expect(effects.some((e) => e.type === 'LEAVE_SESSION')).toBe(false);
  });

  it('ENDED_FOR_EVERYONE with a notice shows it and schedules its clear', () => {
    const { state, effects } = dispatchWithEffects(following(), {
      type: 'ENDED_FOR_EVERYONE', notice: 'Session ended: leader offline',
    });
    expect(state.sessionEndNotice).toBe('Session ended: leader offline');
    expect(effects).toContainEqual({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: 5000 });
  });

  it('ENDED_FOR_EVERYONE when no longer following is a no-op (no second toast)', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'ENDED_FOR_EVERYONE', notice: 'Session ended: leader offline',
    });
    expect(state).toBe(initialState);
    expect(effects).toEqual([]);
  });

  it('a followed session that vanishes while its leader is offline shows the notice', () => {
    const { state, effects } = dispatchWithEffects(following(), {
      type: 'SESSIONS_UPDATED', sessions: [], userId: 'user1', leaderOfflineNotice: 'Session ended: leader offline',
    });
    expect(state.isFollowing).toBe(false);
    expect(state.sessionEndNotice).toBe('Session ended: leader offline');
    expect(effects).toContainEqual({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: 5000 });
  });

  it('a followed session that vanishes with a live leader shows nothing (Stop Sharing, as before)', () => {
    const state = dispatch(following(), { type: 'SESSIONS_UPDATED', sessions: [], userId: 'user1' });
    expect(state.isFollowing).toBe(false);
    expect(state.sessionEndNotice).toBeNull();
  });

  it('the notice is ignored while the followed session is still there', () => {
    const state = dispatch(following(), {
      type: 'SESSIONS_UPDATED', sessions: [makeSession()], userId: 'user1', leaderOfflineNotice: 'Session ended: leader offline',
    });
    expect(state.isFollowing).toBe(true);
    expect(state.sessionEndNotice).toBeNull();
  });

  it('CLEAR_SESSION_END_NOTICE clears it', () => {
    const shown = dispatch(following(), { type: 'ENDED_FOR_EVERYONE', notice: 'Session ended: leader offline' });
    expect(dispatch(shown, { type: 'CLEAR_SESSION_END_NOTICE' }).sessionEndNotice).toBeNull();
  });
});

describe('following your own session from a second device (#1073)', () => {
  const own = () => makeSession({ leaderId: 'me' });
  const start = () => grooveSyncReducer(initialState, { type: 'START_FOLLOWING', session: own(), userId: 'me', userName: 'Me' });

  it('follows with no join write', () => {
    const { state, effects } = start();
    expect(state.isFollowing).toBe(true);
    expect(state.followingTarget).toEqual({ groupId: 'group1', leaderId: 'me', docId: 'me' });
    expect(effects).toEqual([]);
  });

  it('leaves, and clears following to lead, with no leave write', () => {
    const following = start().state;
    const left = grooveSyncReducer(following, { type: 'STOP_FOLLOWING', userId: 'me' });
    expect(left.state.isFollowing).toBe(false);
    expect(left.effects).toEqual([{ type: 'CANCEL_AUTO_RETURN' }]);
    expect(grooveSyncReducer(following, { type: 'CLEAR_FOLLOWING_FOR_LEAD', userId: 'me' }).effects).toEqual([]);
  });

  it("another person's session still joins and leaves by a write", () => {
    const joined = grooveSyncReducer(initialState, { type: 'START_FOLLOWING', session: makeSession(), userId: 'me', userName: 'Me' });
    expect(joined.effects.map((e) => e.type)).toEqual(['JOIN_SESSION']);
    expect(grooveSyncReducer(joined.state, { type: 'STOP_FOLLOWING', userId: 'me' }).effects.map((e) => e.type)).toEqual(['CANCEL_AUTO_RETURN', 'LEAVE_SESSION']);
  });
});

describe('RESUMED_LEADING (a leader came back after a reload, #1073)', () => {
  const resumed = { type: 'RESUMED_LEADING', groupId: 'group1', notice: 'You are leading again' } as const;

  it('takes leading back up and shows the notice, cleared after 5 s', () => {
    const { state, effects } = grooveSyncReducer(initialState, resumed);
    expect(state.leadingGroupId).toBe('group1');
    expect(state.sessionEndNotice).toBe('You are leading again');
    expect(effects).toEqual([{ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: 5000 }]);
  });

  it('then keeps leading while its own doc is in the list, and loses it when the doc is gone', () => {
    const leading = dispatch(initialState, resumed);
    const mine = makeSession({ leaderId: 'me' });
    expect(dispatch(leading, { type: 'SESSIONS_UPDATED', sessions: [mine], userId: 'me' }).leadingGroupId).toBe('group1');
    expect(dispatch(leading, { type: 'SESSIONS_UPDATED', sessions: [], userId: 'me' }).leadingGroupId).toBeNull();
  });

  it('does nothing for someone already leading or following', () => {
    const leading = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group2' });
    expect(grooveSyncReducer(leading, resumed)).toEqual({ state: leading, effects: [] });
    const followingState = dispatch(initialState, {
      type: 'START_FOLLOWING', session: makeSession(), userId: 'me', userName: 'Me',
    });
    expect(grooveSyncReducer(followingState, resumed)).toEqual({ state: followingState, effects: [] });
  });
});

describe('a Share on another device of the same account replaces the session (#1081)', () => {
  const own = (leadId?: string) => makeSession({ leaderId: 'me', ...(leadId === undefined ? {} : { leadId }) });
  const update = (state: GrooveSyncState, sessions: GrooveSyncSession[]) =>
    grooveSyncReducer(state, { type: 'SESSIONS_UPDATED', sessions, userId: 'me' });

  it('keeps leading while the doc carries its own lead id', () => {
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-a' });
    state = update(state, [own('lead-a')]).state;
    expect(state.leadingGroupId).toBe('group1');
    expect(state.leadSeen).toBe(true);
    expect(update(state, [own('lead-a')]).state.leadingGroupId).toBe('group1');
  });

  it('stops leading, with no write, once its own id was seen and the doc carries another', () => {
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-a' });
    state = update(state, [own('lead-a')]).state;
    const { state: after, effects } = update(state, [own('lead-b')]);
    expect(after.leadingGroupId).toBeNull();
    expect(after.leadId).toBeNull();
    expect(effects).toEqual([]);
    // The session stays in the list: this device may follow it now.
    expect(after.activeSessions).toHaveLength(1);
  });

  it('stops leading when an older build replaced the doc with no lead id', () => {
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-a' });
    state = update(state, [own('lead-a')]).state;
    expect(update(state, [own()]).state.leadingGroupId).toBeNull();
  });

  it('before its own id is seen, a doc with another is the one its create replaces: still leading', () => {
    const state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-a' });
    const after = update(state, [own('lead-old')]).state;
    expect(after.leadingGroupId).toBe('group1');
    expect(after.leadSeen).toBe(false);
  });

  it('clears "You are leading again" when the doc turns out replaced, and only that notice', () => {
    const resumed = dispatch(initialState, { type: 'RESUMED_LEADING', groupId: 'group1', notice: 'You are leading again', leadId: 'lead-a' });
    expect(update(resumed, [own('lead-b')]).state.sessionEndNotice).toBeNull();
    const other = { ...resumed, sessionEndNotice: 'Session ended: leader offline' };
    expect(update(other, [own('lead-b')]).state.sessionEndNotice).toBe('Session ended: leader offline');
  });

  it('a resumed run has seen its id already (the resume matched it)', () => {
    const state = dispatch(initialState, { type: 'RESUMED_LEADING', groupId: 'group1', notice: 'n', leadId: 'lead-a' });
    expect(state.leadSeen).toBe(true);
    expect(update(state, [own('lead-b')]).state.leadingGroupId).toBeNull();
  });

  it('a new Share starts unseen under its new id, and Stop Sharing clears it', () => {
    let state = dispatch(initialState, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-a' });
    state = update(state, [own('lead-a')]).state;
    state = dispatch(state, { type: 'STARTED_LEADING', groupId: 'group1', leadId: 'lead-c' });
    expect(state).toMatchObject({ leadId: 'lead-c', leadSeen: false });
    expect(dispatch(state, { type: 'STOPPED_LEADING' })).toMatchObject({ leadingGroupId: null, leadId: null, leadSeen: false });
  });
});

describe('auto-return waits while the nav session rows are open (#179)', () => {
  const browsing = (): GrooveSyncState =>
    ({ ...grooveSyncReducer(initialState, { type: 'START_FOLLOWING', session: makeSession({ currentSong: makeSong() }), userId: 'user1', userName: 'Me' }).state, showFollowerView: false });
  const songChange = (state: GrooveSyncState) => grooveSyncReducer(state, {
    type: 'SESSIONS_UPDATED', sessions: [makeSession({ currentSong: makeSong({ title: 'Autumn Leaves' }) })], userId: 'user1',
  });
  const open = (state: GrooveSyncState) => grooveSyncReducer(state, { type: 'SESSION_ROWS_OPENED' });
  const close = (state: GrooveSyncState) => grooveSyncReducer(state, { type: 'SESSION_ROWS_CLOSED' });

  it('a song change under open rows keeps the banner pending and starts no countdown', () => {
    const { state, effects } = songChange(open(browsing()).state);
    expect(state.songChangeBanner).toEqual({ title: 'Autumn Leaves', leaderName: 'Nico' });
    expect(effects.filter((e) => e.type === 'SCHEDULE_AUTO_RETURN')).toEqual([]);
  });

  it('closing the rows with a change pending starts the 5 s countdown then', () => {
    const closed = close(songChange(open(browsing()).state).state);
    expect(closed.state.songChangeBanner).not.toBeNull();
    expect(closed.effects).toEqual([{ type: 'SCHEDULE_AUTO_RETURN', delayMs: 5000 }]);
  });

  it('opening the rows stops a countdown already running, and closing starts it over', () => {
    const opened = open(songChange(browsing()).state);
    expect(opened.effects).toEqual([{ type: 'CANCEL_AUTO_RETURN' }]);
    expect(opened.state.songChangeBanner).not.toBeNull();
    expect(close(opened.state).effects).toEqual([{ type: 'SCHEDULE_AUTO_RETURN', delayMs: 5000 }]);
  });

  it('closing the rows with nothing pending does nothing', () => {
    expect(close(open(browsing()).state).effects).toEqual([]);
  });

  it('Leave or Return from the rows leaves nothing to resume when they close', () => {
    const pending = songChange(open(browsing()).state).state;
    const left = grooveSyncReducer(pending, { type: 'STOP_FOLLOWING', userId: 'user1' }).state;
    expect(close(left).effects).toEqual([]);
    const returned = grooveSyncReducer(pending, { type: 'RETURN_TO_FOLLOWER_VIEW' }).state;
    expect(returned.showFollowerView).toBe(true);
    expect(close(returned).effects).toEqual([]);
  });

  it('a song change after the rows closed counts down as before', () => {
    const { effects } = songChange(close(open(browsing()).state).state);
    expect(effects).toContainEqual({ type: 'SCHEDULE_AUTO_RETURN', delayMs: 5000 });
  });
});
