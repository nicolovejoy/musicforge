// The device fill from Eric's release (logic in utils/includeFillLogic.ts).
// Two thin shells, both silent apart from one console line (the stamp prints
// none when it stamped nothing, #959); neither writes to Drive or the profile.
//
// useReleaseSeed: the fill. useCatalog offers it every Drive listing before
// the mirror sync plans (and waits for it at most SEED_WAIT_MS); when the
// profile holds a release this device's marker is older than, it fills the
// mirror from that zip, once per release per app load per uid. A profile that
// loads after the listing starts the fill on the last listing, beside the sync.
//
// useIncludeStamp: on a device that holds the release, LilyPond scores a sync
// fetched take the Include set's version. The first pass for a mirror lists
// it and reads the Drive scores whose head carries no includeVersion (#959);
// each later one reads only the keys a sync fetched (#916).

import { useCallback, useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { useStorage } from '@/contexts/StorageContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { downloadReleaseZip } from '@/services/releaseDownload';
import type { ScoreMirror } from '@/storage/scoreMirror';
import {
  decideFill, FillAbortedError, NOTHING_STAMPED, planStampPass, readFillMarker, seedMirrorFromRelease, stampMirror, writeFillMarker,
  type MirrorSeed, type MirrorSyncs, type SeedListing, type StampProgress,
} from '@/utils/includeFillLogic';
import { fillDoneLine, fillSkippedLine, stampDoneLine, stampSkippedLine } from '@/utils/importCrumbLogic';

export type { MirrorSyncs } from '@/utils/includeFillLogic';

function useFillInputs() {
  const mirror = useScoreMirror();
  const renderSwitch = useRenderSwitch();
  const { user } = useAuth();
  const { store } = useStorage();
  const { profile } = useUserProfile();
  const heldOrdinal = profile?.lastImportedRelease?.ordinal;
  const heldTag = profile?.lastImportedRelease?.tag;
  return { mirror, renderSwitch, uid: user?.uid ?? null, store, heldOrdinal, heldTag };
}

const heldOf = (ordinal: number | undefined, tag: string | undefined) =>
  (ordinal !== undefined && tag ? { ordinal, tag } : null);

function logLine(line: () => string): void {
  try { console.info(line()); } catch { /* a crumb never breaks the app */ }
}

/** The fill, as a stable callback for useCatalog's `seedMirror`. */
export function useReleaseSeed(): MirrorSeed {
  const { mirror, renderSwitch, uid, store, heldOrdinal, heldTag } = useFillInputs();
  // What the callback decides on: the values of the last render (a listing answers after it).
  const latest = useRef({ mirror, renderSwitch, uid, driveConnected: !!store, held: heldOf(heldOrdinal, heldTag) });
  useEffect(() => {
    latest.current = { mirror, renderSwitch, uid, driveConnected: !!store, held: heldOf(heldOrdinal, heldTag) };
  });
  const lastListing = useRef<SeedListing | null>(null);
  const inFlight = useRef<{ key: string; done: Promise<void> } | null>(null);
  // One attempt per release per app load per uid, failed or not (the marker may be unwritable).
  const attemptedFor = useRef<string | null>(null);

  const seed = useCallback<MirrorSeed>((listing) => {
    if (listing.signal?.aborted) return null;
    lastListing.current = listing;
    const { mirror: current, renderSwitch: on, uid: who, driveConnected, held } = latest.current;
    if (!who || !current || listing.mirror !== current) return null;
    const decision = decideFill({ renderSwitch: on, driveConnected, held, listed: true, mirrorSynced: false, marker: readFillMarker(who) });
    if (decision.kind !== 'fill') return null;
    const key = `${who}:${decision.held.tag}`;
    // A re-list while the fill runs waits on the same fill.
    if (inFlight.current?.key === key) return inFlight.current.done;
    if (attemptedFor.current === key) return null;
    attemptedFor.current = key;
    const startedAt = performance.now();
    const done = (async () => {
      try {
        const { marker, scores } = await seedMirrorFromRelease(decision.held, listing.listed, {
          mirror: current, download: downloadReleaseZip, signal: listing.signal,
        });
        writeFillMarker(who, marker);
        logLine(() => fillDoneLine(decision.held.tag, scores, performance.now() - startedAt));
      } catch (err) {
        // A sign-out stops the fill silently; signing back in tries again.
        if (err instanceof FillAbortedError) {
          if (attemptedFor.current === key) attemptedFor.current = null;
        } else {
          logLine(() => fillSkippedLine(err));
        }
      } finally {
        if (inFlight.current?.key === key) inFlight.current = null;
      }
    })();
    inFlight.current = { key, done };
    return done;
  }, []);

  // The profile, the switch or Drive can come after the listing: the fill then
  // runs on the last listing, beside any sync.
  useEffect(() => {
    const listing = lastListing.current;
    if (listing) void seed(listing);
  }, [seed, mirror, renderSwitch, uid, store, heldOrdinal, heldTag]);

  return seed;
}

/**
 * `mirrorSyncs`: the completed syncs of the current mirror and the keys they
 * fetched (useCatalog). One pass runs at a time; whatever arrives while it
 * runs is picked up when it ends, from the latest render's values.
 */
export function useIncludeStamp(mirrorSyncs: MirrorSyncs): void {
  const { mirror, renderSwitch, uid, store, heldOrdinal, heldTag } = useFillInputs();
  const latest = useRef({ mirror, renderSwitch, uid, driveConnected: !!store, held: heldOf(heldOrdinal, heldTag), mirrorSyncs });
  const progress = useRef<{ mirror: ScoreMirror; state: StampProgress } | null>(null);
  const running = useRef(false);

  useEffect(() => {
    latest.current = { mirror, renderSwitch, uid, driveConnected: !!store, held: heldOf(heldOrdinal, heldTag), mirrorSyncs };
    if (running.current) return; // the running loop reads `latest` when its pass ends
    running.current = true;
    void (async () => {
      try {
        for (;;) {
          // `latest.current` is replaced, never mutated: its identity tells whether anything arrived during a pass.
          const now = latest.current;
          if (!now.mirror || !now.uid) return;
          const decision = decideFill({
            renderSwitch: now.renderSwitch,
            driveConnected: now.driveConnected,
            held: now.held,
            listed: false, // the fill is useReleaseSeed's; this hook only stamps
            mirrorSynced: now.mirrorSyncs.count > 0,
            marker: readFillMarker(now.uid),
          });
          if (decision.kind !== 'stamp') return;
          if (progress.current?.mirror !== now.mirror) progress.current = { mirror: now.mirror, state: NOTHING_STAMPED };
          const mine = progress.current;
          const plan = planStampPass(mine.state, now.mirrorSyncs.fetchedKeys);
          if (plan.kind === 'none') return; // nothing fetched since the last pass: no mirror read
          try {
            const stamped = await stampMirror(now.mirror, decision.includeVersion, plan.kind === 'keys' ? plan.keys : undefined);
            // Committed only now: a pass that threw leaves its keys for the next pass.
            mine.state = plan.next;
            // A pass that stamped nothing prints nothing (#959).
            if (stamped > 0) logLine(() => stampDoneLine(plan.kind === 'keys' ? plan.keys.length : 'full', stamped));
          } catch (err) {
            logLine(() => stampSkippedLine(err));
            // Whatever arrived while the failed pass ran was dropped by the
            // effect: look again, once per arrival. With nothing new, wait for
            // the next sync (no retry spin on a failure that persists).
            if (latest.current === now) return;
          }
        }
      } catch (err) {
        logLine(() => stampSkippedLine(err));
      } finally {
        running.current = false;
      }
    })();
  }, [mirror, uid, store, renderSwitch, heldOrdinal, heldTag, mirrorSyncs]);
}
