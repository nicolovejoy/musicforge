// The device library loop (Phase 2, docs/superpowers/plans/2026-11-14-device-library-phase-2-the-device-loop.md):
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

import { useEffect, useRef, useState } from 'react';
import type { ChartProviders } from '@/components/setlistPrefetch';
import { useAuth } from '@/contexts/AuthContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { fetchCore, fetchForm, fetchIncludeZip } from '@/services/deviceLibraryFetch';
import type { ScoreMirror } from '@/storage/scoreMirror';
import type { SongSummary } from '@/types/catalog';
import { trackLibraryFill, trackLibrarySkipped } from '@/services/telemetry';
import {
  formPassLine, libraryIncludeVersionOf, libraryPassEvent, libraryPassLine, libraryRowsOf, librarySkipEvent, localStorageMissingMemory, type LibraryPassResult,
} from '@/utils/deviceLibraryLogic';
import { LibraryPassAborted, runFormPass, runLibraryPass } from '@/utils/deviceLibraryPass';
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
const reportSkip = (err: unknown) => beacon(() => trackLibrarySkipped(librarySkipEvent(err)));

export function useDeviceLibrary(input: {
  hostedRows: readonly SongSummary[];
  providers: ChartProviders | undefined;
  status: CatalogStatus;
  enabled: boolean;
}): DeviceLibraryState {
  const { hostedRows, providers, status, enabled } = input;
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

  const latest = useRef({ mirror, uid, hostedRows, includeVersion, status, enabled });
  const running = useRef(false);
  const attempted = useRef<{ mirror: ScoreMirror; hostedRows: readonly SongSummary[]; includeVersion: string } | null>(null);

  useEffect(() => {
    latest.current = { mirror, uid, hostedRows, includeVersion, status, enabled };
    // Off forgets the last attempt, failed or finished, so turning it back on
    // always runs one pass from the current rows (the brake's own use: something
    // broke, brake, fixed, release). Here, not at the loop's guard: this effect
    // runs on every change of `enabled`, after the session cleanup above has
    // aborted the old pass, and the loop only sets `attempted` after reading
    // `latest` with `enabled` true in the same synchronous step.
    if (!enabled) attempted.current = null;
    if (running.current) return; // the running loop reads `latest` when its pass ends
    running.current = true;
    void (async () => {
      try {
        for (;;) {
          const now = latest.current;
          const own = session.current;
          if (!now.enabled || !now.mirror || !now.uid || now.status !== 'live' || !now.includeVersion) return;
          if (!own || own.mirror !== now.mirror || own.controller.signal.aborted) return;
          const rows = libraryRowsOf(now.hostedRows);
          if (rows.length === 0) return;
          const tried = attempted.current;
          if (tried && tried.mirror === now.mirror && tried.hostedRows === now.hostedRows && tried.includeVersion === now.includeVersion) return;
          const attempt = { mirror: now.mirror, hostedRows: now.hostedRows, includeVersion: now.includeVersion };
          attempted.current = attempt;

          const { signal } = own.controller;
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
  }, [mirror, uid, hostedRows, includeVersion, status, enabled]);

  return { lastFetch };
}
