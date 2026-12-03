// #818: the app's own confirmation, in place of window.confirm. One shared
// shell for the Bands sheet's three confirmations (disband, make owner,
// remove member): title, body, a Cancel and a confirm. Built on Modal, so it
// has the dialog chrome every App-level modal shares (useDialogChrome:
// role=dialog, focus moves in, Tab is trapped, the modal stack owns Escape,
// focus goes back to the opener on close).
//
// The confirm handler may be async: both buttons are disabled and Escape is
// ignored while it runs (closing could not cancel it, and would hide its
// outcome), the dialog closes when it settles, and a rejection keeps the
// dialog open with the error's message under the body (an Error's message,
// or `errorFallback` for anything else). Nothing here calls alert().
import { useId, useRef, useState } from 'react';
import { Modal } from './Modal';

// Above the Bands sheet's sub-modals (z-50): a confirmation opened from the
// members modal sits over it.
const BACKDROP = 'fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex items-center justify-center p-4';

const CONFIRM_DIALOG_COPY = {
  cancel: 'Cancel',
  failed: 'Something went wrong. Try again.',
} as const;

export interface ConfirmDialogProps {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive confirm (delete, remove) takes the danger styling. */
  danger?: boolean;
  /** Runs on confirm. The dialog closes once it resolves; a rejection keeps
   *  it open and shows the message. */
  onConfirm: () => Promise<void> | void;
  /** Cancel, Escape, and the close after a successful confirm. */
  onClose: () => void;
  /** Shown for a rejection that is not an Error. */
  errorFallback?: string;
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = CONFIRM_DIALOG_COPY.cancel,
  danger = false,
  onConfirm,
  onClose,
  errorFallback = CONFIRM_DIALOG_COPY.failed,
}: ConfirmDialogProps) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guards a second click that lands before the disabled attribute does.
  const busyRef = useRef(false);

  const close = () => {
    if (busyRef.current) return;
    onClose();
  };

  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : errorFallback);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const confirmClass = danger
    ? 'bg-danger-tint hover:bg-red-500/20 border-2 border-danger-line text-danger'
    : 'bg-accent-strong hover:bg-accent-press text-on-accent';

  return (
    <Modal
      onClose={close}
      titleId={titleId}
      closeOnBackdropClick={false}
      backdropClassName={BACKDROP}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl"
    >
      <div className="p-4 border-b border-line">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">{title}</h3>
      </div>
      <div className="p-4 space-y-2 text-sm">
        <p className="text-ink-strong">{body}</p>
        {error && <p className="text-danger">{error}</p>}
      </div>
      <div className="p-4 border-t border-line flex gap-2">
        <button
          onClick={close}
          disabled={busy}
          className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors disabled:opacity-50"
        >
          {cancelLabel}
        </button>
        <button
          onClick={confirm}
          disabled={busy}
          className={`flex-1 py-2 ${confirmClass} rounded-none font-medium transition-colors disabled:opacity-50`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
