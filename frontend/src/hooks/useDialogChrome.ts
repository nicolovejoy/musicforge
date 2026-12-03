// #416 — the dialog chrome every App-level modal shares: register on the modal
// stack (which owns Escape), move focus into the panel on mount, trap Tab
// inside it, and put focus back where it came from on unmount. A non-modal
// panel (`modal: false`, #760) keeps only the focus-in and focus-back.
//
// Escape is deliberately NOT handled here. utils/dialogStack.ts owns the app's
// single capture-phase Escape listener so that one press closes exactly the
// innermost dialog (#417) and never reaches the viewers' keyboard routers.
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { pushDialog } from '@/utils/dialogStack';
import {
  focusableWithin,
  initialFocusTarget,
  nextFocusTarget,
} from '@/utils/dialogChromeLogic';

export interface DialogChromeOptions {
  /** #760: false for a panel that sits beside the content rather than over it
   *  (docked Chart Options). Focus still moves in on mount and back on
   *  unmount, but nothing is trapped and the panel is not on the modal stack,
   *  so Escape stays with whoever owns it there. Default true. */
  modal?: boolean;
  /** This dialog's name on the modal stack, for a dialog that asks whether any
   *  other one is open (`useOtherDialogOpen`). Fixed for the dialog's life. */
  stackId?: string;
}

/**
 * @param panelRef the dialog's panel element — the focus trap's boundary.
 * @param onClose  called when Escape closes this dialog. Read through a ref, so
 *                 a fresh closure identity per render is free.
 * @param options  see DialogChromeOptions.
 */
export function useDialogChrome(
  panelRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  { modal = true, stackId }: DialogChromeOptions = {},
): void {
  const onCloseRef = useRef(onClose);

  // Kept current in an effect rather than assigned during render: a ref write
  // in the render body is a side effect the react-hooks rules flag.
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Mount/unmount only (and a `modal` flip). The dialog must be pushed onto the
  // stack exactly once: re-registering on a changed `onClose` identity would
  // pop and re-push the entry, reordering the stack on every keystroke typed
  // inside the panel. `panelRef` is a ref object and so is stable for the
  // component's lifetime. A `modal` flip (Chart Options docking on a rotation,
  // #760) is a real change of kind: the cleanup hands focus back to the
  // opener, and the re-run takes it from there into the panel again.
  useEffect(() => {
    const panel = panelRef.current;
    const previouslyFocused = document.activeElement;
    const popDialog = modal ? pushDialog({ onClose: () => onCloseRef.current(), panel, id: stackId }) : () => {};

    let removeTrap: (() => void) | undefined;

    if (panel) {
      const target = initialFocusTarget(panel);
      if (target) {
        target.focus();
      } else {
        // Nothing inside can take focus, so the panel itself becomes the
        // programmatic target — tabIndex -1 keeps it out of the tab order.
        panel.tabIndex = -1;
        panel.focus();
      }

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Tab') return;
        e.preventDefault();
        // #465: a nested dialog's panel is a DOM descendant of the outer
        // dialog's panel, so this same bubbling event would otherwise also
        // reach the outer panel's listener and advance focus a second time.
        // stopPropagation keeps the wrap here — the innermost panel whose
        // trap the focused element is actually inside.
        e.stopPropagation();
        nextFocusTarget(focusableWithin(panel), document.activeElement, e.shiftKey)?.focus();
      };
      if (modal) {
        panel.addEventListener('keydown', handleKeyDown);
        removeTrap = () => panel.removeEventListener('keydown', handleKeyDown);
      }
    }

    return () => {
      removeTrap?.();
      popDialog();
      // Only restore focus to something still on the page: the opener is often
      // unmounted along with the dialog (a row that navigates away).
      // #760: and only when focus is still in the panel or was lost with it. A
      // control the user clicked outside the panel (the viewer's Close beside
      // the docked panel, which also closes it) keeps the focus it was given.
      const active = document.activeElement;
      const focusStayedWithDialog = !active || active === document.body || !!panel?.contains(active);
      if (focusStayedWithDialog && previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount and a `modal` flip only; panelRef is a stable ref object, onClose is read through onCloseRef and stackId is fixed for the dialog's life.
  }, [modal]);
}
