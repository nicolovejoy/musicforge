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
    // The read never rejects.
    void readSongStartGuesses(doc, { isCancelled: () => cancelled }).then((guesses) => {
      if (cancelled) return;
      if (guesses.length > 0) onGuessesRef.current(guesses);
      setReading(false);
    });
    return () => { cancelled = true; };
  }, [doc, canRead]);

  return canRead && reading;
}
