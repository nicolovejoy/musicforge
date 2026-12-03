import { useEffect, useRef } from 'react';
import { Toast } from './ui/Toast';
import { TOAST_DOCK } from './ui/toastDock';
import { VIEWER_MENU_SURFACE } from '@/utils/viewerToolbarLogic';
import type { ShareLinkStatus } from '@/hooks/useShareSongLink';

/**
 * What a viewer's "Share link" row says back, shared by PDFViewer and
 * BarstockViewer: the "Link copied" toast, or, when neither the share sheet
 * nor the clipboard took the address, the address itself in a field already
 * selected so it can be copied by hand (never a silent failure).
 */
export function ShareLinkStatusDock({ status, onDismissManual }: { status: ShareLinkStatus; onDismissManual: () => void }) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const manualUrl = status.manualUrl;
  useEffect(() => {
    if (manualUrl) fieldRef.current?.select();
  }, [manualUrl]);

  return (
    <>
      {status.notice && !manualUrl && (
        <div data-testid="share-link-notice" className={`${TOAST_DOCK} z-[91] print:hidden pointer-events-none`}>
          <Toast tone={status.notice.tone}>{status.notice.text}</Toast>
        </div>
      )}
      {manualUrl && (
        <div
          role="dialog"
          aria-label="Link to this song"
          data-testid="share-link-manual"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 w-[min(28rem,calc(100vw-2rem))] z-[91] print:hidden viewer-floating-ink ${VIEWER_MENU_SURFACE} border-2 border-line-strong rounded-none shadow-xl p-3`}
        >
          <p className="text-sm mb-2">Copy this link to send it:</p>
          <input
            ref={fieldRef}
            readOnly
            value={manualUrl}
            aria-label="Song link"
            onFocus={(e) => e.currentTarget.select()}
            className="w-full h-11 px-2 text-sm border border-line-strong bg-white/80 text-ink-strong"
          />
          <button
            type="button"
            onClick={onDismissManual}
            className="mt-2 h-11 px-4 text-sm border border-line-strong hover:bg-black/20 transition-colors"
          >
            Done
          </button>
        </div>
      )}
    </>
  );
}
