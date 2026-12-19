import { useEffect, useRef, useState } from 'react';
import { readSongStartGuesses, type PageTextSource, type SongStartsFound } from '@/services/pdfSongStartsReading';

/** Reads `doc`'s text once when `enabled` (a PDF with no songs yet) and hands the starts found, and where they came
 *  from, to `onGuesses` (not called for none). Returns true while the read runs. Unmounting cancels it. */
export function useSongStartGuesses(
  doc: PageTextSource, enabled: boolean, onGuesses: (found: SongStartsFound) => void,
): boolean {
  const canRead = enabled && !!doc.pageText;
  const [reading, setReading] = useState(canRead);
  const onGuessesRef = useRef(onGuesses);
  useEffect(() => { onGuessesRef.current = onGuesses; });

  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    // Whatever fails (the guess over the pages read, the callback), the reading ends: the editor's done button
    // waits on it, and a failure leaves the editor as it is with no guesses, to be marked by hand.
    void readSongStartGuesses(doc, { isCancelled: () => cancelled })
      .then((found) => { if (!cancelled && found.starts.length > 0) onGuessesRef.current(found); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setReading(false); });
    return () => { cancelled = true; };
  }, [doc, canRead]);

  return canRead && reading;
}
