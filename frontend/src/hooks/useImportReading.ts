// Reads the import list's files on the device (chart import Phase 2, Decision 13): one at a time, in list order,
// each once, as soon as the list opens. A read that fails counts as a file that cannot be read: the row keeps its
// file-name guesses. Nothing is dispatched after unmount.
import { useEffect, useRef, useState } from 'react';
import { readAndGuess, type ReadResult } from '@/services/importGuess';
import type { CatalogTitleIndex, ReviewRow } from '@/utils/importReviewLogic';

const UNREADABLE: ReadResult = { pages: null, hasText: false, guess: {}, sha256: null };

/** Reads the pending rows one at a time, in order, each once; nothing is dispatched after unmount. */
export function useImportReading(
  rows: readonly Pick<ReviewRow, 'id' | 'file' | 'read'>[],
  catalog: CatalogTitleIndex,
  onRead: (id: string, result: ReadResult) => void,
): void {
  const startedRef = useRef(new Set<string>());
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const onReadRef = useRef(onRead);
  const catalogRef = useRef(catalog);
  // Bumped when a read ends, so the next one starts even if the caller's rows did not change.
  const [finished, setFinished] = useState(0);

  useEffect(() => {
    onReadRef.current = onRead;
    catalogRef.current = catalog;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (busyRef.current) return;
    const next = rows.find((r) => r.read === 'pending' && !startedRef.current.has(r.id));
    if (!next) return;
    startedRef.current.add(next.id);
    busyRef.current = true;
    void readAndGuess(next.file, { catalog: catalogRef.current })
      .catch((): ReadResult => UNREADABLE)
      .then((result) => {
        busyRef.current = false;
        if (!mountedRef.current) return;
        onReadRef.current(next.id, result);
        setFinished((n) => n + 1);
      });
  }, [rows, finished]);
}
