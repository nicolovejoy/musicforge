/** What the sink holds, with the caret parked in the middle, so an arrow in
 *  either direction always has somewhere to go. Not known from the device
 *  runs: whether an empty field, or a caret at the end, still gets the key. */
export const SINK_VALUE = '\u00a0\u00a0\u00a0\u00a0'; // four no-break spaces
export const SINK_CARET = 2;

export interface SinkFocusInput {
  /** navigator.maxTouchPoints > 0 */
  touchDevice: boolean;
  /** The viewer's say: false under a modal, a menu or the follower view. */
  enabled: boolean;
  /** document.activeElement is body, null or the sink itself, or the viewer
   *  was just re-enabled by a tap and a control that is not an arrow-key field
   *  holds focus (see `sinkMayTakeFromControl`). */
  focusIsFree: boolean;
  /** document.visibilityState === 'visible' */
  pageVisible: boolean;
}

/** True when the sink should hold focus now. */
export function sinkShouldHoldFocus(i: SinkFocusInput): boolean {
  return i.touchDevice && i.enabled && i.focusIsFree && i.pageVisible;
}

/** True when the sink holds focus and must give it up (the viewer disabled it). */
export function sinkShouldRelease(i: { enabled: boolean; sinkHasFocus: boolean }): boolean {
  return !i.enabled && i.sinkHasFocus;
}

/** The one exception to "the sink never takes focus from a real element": the
 *  moment the viewer re-enables it (a menu, modal or cover just closed), a
 *  control that is not an arrow-key field may hold focus only because the close
 *  handed it back (useMenuKeyboard refocuses the ⋯ trigger first). A close by
 *  tap or click gives the sink the focus; a close by key (Escape) leaves it. */
export function sinkMayTakeFromControl(i: {
  /** `enabled` went from false to true in this render. */
  justEnabled: boolean;
  /** The last user input before now was a pointer press, not a key. */
  lastInputWasPointer: boolean;
  /** capturesArrowKeys(document.activeElement): an input, textarea,
   *  contenteditable or select. */
  activeCapturesArrowKeys: boolean;
}): boolean {
  return i.justEnabled && i.lastInputWasPointer && !i.activeCapturesArrowKeys;
}
