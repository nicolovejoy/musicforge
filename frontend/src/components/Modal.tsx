// #465 — the backdrop/panel/dialog-chrome wiring that SettingsSheet,
// AccountSheet's ResetChartsConfirmDialog and GroupsSection's SubModal each
// duplicated. Each shell keeps its own header/footer markup as children —
// only the truly shared shell (backdrop, role="dialog", aria-modal,
// useDialogChrome, the click-outside-to-close pattern) moved here.
import { useRef } from 'react';
import { useDialogChrome } from '@/hooks/useDialogChrome';

export interface ModalProps {
  onClose: () => void;
  children: React.ReactNode;
  /** id of the element (rendered by the caller) that labels this dialog. */
  titleId: string;
  /** Extra classes for the panel. */
  panelClassName?: string;
  /** Extra classes for the backdrop. Defaults to the blurred-backdrop look
   * shared by SettingsSheet and ResetChartsConfirmDialog. */
  backdropClassName?: string;
  /** Clicking the backdrop closes the dialog, and clicks on the panel don't
   * bubble to it. Default true. GroupsSection's SubModal deliberately opts
   * out — it has never supported click-outside-to-close. */
  closeOnBackdropClick?: boolean;
  /** data-testid on the backdrop element, for tests that assert on it. */
  backdropTestId?: string;
}

const DEFAULT_BACKDROP_CLASSNAME =
  'fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4';

export function Modal({
  onClose,
  children,
  titleId,
  panelClassName = '',
  backdropClassName = DEFAULT_BACKDROP_CLASSNAME,
  closeOnBackdropClick = true,
  backdropTestId,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogChrome(panelRef, onClose);

  return (
    <div
      data-testid={backdropTestId}
      className={backdropClassName}
      onClick={closeOnBackdropClick ? onClose : undefined}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={panelClassName}
        onClick={closeOnBackdropClick ? (e) => e.stopPropagation() : undefined}
      >
        {children}
      </div>
    </div>
  );
}
