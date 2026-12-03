import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * #449: two-tap delete state. The first tap arms one id for a window; a
 * second tap on the same id inside the window deletes. One live timer —
 * arming a different id restarts the window rather than leaving the first
 * id's timer to disarm the second id early — and unmount cancels it.
 * Presentation of the armed state is DraftDeleteButton's job.
 */
export const DELETE_CONFIRM_WINDOW_MS = 3000;

export function useConfirmDelete(windowMs: number = DELETE_CONFIRM_WINDOW_MS) {
  const [armedId, setArmedId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const disarm = useCallback(() => {
    cancelTimer();
    setArmedId(null);
  }, [cancelTimer]);

  const arm = useCallback((id: string) => {
    cancelTimer();
    setArmedId(id);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setArmedId(null);
    }, windowMs);
  }, [cancelTimer, windowMs]);

  useEffect(() => cancelTimer, [cancelTimer]);

  return { armedId, arm, disarm };
}
