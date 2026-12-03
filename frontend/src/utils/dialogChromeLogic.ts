// #416 — the pure focus-trap rules behind useDialogChrome. No module state, no
// listeners, no React: everything here is (element in) → (element out), so the
// wrap-around and skip-the-unfocusable behaviour is testable without mounting a
// dialog. The hook is the thin shell that wires these to real keydowns.
import { capturesArrowKeys } from '@/utils/textEntry';

/**
 * The candidate set. Deliberately broad — `[tabindex]` catches custom widgets —
 * and then narrowed by focusableWithin's filters, which is where the real rules
 * live.
 */
export const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, [tabindex]';

/**
 * Every descendant of `panel` that can hold focus, in DOM order.
 *
 * Skipped: `disabled` controls, `[hidden]` elements, anything explicitly
 * removed from the tab order with `tabindex="-1"` (including the panel's own
 * programmatic-focus target), and anything sitting inside — or being — an
 * `[aria-hidden="true"]` subtree, which a screen reader cannot reach and so
 * must not be a Tab stop either.
 */
export function focusableWithin(panel: HTMLElement): HTMLElement[] {
  const candidates = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter(el => {
    if (el.hasAttribute('disabled')) return false;
    if (el.hasAttribute('hidden')) return false;
    if (el.getAttribute('tabindex') === '-1') return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    return true;
  });
}

/**
 * The element a Tab (or Shift+Tab) should land on, wrapping at both ends so
 * focus never escapes the dialog.
 *
 * A `current` that is not in the list — focus was somewhere odd, or the panel
 * re-rendered under it — restarts at the near end: the first entry going
 * forward, the last going backward.
 */
export function nextFocusTarget(
  list: HTMLElement[],
  current: Element | null,
  shift: boolean,
): HTMLElement | null {
  if (list.length === 0) return null;

  const index = list.findIndex(el => el === current);
  if (index === -1) return shift ? list[list.length - 1] : list[0];

  const next = shift ? index - 1 : index + 1;
  if (next < 0) return list[list.length - 1];
  if (next >= list.length) return list[0];
  return list[next];
}

/**
 * Where focus goes when the dialog opens: an explicit `[autofocus]` if the
 * dialog named one, otherwise the first focusable child. `null` means there is
 * nothing to focus inside and the caller should focus the panel itself.
 */
export function initialFocusTarget(panel: HTMLElement): HTMLElement | null {
  const autofocus = panel.querySelector<HTMLElement>('[autofocus]');
  if (autofocus) return autofocus;
  return focusableWithin(panel)[0] ?? null;
}

/**
 * #760 — keyboard movement in an open dropdown menu (the viewers' ⋯ menu),
 * built on nextFocusTarget. `rows` are the menu's focusables; `trigger` is the
 * button that opened it and sits outside the menu panel.
 *
 * ArrowDown / ArrowUp step through the rows and wrap; from the trigger they
 * enter at the first / last row. Tab and Shift+Tab cycle the trigger and the
 * rows, so focus cannot wander off while the menu is open. Arrows are left to
 * a field that uses them (capturesArrowKeys). `null` means "not mine": the
 * caller leaves the key alone.
 */
export function menuFocusTarget(
  key: string,
  shiftKey: boolean,
  trigger: HTMLElement,
  rows: HTMLElement[],
  current: Element | null,
): HTMLElement | null {
  if (rows.length === 0) return null;
  if (key === 'Tab') return nextFocusTarget([trigger, ...rows], current, shiftKey);
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  if (capturesArrowKeys(current)) return null;
  return nextFocusTarget(rows, current, key === 'ArrowUp');
}
