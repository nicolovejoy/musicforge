// The Groove Sync leader's one writer (#1073), wired to Firestore: the pure
// grooveSyncLeaderWriterLogic decides what to write; this decides when, and
// sends it with writeLeaderSession. Driven as that file's header requires: the
// state lives in a ref, outside React's render, and taking a write and
// dispatching `issued` for it is one synchronous step; after a failed create
// nothing is queued here (the next want retries).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { writeLeaderSession, type Playhead, type SharedSong } from '@/services/grooveSyncService';
import {
  LEADER_WRITE_WINDOW_MS,
  initialLeaderWriterState,
  leaderWriteTiming,
  leaderWriterReducer,
  nextLeaderWrite,
  type LeaderWriterAction,
  type LeaderWriterState,
} from '@/utils/grooveSyncLeaderWriterLogic';

export interface LeaderWriter {
  /** A new run, then the create, issued now; resolves or rejects with it.
   *  `leadId` (#1081) goes into the create, and into every recreate of the run. */
  start(groupId: string, song: SharedSong, leadId: string): Promise<void>;
  /** A new run on a doc that is already there (a leader's reload): `song` is
   *  what the doc holds, `leadId` the id it carries. Writes only a playhead
   *  clear; no create. */
  resume(groupId: string, song: SharedSong | null, leadId: string): void;
  /** What the leader's viewer shows now, page included. */
  want(song: SharedSong): void;
  /** The playhead for `forSong`, the song the viewer showed when it made it. */
  wantPlayhead(playhead: Playhead | null, forSong: SharedSong): void;
  /** Cancel the pending window and forget the run. Writes nothing. */
  stop(): void;
}

/** One object for the provider's life; nothing here re-renders. */
export function useLeaderWriter(
  leader: { uid: string; name: string } | null,
  isLeadingGroup: (groupId: string) => boolean,
  /** A resumed run's first write failed: the caller ends leading. */
  onResumeFailed: () => void,
): LeaderWriter {
  const leaderRef = useRef(leader);
  const isLeadingGroupRef = useRef(isLeadingGroup);
  const onResumeFailedRef = useRef(onResumeFailed);
  useLayoutEffect(() => {
    leaderRef.current = leader;
    isLeadingGroupRef.current = isLeadingGroup;
    onResumeFailedRef.current = onResumeFailed;
  });
  /** True from resume() until a write of that run succeeds. */
  const adoptedRef = useRef(false);

  const stateRef = useRef<LeaderWriterState>(initialLeaderWriterState);
  const groupIdRef = useRef<string | null>(null);
  /** The run's lead id (#1081): the same on a recreate as on the first create. */
  const leadIdRef = useRef<string | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushQueuedRef = useRef(false);

  const [writer] = useState<LeaderWriter>(() => {
    const dispatch = (action: LeaderWriterAction) => {
      stateRef.current = leaderWriterReducer(stateRef.current, action);
    };

    const clearTimer = () => {
      if (timerRef.current === null) return;
      clearTimeout(timerRef.current);
      timerRef.current = null;
    };

    /** Take the next write, record it as issued, send it. Null: nothing to send.
     *  Nothing goes once this client no longer leads the group, even before
     *  the context's effect has stopped the writer. */
    const send = (): Promise<void> | null => {
      const who = leaderRef.current;
      const groupId = groupIdRef.current;
      if (!who || !groupId || !isLeadingGroupRef.current(groupId)) return null;
      const next = nextLeaderWrite(stateRef.current);
      if (!next) return null;
      dispatch({ type: 'issued', issued: next });
      return writeLeaderSession(groupId, who.uid, who.name, next.write, leadIdRef.current).then(() => {
        if (stateRef.current.run === next.run) adoptedRef.current = false;
      }, (err: unknown) => {
        console.error('[GrooveSync] Leader write failed:', err);
        // A resumed run whose doc no write has reached yet: the doc may be
        // gone (ended while the leader was away, and the list came from the
        // cache). It is not created again; leading ends.
        if (adoptedRef.current && stateRef.current.run === next.run) {
          adoptedRef.current = false;
          dispatch({ type: 'stopped' });
          onResumeFailedRef.current();
          throw err;
        }
        dispatch({ type: 'failed', run: next.run, n: next.n });
        const state = stateRef.current;
        // The recreate: a failed song or update write left nothing known on
        // the doc. A failed create waits for the next want.
        if (
          next.write.kind !== 'create' &&
          state.written === null &&
          state.leading &&
          state.run === next.run &&
          isLeadingGroupRef.current(groupId)
        ) {
          queueFlush();
        }
        throw err;
      });
    };

    const flush = () => {
      clearTimer();
      send()?.catch(() => {});
    };

    const queueFlush = () => {
      if (flushQueuedRef.current) return;
      flushQueuedRef.current = true;
      void Promise.resolve().then(() => {
        flushQueuedRef.current = false;
        flush();
      });
    };

    /** After a change: a write that goes now, on a microtask; one that waits, in a window never re-armed. */
    const schedule = () => {
      const next = nextLeaderWrite(stateRef.current);
      if (!next) return;
      if (leaderWriteTiming(next.write) === 'now') queueFlush();
      else if (timerRef.current === null) timerRef.current = setTimeout(flush, LEADER_WRITE_WINDOW_MS);
    };

    return {
      start(groupId, song, leadId) {
        if (!leaderRef.current) return Promise.reject(new Error('Must be signed in to share'));
        clearTimer();
        adoptedRef.current = false;
        groupIdRef.current = groupId;
        leadIdRef.current = leadId;
        dispatch({ type: 'started' });
        dispatch({ type: 'wantSong', song });
        return send() ?? Promise.resolve();
      },
      resume(groupId, song, leadId) {
        clearTimer();
        adoptedRef.current = true;
        groupIdRef.current = groupId;
        leadIdRef.current = leadId;
        dispatch({ type: 'resumed', song });
        schedule();
      },
      want(song) {
        dispatch({ type: 'wantSong', song });
        schedule();
      },
      wantPlayhead(playhead, forSong) {
        dispatch({ type: 'wantPlayhead', forSong, playhead });
        schedule();
      },
      stop() {
        clearTimer();
        adoptedRef.current = false;
        dispatch({ type: 'stopped' });
      },
    };
  });

  // The provider unmounting ends the run: a pending window writes nothing.
  useEffect(() => () => { writer.stop(); }, [writer]);

  return writer;
}
