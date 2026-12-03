// #410 A1: the chrome every Settings sheet shares.
//
// #416: dialog semantics (role/aria-modal/labelled by its own heading), focus
// moved into the panel on open and trapped there, and focus put back on the
// row that opened it on close — all of it from useDialogChrome. Escape is the
// modal stack's job now (utils/dialogStack.ts), so one press closes only the
// innermost dialog: a Bands sub-dialog on top of this sheet closes itself and
// leaves the sheet up (#417).
import { useId } from 'react';
import { PiXBold } from 'react-icons/pi';
import { Modal } from '../Modal';

interface SettingsSheetProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** A roomier panel (wider, more padding) for sheets with several controls —
   * Account felt cramped on an iPad at the default width. */
  wide?: boolean;
  /** Clicking the backdrop closes the sheet. Default true; a sheet holding a
   * running task (Library and storage during an import) turns it off. */
  closeOnBackdropClick?: boolean;
}

export function SettingsSheet({ title, onClose, children, wide = false, closeOnBackdropClick = true }: SettingsSheetProps) {
  const titleId = useId();

  return (
    <Modal
      onClose={onClose}
      titleId={titleId}
      closeOnBackdropClick={closeOnBackdropClick}
      backdropTestId="settings-sheet-backdrop"
      panelClassName={`bg-panel border-2 border-line rounded-none w-full ${wide ? 'max-w-xl' : 'max-w-md'} max-h-[85vh] overflow-auto shadow-2xl`}
    >
      <div className="p-4 border-b border-line flex justify-between items-center bg-surface sticky top-0">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">{title}</h3>
        <button
          onClick={onClose}
          className="p-2 hover:bg-surface-raised rounded-full transition-colors"
          aria-label="Close"
        >
          <PiXBold className="text-ink-strong text-lg" />
        </button>
      </div>
      <div className={wide ? 'p-6 space-y-6' : 'p-4 space-y-4'}>{children}</div>
    </Modal>
  );
}
