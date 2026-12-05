// Reads the import list's files on the device (chart import Phase 2, Decision 13): one at a time, in list order,
// each once, as soon as the list opens. A read that fails counts as a file that cannot be read: the row keeps its
// file-name guesses. Nothing is dispatched after unmount. PDFs and MusicXML files are read by two readers of the same
// shape (useImportReading, useScoreReading), each over its own rows.
import { useEffect, useRef, useState } from 'react';
import { readAndGuess, type ReadResult } from '@/services/importGuess';
import { readScoreForImport, type ScoreReadResult } from '@/services/scoreImportReading';
import type { CatalogTitleIndex, ReviewRow } from '@/utils/importReviewLogic';

const UNREADABLE: ReadResult = { pages: null, hasText: false, guess: {}, sha256: null };
const UNREADABLE_SCORE: ScoreReadResult = { sha256: null, result: { ok: false, reason: 'notMusicXml' } };

type ReadableRow = Pick<ReviewRow, 'id' | 'file' | 'read'>;

/** Reads the pending rows one at a time, in order, each once, with `read`; a rejected read gives `unreadable`. */
function useSequentialReading<R>(
  rows: readonly ReadableRow[],
  read: (file: File) => Promise<R>,
  unreadable: R,
  onRead: (id: string, result: R) => void,
): void {
  const startedRef = useRef(new Set<string>());
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const onReadRef = useRef(onRead);
  const readRef = useRef(read);
  // Bumped when a read ends, so the next one starts even if the caller's rows did not change.
  const [finished, setFinished] = useState(0);

  useEffect(() => {
    onReadRef.current = onRead;
    readRef.current = read;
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
    void readRef.current(next.file)
      .catch((): R => unreadable)
      .then((result) => {
        busyRef.current = false;
        if (!mountedRef.current) return;
        onReadRef.current(next.id, result);
        setFinished((n) => n + 1);
      });
  }, [rows, finished, unreadable]);
}

/** Reads the pending PDF rows one at a time, in order, each once; nothing is dispatched after unmount. */
export function useImportReading(
  rows: readonly ReadableRow[],
  catalog: CatalogTitleIndex,
  onRead: (id: string, result: ReadResult) => void,
): void {
  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  });
  useSequentialReading(rows, (file) => readAndGuess(file, { catalog: catalogRef.current }), UNREADABLE, onRead);
}

/** Reads the pending MusicXML rows the same way (services/scoreImportReading). */
export function useScoreReading(
  rows: readonly ReadableRow[],
  onRead: (id: string, result: ScoreReadResult) => void,
): void {
  useSequentialReading(rows, readScoreForImport, UNREADABLE_SCORE, onRead);
}
