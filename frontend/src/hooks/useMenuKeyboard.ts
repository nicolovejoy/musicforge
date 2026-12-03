// #760 — the viewers' ⋯ menu from the keyboard: arrows move through its rows,
// Tab cycles the trigger and the rows (menuFocusTarget), and when the menu
// closes with focus inside it — Escape after arrowing to a row, or a row's own
// action — focus goes back to the trigger instead of being lost with the row.
//
// Escape is not handled here: the viewers' keyboard routers close the menu
// (keyboardAction 'close-modal'), and Space there closes it and toggles the
// metronome (#751). This hook only moves focus.
import { useEffect } from 'react';
import type { RefObject } from 'react';
import { focusableWithin, menuFocusTarget } from '@/utils/dialogChromeLogic';

/**
 * @param open       whether the menu is showing.
 * @param triggerRef the button that opens the menu (outside the menu panel).
 * @param menuRef    the menu panel; mounted only while `open`.
 */
export function useMenuKeyboard(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = menuFocusTarget(e.key, e.shiftKey, trigger, focusableWithin(menu), document.activeElement);
      if (!target) return;
      e.preventDefault();
      target.focus();
    };
    trigger.addEventListener('keydown', handleKeyDown);
    menu.addEventListener('keydown', handleKeyDown);

    return () => {
      trigger.removeEventListener('keydown', handleKeyDown);
      menu.removeEventListener('keydown', handleKeyDown);
      // Passive cleanups run after the menu has left the DOM, so focus that was
      // on a row now sits on the body. Focus the user put elsewhere stays put.
      const active = document.activeElement;
      const focusWasInMenu = !active || active === document.body || menu.contains(active);
      if (focusWasInMenu && trigger.isConnected) trigger.focus();
    };
  }, [open, triggerRef, menuRef]);
}
