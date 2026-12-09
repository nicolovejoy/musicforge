import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useScoreMirror } from '@/contexts/MirrorContext';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import type { DriveListingSource } from '@/storage/keptListingLogic';
import { keptFileIds, samePdfHeads } from '@/utils/offlinePdfLogic';

/** The PDFs this device holds, read once for every list that shows a PDF row. */
export interface KeptPdfs {
  /** Where the charts on screen came from: Drive's list, the list kept on the device, or neither. */
  source: DriveListingSource;
  heads: readonly PdfHead[];
  /** The file ids in `heads`; null until the heads have been read, and for good if that read failed. */
  kept: ReadonlySet<string> | null;
  /**
   * Read the heads again (after a save or a delete) and return the newest list: what this
   * read found, or a newer read's when that one landed first (an older read never wins).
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

  // Every read (the mount's and each refresh) takes the next number when it starts; only a
  // read newer than the last one applied may land, so an older read that answers late never
  // overwrites a newer list. `applied` is the last list applied, with its mirror and number.
  const started = useRef(0);
  const applied = useRef<{ seq: number; mirror: unknown; heads: readonly PdfHead[] }>({ seq: 0, mirror: null, heads: NO_HEADS });
  /**
   * Apply one read's answer if it is the newest yet; returns the list now current for this mirror.
   * A newest read that found the list already landed for this mirror keeps the held list (no
   * state change), so the shared context hands its readers the same objects.
   */
  const land = useCallback((seq: number, from: unknown, heads: readonly PdfHead[]): readonly PdfHead[] => {
    if (seq > applied.current.seq) {
      const held = applied.current;
      if (held.seq > 0 && held.mirror === from && samePdfHeads(held.heads, heads)) {
        applied.current = { ...held, seq };
        return held.heads;
      }
      applied.current = { seq, mirror: from, heads };
      setState({ mirror: from, heads });
      return heads;
    }
    return applied.current.mirror === from ? applied.current.heads : heads;
  }, []);

  // Read when the mirror arrives and whenever the listing source changes.
  useEffect(() => {
    if (!mirror) return;
    let cancelled = false;
    const seq = ++started.current;
    mirror.listPdfHeads()
      .then((heads) => { if (!cancelled) land(seq, mirror, heads); })
      .catch((err: unknown) => { console.warn('Failed to read the PDFs kept on this device:', err); });
    return () => { cancelled = true; };
  }, [mirror, source, land]);

  const refresh = useCallback(async (): Promise<readonly PdfHead[]> => {
    if (!mirror) return NO_HEADS;
    const seq = ++started.current;
    const heads = await mirror.listPdfHeads();
    // The mirror changed while this read was out: its answer is not this account's.
    if (currentMirror.current !== mirror) return NO_HEADS;
    return land(seq, mirror, heads);
  }, [mirror, land]);

  const heads = mirror && state.mirror === mirror ? state.heads : NO_HEADS;
  // Read for this mirror: a refresh keeps it so; a new mirror starts unread again.
  const read = mirror !== null && state.mirror === mirror;
  const kept = useMemo(() => (read ? keptFileIds(heads) : null), [read, heads]);
  return useMemo(() => ({ source, heads, kept, refresh }), [source, heads, kept, refresh]);
}
