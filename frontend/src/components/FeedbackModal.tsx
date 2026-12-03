// #391: thin backdrop-modal chrome around the ported FeedbackWidget. Mounted
// both at the App level (FeedbackLauncher, the public pages' footer button) and from inside
// the viewers' ⋯ menu.
//
// #416: dialog semantics + focus trap come from useDialogChrome, and Escape is
// owned by the modal stack (utils/dialogStack.ts). That listener is
// capture-phase on `document`, which is what keeps an Escape typed in here from
// also reaching PDFViewer/BarstockViewer's window-bubble keyboard router and
// closing the chart underneath.
import { useId, useRef } from 'react';
import { PiXBold } from 'react-icons/pi';
import { FeedbackWidget } from './FeedbackWidget';
import { useDialogChrome } from '@/hooks/useDialogChrome';

interface FeedbackModalProps {
  onClose: () => void;
}

export function FeedbackModal({ onClose }: FeedbackModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogChrome(panelRef, onClose);

  return (
    <div
      data-testid="feedback-modal-backdrop"
      className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-panel border-2 border-line rounded-none w-full max-w-md overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-line flex justify-between items-center bg-surface">
          <h3 id={titleId} className="text-lg font-bold text-ink-strong">Send feedback</h3>
          <button onClick={onClose} className="p-2 hover:bg-surface-raised rounded-full transition-colors" aria-label="Close">
            <PiXBold className="text-ink-strong text-lg" />
          </button>
        </div>
        <div className="p-4">
          <FeedbackWidget />
        </div>
      </div>
    </div>
  );
}
