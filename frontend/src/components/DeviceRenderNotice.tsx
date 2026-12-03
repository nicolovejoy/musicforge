import { useEffect, useId, useRef } from 'react';
import { useDialogChrome } from '@/hooks/useDialogChrome';
import { DEVICE_RENDER_NOTICE_COPY as COPY } from './deviceRenderNoticeCopy';
import { DEVICE_RENDER_NOTICE_DIALOG_ID } from './deviceRenderNoticeLogic';

interface DeviceRenderNoticeProps {
  onGotIt: () => void;
  onFeedback: () => void;
}

/**
 * Device library, Phase 3: the one-time notice shown the first time an
 * account's charts are drawn on the device. A thin shell: who is owed it and
 * when it is held back are decided at its one mount site (App) through
 * deviceRenderNoticeLogic, and both buttons record it as seen there.
 *
 * The dialog shell and focus handling follow WhatsNewModal. Escape belongs to
 * the modal stack and counts as "Got it".
 */
export function DeviceRenderNotice({ onGotIt, onFeedback }: DeviceRenderNoticeProps) {
  const gotItRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();

  // Named on the modal stack so its mount site can ask whether any OTHER
  // dialog is open without the notice holding itself back.
  useDialogChrome(panelRef, onGotIt, { stackId: DEVICE_RENDER_NOTICE_DIALOG_ID });

  // Declared after the hook call on purpose: effects run in declaration order,
  // so the hook's initial focus (the first focusable, "Send feedback") lands
  // first and this pulls focus onto "Got it".
  useEffect(() => {
    gotItRef.current?.focus();
  }, []);

  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="bg-panel border-2 border-line rounded-none max-w-md w-full max-h-[80vh] flex flex-col"
      >
        <div className="p-4 border-b border-line">
          <h2 id={titleId} className="text-lg font-semibold text-ink-strong">
            {COPY.title}
          </h2>
        </div>

        <div className="overflow-y-auto p-4">
          <p id={bodyId} className="text-sm text-ink">
            {COPY.body}
          </p>
        </div>

        <div className="p-4 border-t border-line flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onFeedback}
            className="flex-1 py-2 px-3 border border-line hover:bg-surface-raised text-ink-strong font-medium rounded-none transition-colors"
          >
            {COPY.feedback}
          </button>
          <button
            ref={gotItRef}
            type="button"
            onClick={onGotIt}
            className="flex-1 py-2 px-3 bg-accent-strong hover:bg-accent-press text-on-accent font-medium rounded-none transition-colors"
          >
            {COPY.gotIt}
          </button>
        </div>
      </div>
    </div>
  );
}
