import { useEffect, useRef, useState } from 'react';
import { readSongStartGuesses, type PageTextSource } from '@/services/pdfSongStartsReading';
import type { SongStartGuess } from '@/utils/songStartGuessLogic';

/** Reads `doc`'s text once when `enabled` (a PDF with no songs yet) and hands the guessed starts to `onGuesses`
 *  (not called for none). Returns true while the read runs. Unmounting cancels it. */
export function useSongStartGuesses(
  doc: PageTextSource, enabled: boolean, onGuesses: (guesses: readonly SongStartGuess[]) => void,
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
      .then((guesses) => { if (!cancelled && guesses.length > 0) onGuessesRef.current(guesses); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setReading(false); });
    return () => { cancelled = true; };
  }, [doc, canRead]);

  return canRead && reading;
}
