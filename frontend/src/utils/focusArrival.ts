// #760 — did the focus that is landing right now follow a keyboard navigation
// key? One app-wide pair of capture listeners, installed on first use, so a
// component (Tooltip) can ask at focus time without mounting listeners of its
// own. useFocusModality stamps per element with the same key rule.
//
// Why not `:focus-visible`: Chromium matches it on a programmatic focus after
// any key press (the opener restored after Escape), and happy-dom matches it
// whenever `:focus` does, so it cannot be pinned in a unit test either.

/** Keys whose focus move is the user navigating: Tab / Shift+Tab, and the
 *  arrows that step through the viewers' open ⋯ menu (useMenuKeyboard). */
export const NAVIGATION_KEYS: ReadonlySet<string> = new Set(['Tab', 'ArrowDown', 'ArrowUp']);

let lastWasNavigationKey = false;
let installed = false;

function install(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('keydown', e => { lastWasNavigationKey = NAVIGATION_KEYS.has(e.key); }, true);
  document.addEventListener('pointerdown', () => { lastWasNavigationKey = false; }, true);
}

/** Start listening. Safe to call any number of times. */
export function trackFocusArrival(): void {
  install();
}

/** True when the last input before now was a navigation key (and nothing
 *  since): read it in a focus handler to tell a Tab-arrived focus from a
 *  programmatic one after a click. False before trackFocusArrival ran. */
export function focusArrivedByKeyboard(): boolean {
  return lastWasNavigationKey;
}
