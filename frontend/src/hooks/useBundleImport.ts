// The one bundle import path (render on device, Task 3.2): SetlistManager's
// file picker and the library update offer both hand a zip's bytes here. It
// imports into the connected Drive with the holdings the shelf hosts, refuses
// a release older than the one this account holds (and, from the library
// offer, any zip that is not the offered release), keeps (on a release import)
// a setlist the user already owns by name, and on success, on the render
// switch only, records the manifest's release on the profile (the zip is the
// truth, not the API).

import { useCallback, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useStorage } from '@/contexts/StorageContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import type { SongSummary } from '@/types/catalog';
import { holdingOf } from '@/utils/chartHolding';
import { BundleFormatError } from '@/utils/bundle';
import { CONNECT_DRIVE_TO_IMPORT, importAlreadyRunning } from '@/utils/bundleCopy';
import { releaseImportLock, tryAcquireImportLock } from '@/utils/libraryImportBusyLogic';
import { importBundleFile, type BundleImportResult, type ImportPhase } from '@/utils/bundleImport';
import { writeFillMarker } from '@/utils/includeFillLogic';
import { importDoneLine, importErrorKind, importFailedLine } from '@/utils/importCrumbLogic';
import { trackBundleImportDone, trackBundleImportFailed } from '@/services/telemetry';

export interface BundleImportRun {
  result: BundleImportResult;
  /** The created setlists' names, in the order of `result.setlistIds`. */
  setlistNames: string[];
}

export interface BundleImportOptions {
  /** The merged catalog; a chart it hosts under the same id is not written to Drive (off the switch). */
  shelf: readonly SongSummary[];
  /** The library offer's release tag: a zip that is not that release is refused before any write. */
  expectedReleaseTag?: string;
  onProgress?: (done: number, total: number, phase: ImportPhase) => void;
}

export function useBundleImport(): (bytes: Uint8Array, opts: BundleImportOptions) => Promise<BundleImportRun> {
  const storage = useStorage();
  const mirror = useScoreMirror();
  const renderSwitch = useRenderSwitch();
  const { user } = useAuth();
  const { setlists, importSetlist } = useSetlists();
  const uid = user?.uid;
  // The signed-in user's own setlists: a release import keeps one by the same name.
  const ownedSetlistNames = useMemo(
    () => (uid ? (setlists ?? []).filter((s) => s.ownerId === uid).map((s) => s.name) : []),
    [setlists, uid],
  );
  const { profile, setLastImportedRelease } = useUserProfile();
  const heldRelease = profile?.lastImportedRelease?.ordinal ?? null;
  const hasStore = !!storage.store;
  const { mutate } = storage;

  const runImport = useCallback(async (bytes: Uint8Array, { shelf, expectedReleaseTag, onProgress }: BundleImportOptions): Promise<BundleImportRun> => {
    const startedAt = performance.now();
    // A crumb never replaces the original error or skips a write.
    const reportFailure = (err: unknown) => {
      try {
        const ms = performance.now() - startedAt;
        console.info(importFailedLine(ms, err));
        trackBundleImportFailed({
          ...(expectedReleaseTag ? { release: expectedReleaseTag } : {}),
          errorKind: importErrorKind(err),
          ms,
        });
      } catch { /* see above */ }
    };
    if (!hasStore) {
      const err = new Error(CONNECT_DRIVE_TO_IMPORT);
      reportFailure(err);
      throw err;
    }
    const setlistNames: string[] = [];
    const hosted = shelf.map(holdingOf).filter((h): h is NonNullable<typeof h> => h !== null && h.store === 'hosted');
    let result: BundleImportResult;
    try {
      result = await mutate((store) => importBundleFile(bytes, {
        store,
        hosted,
        mirror: mirror ?? undefined,
        // On the render-on-device switch the importer writes hosted charts to Drive too.
        writeHosted: renderSwitch,
        heldRelease,
        ...(expectedReleaseTag !== undefined ? { expectedReleaseTag } : {}),
        ownedSetlistNames,
        onProgress,
        importSetlist: (name, items) => { setlistNames.push(name); return importSetlist(name, items); },
      }));
    } catch (err) {
      reportFailure(err);
      throw err;
    }
    try {
      const crumb = { release: result.release?.tag, added: result.added, revised: result.revised, skipped: result.skipped, ms: performance.now() - startedAt };
      console.info(importDoneLine(crumb));
      trackBundleImportDone(crumb);
    } catch { /* see above */ }
    // The device now holds this release's Include set: the marker keeps the
    // second-device fill from downloading it again (useIncludeFill). Written before the profile
    // write: the profile snapshot delivers the local write at once, and the fill
    // must already find the marker then.
    if (renderSwitch && mirror && uid && result.release && result.includeVersion) {
      writeFillMarker(uid, { ordinal: result.release.ordinal, includeVersion: result.includeVersion });
    }
    // Only on the switch: a user not on it sees today's app exactly, profile included.
    if (renderSwitch && result.release) {
      const { ordinal, tag } = result.release;
      // The charts are in; a failed profile write only means the offer comes back.
      try {
        await setLastImportedRelease({ ordinal, tag, importedAt: new Date().toISOString() });
      } catch (err) {
        console.warn('Could not record the imported release:', err);
      }
    }
    return { result, setlistNames };
  }, [hasStore, mutate, uid, mirror, renderSwitch, heldRelease, ownedSetlistNames, importSetlist, setLastImportedRelease]);

  // One import at a time, across every mount (the Settings sheet and the
  // setlist file picker each run their own): a second one would write to the
  // same Drive over the first. It is refused before any write and is not a
  // failed import, so it leaves no crumb.
  return useCallback(async (bytes, opts) => {
    if (!tryAcquireImportLock()) throw new BundleFormatError(importAlreadyRunning);
    try {
      return await runImport(bytes, opts);
    } finally {
      releaseImportLock();
    }
  }, [runImport]);
}
