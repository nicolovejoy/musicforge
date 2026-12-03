/** #309 C1 — who owns Space when a viewer toolbar button has focus.
 *
 *  A button focused by the keyboard (Tab) gets Space as its native
 *  activation, or Space could never open Add to Setlist from the keyboard. A
 *  button left focused by a mouse click or tap does not: a musician who
 *  clicked a toolbar icon and then presses Space means "pause the metronome".
 *
 *  The decision keys on how focus ARRIVED (recorded by useFocusModality), not
 *  on `:focus-visible`: Chromium makes a mouse-clicked button match
 *  `:focus-visible` as soon as any key is pressed — including the very Space
 *  being classified. */

export type InputModality = 'keyboard' | 'pointer';

/** Elements whose native activation Space triggers. */
export function isButtonLike(el: Element | null): boolean {
  if (!el) return false;
  return el.tagName.toLowerCase() === 'button' || el.getAttribute('role') === 'button';
}

/** True when Space should be left to the focused control (the viewer must
 *  not preventDefault or act on it). Unknown arrival → false. Text-entry and
 *  open-modal guards run before this in the viewers' key routers. */
export function spaceActivatesFocusedControl(
  focusArrivedBy: InputModality | null,
  activeElement: Element | null,
): boolean {
  return focusArrivedBy === 'keyboard' && isButtonLike(activeElement);
}
