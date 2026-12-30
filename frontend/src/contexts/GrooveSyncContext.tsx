/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useUserProfile } from './UserProfileContext';
import { IS_E2E } from '@/e2e/seam';
import {
  subscribeToSessions,
  stopSharing as stopSharingService,
  endSessionForEveryone as endSessionForEveryoneService,
  endSessionIfLeaderTimedOut as endSessionIfLeaderTimedOutService,
  joinSession as joinSessionService,
  leaveSession as leaveSessionService,
  heartbeat as heartbeatService,
  readSessionFromServer,
  getSessionLiveness,
  sessionListContentEqual,
  type GrooveSyncSession,
  type SharedSong,
  type Participant,
  type Playhead,
} from '@/services/grooveSyncService';
import {
  grooveSyncReducer,
  initialState,
  type GrooveSyncState,
  type SideEffect,
  type SongChangeBanner,
} from './grooveSyncReducer';
import { sessionDocIdForLeader } from '@/utils/grooveSyncMultiLeader';
import { isUserHeldSong } from '@/utils/grooveSyncHelpers';
import {
  LIVENESS_CHECK_FRESH_MS,
  leaderTimeoutPhase,
  sessionLeaderLivenessAt,
  toastOnVanish,
} from '@/utils/grooveSyncSessionEndLogic';
import { FOLLOWER_COPY, LEADER_COPY } from '@/utils/grooveSyncFollowerCopy';
import { RESUME_RETRY_MS, RESUME_WAIT_MS, confirmResume, leaderResumeDecision, newLeadId, readLeadingMarker, writeLeadingMarker } from '@/utils/grooveSyncLeaderResumeLogic';
import { sendTelemetry } from '@/services/usageBeacon';
import { useLeaderWriter } from './useLeaderWriter';

export type { SongChangeBanner };

const HEARTBEAT_INTERVAL_MS = 60_000;
// How often a follower checks the followed leader's liveness for the
// leader-timeout end (#55). Same cadence as the follower view's
// "Leader offline" check, so the end lands 300 to 310 s after the last signal.
const LEADER_TIMEOUT_CHECK_MS = 10_000;

interface GrooveSyncContextType {
  // Active sessions in user's groups
  activeSessions: GrooveSyncSession[];

  // Current following state
  isFollowing: boolean;
  followingSession: GrooveSyncSession | null;

  // Follower view visibility (decoupled from isFollowing)
  showFollowerView: boolean;
  hideFollowerView: () => void;
  returnToFollowerView: () => void;

  // Leader state
  isLeading: boolean;
  leadingGroupId: string | null;

  // Participants
  participants: Participant[];

  // Change notifications
  keyChangeNotification: string | null;
  octaveChangeNotification: string | null;
  songChangeBanner: SongChangeBanner | null;

  // Actions
  startFollowing: (session: GrooveSyncSession) => void;
  stopFollowing: () => void;
  /** What the leader shows now, page included: the whole song state. Coalesced; only a new session's create is awaited.
   *  Not leading `groupId`, it starts a session, unless `startIfNotLeading` is false: then it does nothing.
   *  A viewer's automatic share passes false; only a person's Share starts a session (#1073). */
  shareSong: (groupId: string, song: SharedSong, options?: { startIfNotLeading?: boolean }) => Promise<void>;
  stopSharing: () => Promise<void>;
  endStaleSession: () => Promise<void>;
  /** #55: a follower ends the followed session for everyone, leader included. */
  endForEveryone: () => Promise<void>;
  /** #55: the toast after a followed session ended under you, or null. */
  sessionEndNotice: string | null;
  /** #186 A4: leader broadcasts a derivable playhead (or null to clear) for
   *  `forSong`, the song the viewer showed when it made it (#1073).
   *  No-op when not leading. Identity-stable so leader effects can depend on it. */
  updatePlayhead: (playhead: Playhead | null, forSong: SharedSong) => void;
  dismissSongChangeBanner: () => void;
  /** #179: the nav's session rows opened or closed. Open, the auto-return to
   *  the follower view waits; see SESSION_ROWS_CLOSED in the reducer. */
  setSessionRowsOpen: (open: boolean) => void;

  // Get session for a specific group (if any)
  getSessionForGroup: (groupId: string) => GrooveSyncSession | null;

  // Check if there's any joinable session
  hasJoinableSession: boolean;
}

// Exported for the e2e follower harness (src/e2e/GrooveSyncFollowerHarness.tsx), which hands the real follower
// view a session with no Firestore. Everything else reads it through useGrooveSync.
export const GrooveSyncContext = createContext<GrooveSyncContextType | null>(null);

export function GrooveSyncProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { profile } = useUserProfile();
  const [state, setState] = useState<GrooveSyncState>(initialState);

  // Auto-return timer ref
  const autoReturnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // #55: the session-end notice's clear timer.
  const sessionEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable ref for dispatchAction so executeSideEffects can call it without circular deps
  const dispatchRef = useRef<(action: Parameters<typeof grooveSyncReducer>[1]) => void>(() => {});

  // Execute side effects produced by the reducer
  const executeSideEffects = useCallback((effects: SideEffect[]) => {
    for (const effect of effects) {
      switch (effect.type) {
        case 'JOIN_SESSION':
          joinSessionService(effect.groupId, effect.docId, effect.userId, effect.userName).catch((err) => {
            console.error('[GrooveSync] Failed to join session:', err);
          });
          break;

        case 'LEAVE_SESSION':
          leaveSessionService(effect.groupId, effect.docId, effect.userId).catch((err) => {
            console.error('[GrooveSync] Failed to leave session:', err);
          });
          break;

        case 'SCHEDULE_CLEAR_NOTIFICATION': {
          // A second session-end notice restarts the clock rather than being
          // cleared early by the first notice's timer.
          if (effect.field === 'sessionEndNotice' && sessionEndTimerRef.current) {
            clearTimeout(sessionEndTimerRef.current);
          }
          const timer = setTimeout(() => {
            if (effect.field === 'keyChangeNotification') {
              dispatchRef.current({ type: 'CLEAR_KEY_NOTIFICATION' });
            } else if (effect.field === 'octaveChangeNotification') {
              dispatchRef.current({ type: 'CLEAR_OCTAVE_NOTIFICATION' });
            } else if (effect.field === 'sessionEndNotice') {
              dispatchRef.current({ type: 'CLEAR_SESSION_END_NOTICE' });
            }
          }, effect.delayMs);
          if (effect.field === 'sessionEndNotice') sessionEndTimerRef.current = timer;
          break;
        }

        case 'SCHEDULE_AUTO_RETURN':
          if (autoReturnTimerRef.current) clearTimeout(autoReturnTimerRef.current);
          autoReturnTimerRef.current = setTimeout(() => {
            dispatchRef.current({ type: 'RETURN_TO_FOLLOWER_VIEW' });
          }, effect.delayMs);
          break;

        case 'CANCEL_AUTO_RETURN':
          if (autoReturnTimerRef.current) {
            clearTimeout(autoReturnTimerRef.current);
            autoReturnTimerRef.current = null;
          }
          break;
      }
    }
  }, [autoReturnTimerRef]);

  // Latest reducer state, updated synchronously at dispatch time so rapid
  // successive dispatches (e.g. per-group subscription callbacks in one tick)
  // each see the previous dispatch's result before React re-renders.
  const stateRef = useRef<GrooveSyncState>(initialState);
  // Reducer side effects awaiting execution after the state commit.
  const pendingEffectsRef = useRef<SideEffect[]>([]);
  const [effectsTick, setEffectsTick] = useState(0);

  // Dispatch an action through the reducer and queue its side effects.
  // The reducer runs OUTSIDE the setState updater: updaters must be pure
  // (StrictMode double-invokes them, and React may re-invoke them in prod),
  // and executing effects there ran each side effect twice — e.g. every
  // follower join wrote to Firestore twice (#229). Effects are drained in a
  // useEffect after the commit, exactly once per dispatched action.
  const dispatchAction = useCallback((action: Parameters<typeof grooveSyncReducer>[1]) => {
    const { state: newState, effects } = grooveSyncReducer(stateRef.current, action);
    stateRef.current = newState;
    setState(newState);
    if (effects.length > 0) {
      pendingEffectsRef.current.push(...effects);
      setEffectsTick((t) => t + 1);
    }
  }, []);

  // Drain queued side effects after state commits
  useEffect(() => {
    if (pendingEffectsRef.current.length === 0) return;
    const effects = pendingEffectsRef.current;
    pendingEffectsRef.current = [];
    executeSideEffects(effects);
  }, [effectsTick, executeSideEffects]);

  // Keep dispatchRef in sync
  useEffect(() => {
    dispatchRef.current = dispatchAction;
  }, [dispatchAction]);

  // #1073: every leader write to the session doc goes through this one writer
  // (the heartbeat aside, which writes only liveness fields).
  const writer = useLeaderWriter(
    user && profile ? { uid: user.uid, name: profile.displayName } : null,
    (groupId) => stateRef.current.leadingGroupId === groupId,
    () => {
      // Cleared here too: resume and this failure can land in one render, and
      // the effect below never sees leading in between.
      writeLeadingMarker(null);
      dispatchAction({ type: 'STOPPED_LEADING' });
    },
  );

  // Leading ended (Stop Sharing, this client's doc vanished, or another
  // device on the account replaced it by its Share, #1081, and the reducer
  // cleared it), or never started: the writer stops, writing nothing. Checked again on
  // the ref, so a share that started leading again before this effect ran is
  // not stopped. Ended, not "never started": then this device's marker goes
  // too, so a reload does not resume a session that is over. A fresh load
  // starts at null with the marker still there, which is the resume case.
  const wasLeadingRef = useRef(false);
  useEffect(() => {
    if (state.leadingGroupId === null && stateRef.current.leadingGroupId === null) {
      writer.stop();
      if (wasLeadingRef.current) writeLeadingMarker(null);
    }
    wasLeadingRef.current = stateRef.current.leadingGroupId !== null;
  }, [state.leadingGroupId, writer]);

  // Goes up each time leading starts, so a Stop Sharing whose delete resolves
  // after a new Share ends only the session it stopped (#1073).
  const leadEpochRef = useRef(0);

  // A leader's reload resumes (#1073): once per page load, see
  // leaderResumeDecision and confirmResume. `since` is when the list was
  // first asked for. Leading or following by then settles it: the person
  // chose. The list only says when to ask (#1081): it may come from the local
  // cache, so the doc is read from the server (one read at a time,
  // `checking`) and the resume is decided on that. A read that fails
  // (offline) decides nothing; it is asked again after RESUME_RETRY_MS, since
  // a server list equal to the cached one is never delivered again, and the
  // wait's deadline ends it all, writing nothing.
  const resumeRef = useRef<{
    pending: boolean;
    since: number | null;
    checking: boolean;
    retry: ReturnType<typeof setTimeout> | null;
  }>({ pending: true, since: null, checking: false, retry: null });
  const resumeLeading = useCallback((sessions: GrooveSyncSession[], uid: string): void => {
    const resume = resumeRef.current;
    if (!resume.pending || resume.checking) return;
    const current = stateRef.current;
    if (current.leadingGroupId) {
      resume.pending = false;
      return;
    }
    const marker = current.followingTarget ? null : readLeadingMarker();
    const decision = leaderResumeDecision({
      marker,
      uid,
      sessions,
      sinceSubscribedMs: Date.now() - (resume.since ?? Date.now()),
    });
    if (decision.kind === 'wait') return;
    if (decision.kind === 'drop' || !marker) {
      resume.pending = false;
      writeLeadingMarker(null);
      return;
    }
    resume.checking = true;
    readSessionFromServer(decision.groupId, uid).then((server) => {
      resume.checking = false;
      if (!resume.pending) return;
      const now = stateRef.current;
      if (now.leadingGroupId || now.followingTarget) {
        resume.pending = false;
        return;
      }
      const confirmed = confirmResume({ marker, server, sessions: lastSessionsRef.current ?? [] });
      if (confirmed.kind === 'wait') return;
      resume.pending = false;
      if (confirmed.kind === 'drop') {
        writeLeadingMarker(null);
        return;
      }
      const { groupId, currentSong } = confirmed.session;
      // The doc's lead id on the server, equal to the marker's (#1081).
      const { leadId } = confirmed;
      leadEpochRef.current += 1;
      dispatchAction({ type: 'RESUMED_LEADING', groupId, notice: LEADER_COPY.resumed, leadId });
      writeLeadingMarker({ uid, groupId, at: Date.now(), leadId });
      writer.resume(groupId, currentSong, leadId);
      console.log('🎵 Leading again after a reload, in group:', groupId);
    }, (err: unknown) => {
      resume.checking = false;
      console.warn('[GrooveSync] Could not read the session from the server to resume; will ask again:', err);
      if (!resume.pending || resume.retry !== null) return;
      resume.retry = setTimeout(() => {
        resume.retry = null;
        resumeLeadingRef.current(lastSessionsRef.current ?? [], uid);
      }, RESUME_RETRY_MS);
    });
  }, [dispatchAction, writer]);
  // The retry calls the latest resumeLeading.
  const resumeLeadingRef = useRef(resumeLeading);
  useEffect(() => { resumeLeadingRef.current = resumeLeading; }, [resumeLeading]);

  // The wait for a resume ends here, whatever the list or the server said
  // (#1081): a device that only ever sees its cache gives up and writes nothing.
  const giveUpResume = useCallback(() => {
    const resume = resumeRef.current;
    if (resume.retry !== null) {
      clearTimeout(resume.retry);
      resume.retry = null;
    }
    if (!resume.pending) return;
    resume.pending = false;
    if (!stateRef.current.leadingGroupId) writeLeadingMarker(null);
  }, []);
  useEffect(() => () => {
    const { retry } = resumeRef.current;
    if (retry !== null) clearTimeout(retry);
  }, []);

  // Get user's group IDs from profile — stabilize reference so the subscription
  // effect doesn't re-run on every profile update (which causes a re-subscription
  // race: each group's onSnapshot fires independently, and intermediate dispatches
  // with partial session lists can corrupt leadingGroupId).
  // We derive a stable key from the sorted IDs and only rebuild the array when
  // the key changes, preventing unnecessary re-subscriptions.
  const rawGroupIds = profile?.groups;
  const userGroupIdsKey = (rawGroupIds ?? []).slice().sort().join(',');
  const userGroupIds = useMemo(
    () => rawGroupIds ?? [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userGroupIdsKey],
  );

  // Latest list dispatched: a delivery with the same content (an empty
  // group's first snapshot) is not dispatched again.
  const lastSessionsRef = useRef<GrooveSyncSession[] | undefined>(undefined);
  // #55: the followed leader's latest liveness this client has seen. Kept
  // here because the liveness registry drops a doc's entry the moment the doc
  // is gone, and that is exactly when it is needed: a followed session that
  // vanishes while its leader was already offline ended on a leader timeout
  // (another follower's end, or the stale cleanup), and gets the toast.
  // `followedCheckedAtRef` is when (this client's clock) that value was last
  // known current: a look older than LIVENESS_CHECK_FRESH_MS (a device that
  // slept) says nothing, and a vanish then closes silently (toastOnVanish).
  const followedLivenessAtRef = useRef<Date | null>(null);
  const followedCheckedAtRef = useRef<number | null>(null);

  // Subscribe to sessions in all user's groups
  useEffect(() => {
    if (!user || IS_E2E || userGroupIds.length === 0) {
      lastSessionsRef.current = undefined;
      dispatchAction({ type: 'RESET' });
      return;
    }

    console.log('🎵 Subscribing to Groove Sync sessions for groups:', userGroupIds);
    resumeRef.current.since ??= Date.now();
    // The wait for a marked session ends by itself, list delivery or not, so
    // a marker left pending is never matched to a session started later.
    const resumeDeadline = resumeRef.current.pending
      ? setTimeout(giveUpResume, RESUME_WAIT_MS + 1)
      : null;
    const unsubscribe = subscribeToSessions(userGroupIds, (sessions) => {
      const target = stateRef.current.followingTarget;
      let leaderOfflineNotice: string | undefined;
      if (target) {
        const followed = sessions.find((s) => s.groupId === target.groupId && s.leaderId === target.leaderId);
        if (followed) {
          followedLivenessAtRef.current = sessionLeaderLivenessAt(followed, getSessionLiveness(followed.groupId, followed.leaderId));
          followedCheckedAtRef.current = Date.now();
        } else if (toastOnVanish(followedLivenessAtRef.current, followedCheckedAtRef.current)) {
          leaderOfflineNotice = FOLLOWER_COPY.endedLeaderOffline;
        }
      }
      if (!sessionListContentEqual(lastSessionsRef.current, sessions)) {
        lastSessionsRef.current = sessions;
        dispatchAction({ type: 'SESSIONS_UPDATED', sessions, userId: user.uid, leaderOfflineNotice });
      }
      resumeLeading(sessions, user.uid);
    }, user.uid, (groupId, leadId) => {
      // This device leads the doc: the group, and its lead id (#1081).
      const s = stateRef.current;
      return s.leadingGroupId === groupId && (s.leadId === null || s.leadId === leadId);
    });

    return () => {
      if (resumeDeadline !== null) clearTimeout(resumeDeadline);
      lastSessionsRef.current = undefined;
      unsubscribe();
    };
  }, [user, userGroupIds, dispatchAction, resumeLeading, giveUpResume]);

  // Heartbeat interval: keep participant status fresh while leading or following
  useEffect(() => {
    if ((!state.isFollowing && !state.leadingGroupId) || !user || !profile) return;

    // Leader heartbeats count as session liveness (#229); follower heartbeats
    // must never refresh lastActivityAt. Role is known here — don't read the doc.
    const isLeading = !state.isFollowing;
    // Multi-leader: a leader's session doc is its own uid; a follower writes
    // to the doc it followed. The reducer sets the target with isFollowing, so
    // a follower with no target has no session, and nothing to write to.
    const groupId = isLeading ? state.leadingGroupId : state.followingTarget?.groupId;
    const docId = isLeading ? sessionDocIdForLeader(user.uid) : state.followingTarget?.docId;
    if (!groupId || !docId) return;
    // Following your own session from a second device: no heartbeat, it
    // would count as the leader's (see START_FOLLOWING in the reducer).
    if (!isLeading && state.followingTarget?.leaderId === user.uid) return;
    const userName = profile.displayName;

    const interval = setInterval(() => {
      if (isLeading) {
        // Leading here ended before this effect's cleanup ran (#1081: another
        // device's Share replaced the doc): nothing is written.
        const { leadingGroupId, leadId } = stateRef.current;
        if (leadingGroupId !== groupId) return;
        // The marker says when this device last led (see leaderResumeDecision).
        if (leadId) writeLeadingMarker({ uid: user.uid, groupId, at: Date.now(), leadId });
      }
      heartbeatService(groupId, docId, user.uid, userName, isLeading).catch((err) => {
        console.error('[GrooveSync] Heartbeat failed:', err);
      });
    }, HEARTBEAT_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [state.isFollowing, state.leadingGroupId, state.followingTarget?.groupId, state.followingTarget?.docId, state.followingTarget?.leaderId, user, profile]);

  // Leader-timeout end (#55): while following, a follower that sees the
  // leader silent past LEADER_AUTO_END_MS proposes the end, and
  // endSessionIfLeaderTimedOut decides it on the server's copy of the doc in
  // server time, so a follower that slept, went offline or has a wrong clock
  // never ends a live session. A tick that comes long after the last one (the
  // device slept, timers froze) concludes nothing: the registry is as old as
  // the sleep, so it waits a tick for fresh snapshots. If the end lands, this
  // client's own delete may come back as the session vanishing before the
  // promise resolves: the reducer shows the toast there, and the dispatch
  // below is then a no-op, so it is one toast either way. Two followers both
  // ending it is harmless: the second finds the doc gone.
  const followingTarget = state.followingTarget;
  useEffect(() => {
    if (!followingTarget || !user) return;
    // Following your own session: the check measures the leader's silence
    // against this follower's own heartbeat, and here they are one entry.
    if (followingTarget.leaderId === user.uid) return;
    const uid = user.uid;
    let lastTickAt = Date.now();
    let inFlight = false;
    const check = () => {
      const now = Date.now();
      const woke = now - lastTickAt > LIVENESS_CHECK_FRESH_MS;
      lastTickAt = now;
      const current = stateRef.current;
      const session = current.followingSession;
      if (woke || inFlight || current.followingTarget !== followingTarget || !session) return;
      const livenessAt = sessionLeaderLivenessAt(session, getSessionLiveness(session.groupId, session.leaderId));
      followedLivenessAtRef.current = livenessAt;
      followedCheckedAtRef.current = now;
      if (leaderTimeoutPhase(livenessAt, now) !== 'ended') return;
      inFlight = true;
      endSessionIfLeaderTimedOutService(followingTarget.groupId, followingTarget.docId, followingTarget.leaderId, uid)
        .then((result) => {
          if (result.kind === 'alive') {
            followedLivenessAtRef.current = result.livenessAt;
            followedCheckedAtRef.current = Date.now();
            return;
          }
          dispatchAction({ type: 'ENDED_FOR_EVERYONE', notice: FOLLOWER_COPY.endedLeaderOffline });
        })
        .catch((err) => {
          console.error('[GrooveSync] Leader-timeout end failed; will retry:', err);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    const interval = setInterval(check, LEADER_TIMEOUT_CHECK_MS);
    return () => clearInterval(interval);
  }, [followingTarget, user, dispatchAction]);

  // --- Action callbacks (thin wrappers around dispatch + service calls) ---

  const startFollowing = useCallback((session: GrooveSyncSession) => {
    if (!user || !profile) return;
    console.log('🎵 Starting to follow:', session.leaderName);
    followedLivenessAtRef.current = sessionLeaderLivenessAt(session, getSessionLiveness(session.groupId, session.leaderId));
    followedCheckedAtRef.current = Date.now();
    dispatchAction({
      type: 'START_FOLLOWING',
      session,
      userId: user.uid,
      userName: profile.displayName,
    });
    sendTelemetry('groove_follow', { groupId: session.groupId, leaderId: session.leaderId });
  }, [user, profile, dispatchAction]);

  const stopFollowing = useCallback(() => {
    if (!user) return;
    console.log('🎵 Stopped following');
    dispatchAction({ type: 'STOP_FOLLOWING', userId: user.uid });
  }, [user, dispatchAction]);

  const hideFollowerView = useCallback(() => {
    dispatchAction({ type: 'HIDE_FOLLOWER_VIEW' });
  }, [dispatchAction]);

  const returnToFollowerView = useCallback(() => {
    // #830: focus must not sit on a control the follower view is about to hide.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    dispatchAction({ type: 'RETURN_TO_FOLLOWER_VIEW' });
  }, [dispatchAction]);

  // Share a song with a group: become leader, or, already leading it, say
  // what the leader shows now. Leading state is read from the ref, so two
  // shares in one tick both see the first one's STARTED_LEADING.
  // The automatic share (a viewer's effect) passes startIfNotLeading: false,
  // so a share from a render before leading ended (Stop Sharing, or the doc
  // gone) does nothing; only a person's Share starts a session (#1073).
  const shareSong = useCallback(async (
    groupId: string,
    song: SharedSong,
    { startIfNotLeading = true }: { startIfNotLeading?: boolean } = {},
  ) => {
    const current = stateRef.current;
    if (current.leadingGroupId !== groupId && !startIfNotLeading) return;
    if (!user || !profile) {
      throw new Error('Must be signed in to share');
    }

    if (current.leadingGroupId === groupId) {
      writer.want(song);
      return;
    }

    // Clear following state if we were following
    if (current.followingTarget) {
      dispatchAction({ type: 'CLEAR_FOLLOWING_FOR_LEAD', userId: user.uid });
    }

    // Set leading state BEFORE the Firestore write. The write triggers onSnapshot
    // which dispatches SESSIONS_UPDATED — if leadingGroupId isn't set yet, the
    // reducer's "session disappeared" check could clear it before we get here.
    // The lead id (#1081) names this Share's session: written into the doc at
    // create and kept in the marker, so a reload resumes only this session.
    const leadId = newLeadId();
    leadEpochRef.current += 1;
    dispatchAction({ type: 'STARTED_LEADING', groupId, leadId });
    // This device leads now: a reload resumes it (cleared when leading ends).
    writeLeadingMarker({ uid: user.uid, groupId, at: Date.now(), leadId });
    await writer.start(groupId, song, leadId);
    console.log('🎵 Now leading session in group:', groupId);
    // New session only. The early-return branch above (leadingGroupId ===
    // groupId) is the song-change path and deliberately does not fire.
    // Telemetry never gets a user-held chart's title (#683).
    sendTelemetry('groove_lead', {
      groupId,
      leaderId: user.uid,
      ...(isUserHeldSong(song) ? {} : { songTitle: song.title }),
    });
  }, [user, profile, dispatchAction, writer]);

  // Stop sharing (end session). The writer stops first, so a pending window
  // cannot write after the delete. A delete that fails still stops leading,
  // as the person asked: the Stop Sharing buttons do not handle the error, and
  // before #1073 Firestore's local removal already cleared leading through
  // the vanish. A doc left behind ends on the leader timeout (#55). The delete
  // may resolve late (offline, it waits for the network) after the local
  // removal cleared leading and the person shared again: that new session is
  // not this stop's to end. Leading is read from the ref, not the render
  // (#1081): between the dispatch that ends leading here (another device's
  // Share replaced the doc) and the next render, a tap on Stop Sharing would
  // otherwise delete the other device's session.
  const stopSharing = useCallback(async () => {
    const groupId = stateRef.current.leadingGroupId;
    if (!groupId || !user) return;
    const epoch = leadEpochRef.current;
    writer.stop();
    try {
      await stopSharingService(groupId, user.uid);
      console.log('🎵 Stopped leading session');
    } finally {
      if (leadEpochRef.current === epoch) dispatchAction({ type: 'STOPPED_LEADING' });
    }
  }, [user, dispatchAction, writer]);

  // End the followed session for everyone (#55): End for everyone, and the
  // stale leader's End Session. This follower leaves first (no toast, it
  // chose this), then deletes: Firestore reports the local removal before the
  // delete resolves, and following must already be cleared by then or that
  // vanish would read as a leader-timeout end. A failed delete still leaves
  // this follower out, so it removes its own entry as a plain leave would.
  const endForEveryone = useCallback(async () => {
    const target = state.followingTarget;
    if (!target || !user) return;
    dispatchAction({ type: 'ENDED_FOR_EVERYONE', notice: null });
    try {
      await endSessionForEveryoneService(target.groupId, target.docId);
      console.log('🎵 Ended session for everyone in group:', target.groupId);
    } catch (err) {
      console.error('[GrooveSync] Failed to end the session for everyone:', err);
      if (target.leaderId === user.uid) return;
      leaveSessionService(target.groupId, target.docId, user.uid).catch((leaveErr) => {
        console.error('[GrooveSync] Failed to leave session:', leaveErr);
      });
    }
  }, [state.followingTarget, user, dispatchAction]);
  const endStaleSession = endForEveryone;

  // Broadcast the leader's playhead (#186 A4) for the song it was made for.
  // Identity-stable, so leader effects that depend on it never re-subscribe;
  // the caller (BarstockViewer) calls it on trigger events only, never per beat.
  const updatePlayhead = useCallback((playhead: Playhead | null, forSong: SharedSong) => {
    if (!stateRef.current.leadingGroupId) return;
    writer.wantPlayhead(playhead, forSong);
  }, [writer]);

  const dismissSongChangeBanner = useCallback(() => {
    dispatchAction({ type: 'DISMISS_SONG_BANNER' });
  }, [dispatchAction]);

  const setSessionRowsOpen = useCallback((open: boolean) => {
    dispatchAction({ type: open ? 'SESSION_ROWS_OPENED' : 'SESSION_ROWS_CLOSED' });
  }, [dispatchAction]);

  const getSessionForGroup = useCallback(
    (groupId: string): GrooveSyncSession | null => {
      return state.activeSessions.find((s) => s.groupId === groupId) ?? null;
    },
    [state.activeSessions]
  );

  const hasJoinableSession = state.activeSessions.length > 0;
  const isLeading = state.leadingGroupId !== null;

  const participants = useMemo(() => {
    if (!state.followingSession) return [];
    return Object.values(state.followingSession.participants);
  }, [state.followingSession]);

  const value = useMemo(() => ({
    activeSessions: state.activeSessions,
    isFollowing: state.isFollowing,
    followingSession: state.followingSession,
    showFollowerView: state.showFollowerView,
    hideFollowerView,
    returnToFollowerView,
    isLeading,
    leadingGroupId: state.leadingGroupId,
    participants,
    keyChangeNotification: state.keyChangeNotification,
    octaveChangeNotification: state.octaveChangeNotification,
    songChangeBanner: state.songChangeBanner,
    startFollowing,
    stopFollowing,
    shareSong,
    stopSharing,
    endStaleSession,
    endForEveryone,
    sessionEndNotice: state.sessionEndNotice,
    updatePlayhead,
    dismissSongChangeBanner,
    setSessionRowsOpen,
    getSessionForGroup,
    hasJoinableSession,
  }), [
    state.activeSessions,
    state.isFollowing,
    state.followingSession,
    state.showFollowerView,
    hideFollowerView,
    returnToFollowerView,
    isLeading,
    state.leadingGroupId,
    participants,
    state.keyChangeNotification,
    state.octaveChangeNotification,
    state.songChangeBanner,
    startFollowing,
    stopFollowing,
    shareSong,
    stopSharing,
    endStaleSession,
    endForEveryone,
    state.sessionEndNotice,
    updatePlayhead,
    dismissSongChangeBanner,
    setSessionRowsOpen,
    getSessionForGroup,
    hasJoinableSession,
  ]);

  return (
    <GrooveSyncContext.Provider value={value}>
      {children}
    </GrooveSyncContext.Provider>
  );
}

export function useGrooveSync() {
  const context = useContext(GrooveSyncContext);
  if (!context) {
    throw new Error('useGrooveSync must be used within a GrooveSyncProvider');
  }
  return context;
}
