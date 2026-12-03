import { useEffect, useRef } from 'react';
import { Toast } from './ui/Toast';
import { libraryBadgeLabel } from './libraryBadgeCopy';

const DISMISS_AFTER_MS = 8000;

/**
 * The device library's updates badge: a toast-surfaced button that opens
 * Updated Charts, and dismisses itself after eight seconds. Its parent places
 * it (TOAST_DOCK) and holds it back while a chart or another notice is up.
 */
export function LibraryBadge({ text, onOpen, onDismiss }: { text: string; onOpen: () => void; onDismiss: () => void }) {
  // The clock starts once, at mount. A parent re-render hands a new onDismiss; the timer must call the latest one without restarting.
  const onDismissRef = useRef(onDismiss);
  useEffect(() => { onDismissRef.current = onDismiss; }, [onDismiss]);
  useEffect(() => {
    const id = window.setTimeout(() => onDismissRef.current(), DISMISS_AFTER_MS);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <Toast>
      <button
        type="button"
        aria-label={libraryBadgeLabel(text)}
        onClick={onOpen}
        className="-my-[11px] -ml-3.5 -mr-[18px] min-h-11 rounded-mcm py-[11px] pl-3.5 pr-[18px] underline"
      >
        {text}
      </button>
    </Toast>
  );
}
