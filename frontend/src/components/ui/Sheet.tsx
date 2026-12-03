import { useId } from 'react';
import { PiXBold } from 'react-icons/pi';
import { Modal } from '../Modal';

// The kit's sheet (AKit.dc.html, "Sheet"): a 6px-radius panel on the page
// ground inside one hairline, a 21px/600 title with an optional 15px/400
// subtitle beside it. No shadow — the border is the separation.
//
// Built on Modal, which already owns the backdrop, role="dialog",
// aria-modal, the useDialogChrome focus trap and the modal stack (#416,
// #417, #465). This does NOT replace SettingsSheet; moving the 19 modal
// implementations onto Modal and Sheet is phase 2.
export interface SheetProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}

export function Sheet({ title, subtitle, onClose, children, wide = false }: SheetProps) {
  const titleId = useId();
  return (
    <Modal
      onClose={onClose}
      titleId={titleId}
      backdropTestId="sheet-backdrop"
      panelClassName={`bg-ground border border-line rounded-[6px] w-full ${wide ? 'max-w-xl' : 'max-w-md'} max-h-[85vh] overflow-auto`}
    >
      <div className="sticky top-0 flex items-baseline justify-between gap-3 border-b border-line bg-ground px-[18px] py-4">
        <div className="flex items-baseline gap-3 min-w-0">
          <h2 id={titleId} className="text-[21px] font-semibold leading-7 text-ink-strong">
            {title}
          </h2>
          {subtitle && (
            <span className="truncate text-[15px] leading-[22px] text-ink-muted">{subtitle}</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-2 flex h-11 w-11 flex-none items-center justify-center text-ink-strong hover:bg-surface"
        >
          <PiXBold aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-4">{children}</div>
    </Modal>
  );
}
