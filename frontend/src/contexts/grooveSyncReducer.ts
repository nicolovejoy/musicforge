import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import { detectChanges, keyChangeNoticeText } from '@/utils/grooveSyncHelpers';
import { LEADER_COPY } from '@/utils/grooveSyncFollowerCopy';

export interface SongChangeBanner {
  title: string;
  leaderName: string;
}

export interface GrooveSyncState {
  activeSessions: GrooveSyncSession[];
  isFollowing: boolean;
  followingSession: GrooveSyncSession | null;
  showFollowerView: boolean;
  followingTarget: { groupId: string; leaderId: string; docId: string } | null;
  prevSong: SharedSong | null;
  leadingGroupId: string | null;
  /** #1081: the lead id this device made at Share (or resumed under), while
   *  it leads; null otherwise. */
  leadId: string | null;
  /** #1081: this device has seen its own doc carry `leadId`. Until then a doc
   *  with another id is the one its create is about to replace. */
  leadSeen: boolean;
  keyChangeNotification: string | null;
  octaveChangeNotification: string | null;
  songChangeBanner: SongChangeBanner | null;
  /** #179: the nav's session rows are open. The banner steps aside for them,
   *  so its auto-return waits: no countdown starts or runs until they close. */
  sessionRowsOpen: boolean;
  /** #55: the toast after a followed session ended under you (leader
   *  timeout), or null. #1073: the same slot says a leader's reload resumed. */
  sessionEndNotice: string | null;
}

export const initialState: GrooveSyncState = {
  activeSessions: [],
  isFollowing: false,
  followingSession: null,
  showFollowerView: false,
  followingTarget: null,
  prevSong: null,
  leadingGroupId: null,
  leadId: null,
  leadSeen: false,
  keyChangeNotification: null,
  octaveChangeNotification: null,
  songChangeBanner: null,
  sessionRowsOpen: false,
  sessionEndNotice: null,
};

const AUTO_RETURN_MS = 5000;

const SESSION_END_NOTICE_MS = 5000;

// Side effects the context needs to execute after a state transition
export type SideEffect =
  | { type: 'JOIN_SESSION'; groupId: string; docId: string; userId: string; userName: string }
  | { type: 'LEAVE_SESSION'; groupId: string; docId: string; userId: string }
  | { type: 'SCHEDULE_CLEAR_NOTIFICATION'; field: 'keyChangeNotification' | 'octaveChangeNotification' | 'sessionEndNotice'; delayMs: number }
  | { type: 'SCHEDULE_AUTO_RETURN'; delayMs: number }
  | { type: 'CANCEL_AUTO_RETURN' };

export type GrooveSyncAction =
  /** `leaderOfflineNotice`: the toast to show if the followed session is gone
   *  from `sessions` — set by the context when that session's leader was
   *  already offline (#55), absent when it was live (Stop Sharing, or a
   *  follower ending a live session: silent, as before). */
  | { type: 'SESSIONS_UPDATED'; sessions: GrooveSyncSession[]; userId: string; leaderOfflineNotice?: string }
  /** #55: this client ended the followed session for everyone (End for
   *  everyone, or the leader-timeout end). Clears following with no LEAVE
   *  write, since the doc is gone. A no-op when no longer following, which is
   *  what keeps a second observer of the same end from toasting twice. */
  | { type: 'ENDED_FOR_EVERYONE'; notice: string | null }
  | { type: 'CLEAR_SESSION_END_NOTICE' }
  | { type: 'START_FOLLOWING'; session: GrooveSyncSession; userId: string; userName: string }
  | { type: 'STOP_FOLLOWING'; userId: string }
  | { type: 'HIDE_FOLLOWER_VIEW' }
  | { type: 'RETURN_TO_FOLLOWER_VIEW' }
  /** `leadId` (#1081): the id this Share writes into the doc. Without one, a
   *  Share on another device is not noticed. */
  | { type: 'STARTED_LEADING'; groupId: string; leadId?: string }
  | { type: 'STOPPED_LEADING' }
  /** #1073: after a reload, this device takes its own live session back up.
   *  `notice` says so, in the session-end toast's slot. A no-op for someone
   *  who is leading or following by then. `leadId`: the id the doc carries
   *  (#1081, the resume matched it). */
  | { type: 'RESUMED_LEADING'; groupId: string; notice: string; leadId?: string }
  | { type: 'CLEAR_FOLLOWING_FOR_LEAD'; userId: string }
  | { type: 'DISMISS_SONG_BANNER' }
  /** #179: the nav's session rows opened or closed. Open, the auto-return is
   *  held; closed with a song change still pending, its countdown starts
   *  then. Leave and Return clear the pending change, so nothing follows them. */
  | { type: 'SESSION_ROWS_OPENED' }
  | { type: 'SESSION_ROWS_CLOSED' }
  | { type: 'CLEAR_KEY_NOTIFICATION' }
  | { type: 'CLEAR_OCTAVE_NOTIFICATION' }
  | { type: 'RESET' };

export interface ReducerResult {
  state: GrooveSyncState;
  effects: SideEffect[];
}

export function grooveSyncReducer(state: GrooveSyncState, action: GrooveSyncAction): ReducerResult {
  switch (action.type) {
    case 'SESSIONS_UPDATED':
      return handleSessionsUpdate(state, action.sessions, action.userId, action.leaderOfflineNotice);

    case 'ENDED_FOR_EVERYONE': {
      if (!state.followingTarget) return { state, effects: [] };
      const effects: SideEffect[] = [{ type: 'CANCEL_AUTO_RETURN' }];
      if (action.notice) {
        effects.push({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: SESSION_END_NOTICE_MS });
      }
      return {
        state: {
          ...state,
          isFollowing: false,
          followingSession: null,
          showFollowerView: false,
          followingTarget: null,
          prevSong: null,
          songChangeBanner: null,
          sessionEndNotice: action.notice ?? state.sessionEndNotice,
        },
        effects,
      };
    }

    case 'CLEAR_SESSION_END_NOTICE':
      return { state: { ...state, sessionEndNotice: null }, effects: [] };

    case 'START_FOLLOWING': {
      // Multi-leader: follower writes target the doc the session was read
      // from, the leader's uid.
      const { docId } = action.session;
      return {
        state: {
          ...state,
          isFollowing: true,
          followingSession: action.session,
          showFollowerView: true,
          followingTarget: { groupId: action.session.groupId, leaderId: action.session.leaderId, docId },
          prevSong: action.session.currentSong,
        },
        // Following your own session from a second device (#1073): no entry
        // of its own. The doc keys participants by uid, so a join, heartbeat
        // or leave here would write, refresh or delete the LEADER's entry.
        effects: action.userId === action.session.leaderId ? [] : [
          { type: 'JOIN_SESSION', groupId: action.session.groupId, docId, userId: action.userId, userName: action.userName },
        ],
      };
    }

    case 'STOP_FOLLOWING': {
      const effects: SideEffect[] = [{ type: 'CANCEL_AUTO_RETURN' }];
      if (state.followingTarget && state.followingTarget.leaderId !== action.userId) {
        effects.push({ type: 'LEAVE_SESSION', groupId: state.followingTarget.groupId, docId: state.followingTarget.docId, userId: action.userId });
      }
      return {
        state: {
          ...state,
          isFollowing: false,
          followingSession: null,
          showFollowerView: false,
          followingTarget: null,
          prevSong: null,
          songChangeBanner: null,
        },
        effects,
      };
    }

    case 'HIDE_FOLLOWER_VIEW':
      return {
        state: { ...state, showFollowerView: false },
        effects: [],
      };

    case 'RETURN_TO_FOLLOWER_VIEW':
      return {
        state: { ...state, showFollowerView: true, songChangeBanner: null },
        effects: [{ type: 'CANCEL_AUTO_RETURN' }],
      };

    case 'STARTED_LEADING':
      return {
        state: { ...state, leadingGroupId: action.groupId, leadId: action.leadId ?? null, leadSeen: false },
        effects: [],
      };

    case 'STOPPED_LEADING':
      return {
        state: { ...state, leadingGroupId: null, leadId: null, leadSeen: false },
        effects: [],
      };

    case 'RESUMED_LEADING':
      if (state.leadingGroupId || state.followingTarget) return { state, effects: [] };
      return {
        state: {
          ...state,
          leadingGroupId: action.groupId,
          leadId: action.leadId ?? null,
          leadSeen: action.leadId !== undefined,
          sessionEndNotice: action.notice,
        },
        effects: [{ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: SESSION_END_NOTICE_MS }],
      };

    case 'CLEAR_FOLLOWING_FOR_LEAD': {
      const effects: SideEffect[] = [];
      if (state.followingTarget && state.followingTarget.leaderId !== action.userId) {
        effects.push({ type: 'LEAVE_SESSION', groupId: state.followingTarget.groupId, docId: state.followingTarget.docId, userId: action.userId });
      }
      return {
        state: {
          ...state,
          isFollowing: false,
          followingSession: null,
          showFollowerView: false,
          followingTarget: null,
          prevSong: null,
        },
        effects,
      };
    }

    case 'DISMISS_SONG_BANNER':
      return {
        state: { ...state, songChangeBanner: null },
        effects: [{ type: 'CANCEL_AUTO_RETURN' }],
      };

    case 'SESSION_ROWS_OPENED':
      if (state.sessionRowsOpen) return { state, effects: [] };
      return {
        state: { ...state, sessionRowsOpen: true },
        effects: state.songChangeBanner ? [{ type: 'CANCEL_AUTO_RETURN' }] : [],
      };

    case 'SESSION_ROWS_CLOSED': {
      if (!state.sessionRowsOpen) return { state, effects: [] };
      const pending = state.isFollowing && !state.showFollowerView && state.songChangeBanner !== null;
      return {
        state: { ...state, sessionRowsOpen: false },
        effects: pending ? [{ type: 'SCHEDULE_AUTO_RETURN', delayMs: AUTO_RETURN_MS }] : [],
      };
    }

    case 'CLEAR_KEY_NOTIFICATION':
      return { state: { ...state, keyChangeNotification: null }, effects: [] };

    case 'CLEAR_OCTAVE_NOTIFICATION':
      return { state: { ...state, octaveChangeNotification: null }, effects: [] };

    case 'RESET':
      return { state: initialState, effects: [] };

    default:
      return { state, effects: [] };
  }
}

function handleSessionsUpdate(
  state: GrooveSyncState,
  sessions: GrooveSyncSession[],
  userId: string,
  leaderOfflineNotice?: string,
): ReducerResult {
  let newState = { ...state, activeSessions: sessions };
  const effects: SideEffect[] = [];

  // Handle following state
  if (state.followingTarget) {
    const stillActive = sessions.find(
      (s) => s.groupId === state.followingTarget!.groupId && s.leaderId === state.followingTarget!.leaderId
    );

    if (!stillActive) {
      // Session ended
      newState = {
        ...newState,
        isFollowing: false,
        followingSession: null,
        showFollowerView: false,
        followingTarget: null,
        prevSong: null,
      };
      if (leaderOfflineNotice) {
        newState.sessionEndNotice = leaderOfflineNotice;
        effects.push({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'sessionEndNotice', delayMs: SESSION_END_NOTICE_MS });
      }
    } else {
      // Detect changes
      const changes = detectChanges(state.prevSong, stillActive.currentSong);

      if (changes.keyChanged) {
        newState.keyChangeNotification = keyChangeNoticeText(changes.keyChanged);
        effects.push({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'keyChangeNotification', delayMs: 3000 });
      }

      if (changes.octaveChanged !== undefined) {
        const label = changes.octaveChanged > 0 ? `+${changes.octaveChanged}` : `${changes.octaveChanged}`;
        newState.octaveChangeNotification = `Octave: ${label}`;
        effects.push({ type: 'SCHEDULE_CLEAR_NOTIFICATION', field: 'octaveChangeNotification', delayMs: 3000 });
      }

      // Song changed while follower is browsing freely
      if (changes.songChanged && !state.showFollowerView) {
        newState.songChangeBanner = {
          title: changes.songChanged,
          leaderName: stillActive.leaderName,
        };
        // Under the nav's open session rows the countdown waits (#179).
        if (!state.sessionRowsOpen) effects.push({ type: 'SCHEDULE_AUTO_RETURN', delayMs: AUTO_RETURN_MS });
      }

      newState.prevSong = stillActive.currentSong;
      newState.followingSession = stillActive;
    }
  }

  // Handle our own leading session disappearing. Multi-leader: another
  // leader's session in the same group is a normal concurrent session, not a
  // takeover — nobody can write OUR per-leader doc from another client, so
  // the old takeover-toast branch is gone. Leading only clears when our own
  // doc is gone (stale cleanup, or another member ended it).
  //
  // #1081: or when the doc is no longer this device's. The same account's
  // Share on another device replaces the doc under another lead id (or under
  // none, from an older build). Once this device has seen its own id on the
  // doc, another id means that, and it stops leading here, writing nothing:
  // the session is the other device's now, and this one may follow it. Before
  // it has seen its own id, a doc with another is the one its create is
  // about to replace, and is left be.
  if (state.leadingGroupId) {
    const mine = sessions.find(
      (s) => s.groupId === state.leadingGroupId && s.leaderId === userId
    );
    const replaced = !!mine && state.leadId !== null && state.leadSeen && mine.leadId !== state.leadId;
    if (!mine || replaced) {
      newState.leadingGroupId = null;
      newState.leadId = null;
      newState.leadSeen = false;
      // "You are leading again" is no longer true (#1081).
      if (newState.sessionEndNotice === LEADER_COPY.resumed) newState.sessionEndNotice = null;
    } else if (state.leadId !== null && mine.leadId === state.leadId) {
      newState.leadSeen = true;
    }
  }

  return { state: newState, effects };
}
