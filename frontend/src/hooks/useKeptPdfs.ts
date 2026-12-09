import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScoreMirror } from '@/contexts/MirrorContext';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import type { DriveListingSource } from '@/storage/keptListingLogic';
import { keptFileIds } from '@/utils/offlinePdfLogic';

/** The PDFs this device holds, read once for every list that shows a PDF row. */
export interface KeptPdfs {
  /** Where the charts on screen came from: Drive's list, the list kept on the device, or neither. */
  source: DriveListingSource;
  heads: readonly PdfHead[];
  /** The file ids in `heads`; null until the heads have been read, and for good if that read failed. */
  kept: ReadonlySet<string> | null;
  /**
   * Read the heads again (after a save or a delete) and return what was read.
   * Rejects on a storage failure: callers catch it (the heads stay as last read).
   */
  refresh: () => Promise<readonly PdfHead[]>;
}

const NO_HEADS: readonly PdfHead[] = [];

/**
 * The heads, tagged with the mirror they were read from, so a new uid's mirror starts at
 * none (the same shape as `mirrorSyncState` in useCatalog).
 */
interface HeadsState { mirror: unknown; heads: readonly PdfHead[] }

export function useKeptPdfsState(source: DriveListingSource): KeptPdfs {
  const mirror = useScoreMirror();
  const [state, setState] = useState<HeadsState>({ mirror: null, heads: NO_HEADS });
  const currentMirror = useRef(mirror);
  useEffect(() => { currentMirror.current = mirror; }, [mirror]);

  // Read when the mirror arrives and whenever the listing source changes.
  useEffect(() => {
    if (!mirror) return;
    let cancelled = false;
    mirror.listPdfHeads()
      .then((heads) => { if (!cancelled) setState({ mirror, heads }); })
      .catch((err: unknown) => { console.warn('Failed to read the PDFs kept on this device:', err); });
    return () => { cancelled = true; };
  }, [mirror, source]);

  const refresh = useCallback(async (): Promise<readonly PdfHead[]> => {
    if (!mirror) return NO_HEADS;
    const heads = await mirror.listPdfHeads();
    // The mirror changed while this read was out: its answer is not this account's.
    if (currentMirror.current !== mirror) return NO_HEADS;
    setState({ mirror, heads });
    return heads;
  }, [mirror]);

  const heads = mirror && state.mirror === mirror ? state.heads : NO_HEADS;
  // Read for this mirror: a refresh keeps it so; a new mirror starts unread again.
  const read = mirror !== null && state.mirror === mirror;
  const kept = useMemo(() => (read ? keptFileIds(heads) : null), [read, heads]);
  return useMemo(() => ({ source, heads, kept, refresh }), [source, heads, kept, refresh]);
}
