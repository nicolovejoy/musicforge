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
  /** document.activeElement is body, null, or the sink itself. */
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
