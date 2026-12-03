import { useCallback, useEffect, useRef, useState } from 'react';
import { COPIED_MS, copyText } from '@/components/copyFeedbackLogic';

/**
 * #1094: copy `text` to the clipboard and remember which control (`key`) it
 * was for, for COPIED_MS, only if the write resolved. One key at a time: a
 * second tap moves the flag and restarts the two seconds.
 */
export function useCopyFeedback() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text, navigator.clipboard?.writeText?.bind(navigator.clipboard));
    if (!ok || !mounted.current) return;
    if (timer.current) clearTimeout(timer.current);
    setCopiedKey(key);
    timer.current = setTimeout(() => setCopiedKey(null), COPIED_MS);
  }, []);

  return { copiedKey, copy };
}
