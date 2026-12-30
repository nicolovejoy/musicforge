// The device library loop:
// while this user's score mirror is up (the render switch is on), make its `rel:`
// scores equal the catalog owner's hosted rows. A thin shell over runLibraryPass.
//
// A pass runs only on the server's catalog (`status === 'live'`) with at least one
// library row and an Include version: a list that is empty, cached or still
// loading never drops a score. One pass at a time; inputs that change during a
// pass start one more when it ends, from the latest values. One attempt per row
// list, Include version and mirror, failed or not, except across an off period
// (below). A new uid or mirror aborts the running pass, which then writes and logs
// nothing.
//
// `enabled` is the remote off switch. While it is false no pass runs; turning it off
// aborts the running pass the same way (nothing more written or logged) and forgets
// the last attempt, failed or finished. Turning it on therefore always runs one pass
// from the latest rows, even for the same inputs; a pass that finds nothing to fetch
// writes and logs nothing. Off never deletes a `rel:` score. While off, `lastFetch`
// reads null (no updates badge); the held value reads again on.
//
// After each Core pass that resolves, the loop runs a form pass: it fetches the form
// file of every library Core the device lacks, so the chords view draws offline. A
// form pass never fails a Core pass and is never an attempt of its own; it stops
// before its next slice of 50 when the inputs have moved on, so it delays the next
// Core pass by at most one slice. A Core pass that throws runs no form pass.
//
// After a Core pass that resolved (and its form pass), the loop runs the held copy
// refresh (docs/superpowers/specs/2026-12-29-held-copy-refresh-design.md) when the
// caller hands it `heldCopies` with everything on: an unchanged Drive copy of a
// library chart that is no longer the catalog's is rewritten in place from the
// `rel:` score. It is no part of the Core pass and never an attempt of one. One
// refresh per settled Core pass, Drive listing, store and completed mirror sync, so
// it also runs when Drive lists, or the sync catches up, after the Core pass; a
// failed write waits for the next of those and is never retried by itself. Each
// refresh that finishes sends one `held_copy_refresh` beacon, counts only, also when
// it wrote nothing (heldCopyRefreshFields says which passes send none). It runs
// only after this session's Drive listing, never on the kept one. That listing can
// still be old in a tab left open, so the refresh reads each file again before its
// write and leaves one that changed; a pass Drive throttles stops there, and the
// next of those tries again.

import { useEffect, useRef, useState } from 'react';
import type { ChartProviders } from '@/components/setlistPrefetch';
import { useAuth } from '@/contexts/AuthContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { fetchCore, fetchForm, fetchIncludeZip } from '@/services/deviceLibraryFetch';
import type { StoredChart } from '@/storage/driveTypes';
import type { ScoreMirror } from '@/storage/scoreMirror';
import type { SongSummary } from '@/types/catalog';
import { trackHeldCopyRefresh, trackLibraryFill, trackLibrarySkipped } from '@/services/telemetry';
import {
  formPassLine, libraryIncludeVersionOf, libraryPassEvent, libraryPassLine, libraryRowsOf, librarySkipEvent, localStorageMissingMemory, type LibraryPassResult, type LibraryRow,
} from '@/utils/deviceLibraryLogic';
import { LibraryPassAborted, runFormPass, runLibraryPass } from '@/utils/deviceLibraryPass';
import { NO_OPEN_CHARTS, heldCopyRefreshFields, heldCopyRefreshLine, type OpenCharts } from '@/utils/heldCopyRefreshLogic';
import { runHeldCopyRefresh, type HeldCopyStore } from '@/utils/heldCopyRefreshPass';
import type { CatalogStatus } from './catalogStatusLogic';

export interface DeviceLibraryState {
  /** The last pass that fetched at least one Core, with a number that goes up by one each time. Null before the first, and while the device library is off. */
  lastFetch: { seq: number; result: LibraryPassResult } | null;
}

function logLine(line: () => string | null): void {
  try {
    const text = line();
    if (text !== null) console.info(text);
  } catch { /* a crumb never breaks the app */ }
}

/** The same facts as the console line, to the usage beacon. A failure here is never the app's. */
function beacon(send: () => void): void {
  try {
    send();
  } catch { /* a crumb never breaks the app */ }
}

const skippedLine = (err: unknown) => `[library] skipped: ${err instanceof Error ? err.message : String(err)}`;
const heldSkippedLine = (err: unknown) => `[held] skipped: ${err instanceof Error ? err.message : String(err)}`;

/** What the held copy refresh needs from the caller; the device library's own switch is `enabled`. */
export interface HeldCopiesInput {
  /** Render on device is on for this account. */
  renderOnDevice: boolean;
  /** `catalogMeta/switches`, `heldCopyRefresh`. */
  switchOn: boolean;
  /** The connected Drive store, or null. */
  store: HeldCopyStore | null;
  /** This session's Drive listing for that store, or null before it. */
  listed: readonly StoredChart[] | null;
  /** Completed mirror syncs: a refresh that found the device behind Drive plans again after the next. */
  syncCount: number;
  /** The charts on screen, read when the refresh plans and before each write. */
  open: () => OpenCharts;
  /** Called after a refresh that wrote at least one chart: the caller re-lists Drive, so the shelf shows the new versions. */
  onRefreshed: () => void;
}

interface Attempt { mirror: ScoreMirror; hostedRows: readonly SongSummary[]; includeVersion: string; settled: boolean }
const reportSkip = (err: unknown) => beacon(() => trackLibrarySkipped(librarySkipEvent(err)));

export function useDeviceLibrary(input: {
  hostedRows: readonly SongSummary[];
  providers: ChartProviders | undefined;
  status: CatalogStatus;
  enabled: boolean;
  heldCopies?: HeldCopiesInput;
}): DeviceLibraryState {
  const { hostedRows, providers, status, enabled, heldCopies } = input;
  const heldRender = heldCopies?.renderOnDevice ?? false;
  const heldSwitch = heldCopies?.switchOn ?? false;
  const heldStore = heldCopies?.store ?? null;
  const heldListed = heldCopies?.listed ?? null;
  const heldSyncCount = heldCopies?.syncCount ?? 0;
  // Read when a refresh runs, never a reason to run one.
  const heldCallbacks = useRef({ open: heldCopies?.open, onRefreshed: heldCopies?.onRefreshed });
  useEffect(() => {
    heldCallbacks.current = { open: heldCopies?.open, onRefreshed: heldCopies?.onRefreshed };
  });
  const mirror = useScoreMirror();
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const includeVersion = libraryIncludeVersionOf(providers);
  // Held with the session it belongs to: a new uid or mirror reads null (derived, not
  // reset in an effect). `seq` keeps counting across sessions, so a seq is never shown twice.
  const [held, setHeld] = useState<{ mirror: ScoreMirror; uid: string; lastFetch: NonNullable<DeviceLibraryState['lastFetch']> } | null>(null);
  const lastFetch = enabled && held && held.mirror === mirror && held.uid === uid ? held.lastFetch : null;
  const seq = useRef(0);

  // One controller per uid, mirror and switch value; a change aborts the pass that holds the old one.
  const session = useRef<{ mirror: ScoreMirror | null; controller: AbortController } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    session.current = { mirror, controller };
    return () => controller.abort();
  }, [mirror, uid, enabled]);

  const latest = useRef({ mirror, uid, hostedRows, includeVersion, status, enabled, heldRender, heldSwitch, heldStore, heldListed, heldSyncCount });
  const running = useRef(false);
  const attempted = useRef<Attempt | null>(null);
  const heldTried = useRef<{ attempt: Attempt; store: unknown; listed: unknown; syncCount: number } | null>(null);

  useEffect(() => {
    latest.current = { mirror, uid, hostedRows, includeVersion, status, enabled, heldRender, heldSwitch, heldStore, heldListed, heldSyncCount };
    // Off forgets the last attempt, failed or finished, so turning it back on
    // always runs one pass from the current rows (the brake's own use: something
    // broke, brake, fixed, release). Here, not at the loop's guard: this effect
    // runs on every change of `enabled`, after the session cleanup above has
    // aborted the old pass, and the loop only sets `attempted` after reading
    // `latest` with `enabled` true in the same synchronous step.
    if (!enabled) attempted.current = null;
    if (running.current) return; // the running loop reads `latest` when its pass ends
    running.current = true;
    /**
     * The held copy refresh that is due for a settled Core pass, from the latest
     * values, or null: off, no Drive listing yet, the inputs moved on, or this pass,
     * listing, store and sync count were tried already. Decided without waiting, so
     * the loop never ends on values an effect has just replaced.
     */
    const heldRefreshDue = (attempt: Attempt, passUid: string, signal: AbortSignal) => {
      const cur = latest.current;
      const stillThisPass = () => {
        const l = latest.current;
        return l.enabled && l.uid === passUid && l.mirror === attempt.mirror
          && l.hostedRows === attempt.hostedRows && l.includeVersion === attempt.includeVersion;
      };
      const { heldStore: store, heldListed: listed, heldSyncCount: syncCount } = cur;
      if (!attempt.settled || signal.aborted || !stillThisPass() || !cur.heldRender || !cur.heldSwitch || !store || !listed) return null;
      const done = heldTried.current;
      if (done && done.attempt === attempt && done.store === store && done.listed === listed && done.syncCount === syncCount) return null;
      heldTried.current = { attempt, store, listed, syncCount };
      return { attempt, store, listed, signal, stillThisPass };
    };
    /** Runs a due refresh. Never throws: whatever happens to it is no part of the Core pass. */
    const refreshHeldCopies = async (due: NonNullable<ReturnType<typeof heldRefreshDue>>, rows: readonly LibraryRow[]): Promise<void> => {
      const { attempt, store, listed, signal, stillThisPass } = due;
      const startedAt = performance.now();
      try {
        const result = await runHeldCopyRefresh({
          store, mirror: attempt.mirror, listed, rows, signal,
          open: () => heldCallbacks.current.open?.() ?? NO_OPEN_CHARTS,
          // Read again before every write: a switch pulled, a disconnect or a dropped connection stops the rest.
          gates: () => ({
            driveConnected: latest.current.heldStore === store,
            renderOnDevice: latest.current.heldRender,
            deviceLibrary: stillThisPass(),
            heldCopyRefresh: latest.current.heldSwitch,
            online: typeof navigator === 'undefined' || navigator.onLine !== false,
          }),
        });
        if (signal.aborted) return;
        logLine(() => heldCopyRefreshLine(result, performance.now() - startedAt));
        // One beacon per finished pass, counts only; a pass that never started sends none.
        beacon(() => {
          const fields = heldCopyRefreshFields(result, listed.length);
          if (fields) trackHeldCopyRefresh(fields);
        });
        if (result.refreshed > 0) heldCallbacks.current.onRefreshed?.();
      } catch (err) {
        if (!signal.aborted) logLine(() => heldSkippedLine(err));
      }
    };
    void (async () => {
      try {
        for (;;) {
          const now = latest.current;
          const own = session.current;
          if (!now.enabled || !now.mirror || !now.uid || now.status !== 'live' || !now.includeVersion) return;
          if (!own || own.mirror !== now.mirror || own.controller.signal.aborted) return;
          const rows = libraryRowsOf(now.hostedRows);
          if (rows.length === 0) return;
          const { signal } = own.controller;
          const tried = attempted.current;
          if (tried && tried.mirror === now.mirror && tried.hostedRows === now.hostedRows && tried.includeVersion === now.includeVersion) {
            // The Core pass for these inputs is done: only the held copy refresh may have something new to do.
            const due = heldRefreshDue(tried, now.uid, signal);
            if (!due) return;
            await refreshHeldCopies(due, rows);
            continue;
          }
          const attempt: Attempt = { mirror: now.mirror, hostedRows: now.hostedRows, includeVersion: now.includeVersion, settled: false };
          attempted.current = attempt;

          const iv = now.includeVersion;
          const startedAt = performance.now();
          try {
            const result = await runLibraryPass(rows, iv, {
              mirror: now.mirror,
              fetchCore: (sha256) => fetchCore(sha256, signal),
              fetchIncludeZip: (version) => fetchIncludeZip(version, signal),
              signal,
            });
            if (signal.aborted) throw new LibraryPassAborted();
            const elapsed = performance.now() - startedAt;
            logLine(() => libraryPassLine(result, iv, elapsed));
            beacon(() => {
              const event = libraryPassEvent(result, iv, elapsed, localStorageMissingMemory());
              if (event) trackLibraryFill(event);
            });
            if (result.fetched > 0) {
              seq.current += 1;
              setHeld({ mirror: now.mirror, uid: now.uid, lastFetch: { seq: seq.current, result } });
            }
            // The forms come after the Cores, and whatever happens to them is no part of the Core pass.
            try {
              const formsStartedAt = performance.now();
              const formResult = await runFormPass(rows, {
                mirror: now.mirror,
                fetchForm: (sha256) => fetchForm(sha256, signal),
                signal,
                superseded: () => {
                  const cur = latest.current;
                  return cur.mirror !== attempt.mirror || cur.hostedRows !== attempt.hostedRows || cur.includeVersion !== attempt.includeVersion
                    || cur.uid !== now.uid || !cur.enabled;
                },
              });
              if (!signal.aborted) logLine(() => formPassLine(formResult, performance.now() - formsStartedAt));
            } catch { /* a form never fails the fill */ }
            attempt.settled = true;
            const due = heldRefreshDue(attempt, now.uid, signal);
            if (due) await refreshHeldCopies(due, rows);
          } catch (err) {
            if (err instanceof LibraryPassAborted || signal.aborted) {
              // A sign-out is not an attempt: the same inputs may run again under a new session.
              if (attempted.current === attempt) attempted.current = null;
            } else {
              logLine(() => skippedLine(err));
              reportSkip(err);
            }
          }
        }
      } catch (err) {
        logLine(() => skippedLine(err));
        reportSkip(err);
      } finally {
        running.current = false;
      }
    })();
  }, [mirror, uid, hostedRows, includeVersion, status, enabled, heldRender, heldSwitch, heldStore, heldListed, heldSyncCount]);

  return { lastFetch };
}
