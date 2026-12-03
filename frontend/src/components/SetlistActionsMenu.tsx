// #756 — the setlist title row's ⋯ menu below Tailwind sm. It follows the
// viewers' ⋯ menu (PDFViewer / BarstockViewer): click-latched, a pointerdown
// outside closes it and that tap is spent on the dismissal, rows are plain
// buttons, and useMenuKeyboard moves focus (arrows, Tab, back to ⋯ on close).
//
// The setlist page has no keyboard router to close it, so Escape is handled
// here: a window capture listener closes the menu and stops the key before
// the page's own Escape (back to the setlist list) sees it. Arrow keys and
// Enter inside the menu stop at the wrapper, so they never also move or open
// a song row.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { PiDotsThreeVerticalBold } from 'react-icons/pi';
import { useMenuKeyboard } from '@/hooks/useMenuKeyboard';
import { swallowNextClick } from './metronomeDismissLogic';

/** One row of the menu. Same look for every action. */
export const SETLIST_ACTIONS_MENU_ROW =
  'w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm text-ink-strong hover:bg-surface-active disabled:opacity-30 disabled:hover:bg-transparent transition-colors';

const KEYS_KEPT_IN_MENU = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' ']);

export function SetlistActionsMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuKeyboard(open, triggerRef, menuRef);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        swallowNextClick(document);
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      // useMenuKeyboard puts focus back on ⋯ when it was in the menu; when it
      // was nowhere (a mouse open in Safari leaves it on the body), do it here.
      if (!document.activeElement || document.activeElement === document.body) triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const keepKeysInMenu = (e: ReactKeyboardEvent) => {
    if (open && KEYS_KEPT_IN_MENU.has(e.key)) e.stopPropagation();
  };

  return (
    <div ref={wrapperRef} className="relative shrink-0" onKeyDown={keepKeysInMenu}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center justify-center w-11 h-11 bg-surface-raised hover:bg-surface-active rounded-none text-ink-strong transition-colors"
        aria-label="Setlist actions"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <PiDotsThreeVerticalBold className="w-5 h-5" />
      </button>
      {open && (
        <div
          ref={menuRef}
          data-setlist-actions-menu
          className="absolute top-full right-0 mt-1 z-30 min-w-[220px] bg-surface-raised border-2 border-line-strong rounded-none shadow-xl overflow-hidden"
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
