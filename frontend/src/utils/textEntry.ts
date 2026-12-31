/** Shared focus guards for global key handlers (#269).
 *  Single definition so Browse, the viewers and any future list view agree on
 *  what "the user is typing, keep your hands off" means. */

/** Marks the hidden field a viewer keeps focused so a page-turner pedal's keys
 *  reach the page (PedalKeySink). */
export const PEDAL_SINK_ATTR = 'data-pedal-sink';

/** True for the pedal key sink. It is an `input` only so the pedal's keys have
 *  somewhere to land; nobody is typing in it. */
export function isPedalSink(el: Element | null): boolean {
  return el?.hasAttribute?.(PEDAL_SINK_ATTR) === true;
}

/** True when focus is in a text-entry element — keys must behave natively
 *  there (typing, caret movement), never hijacked into navigation. The pedal
 *  key sink is not one: a focused sink reads as "nothing focused". */
export function isTextEntryElement(el: Element | null): boolean {
  if (isPedalSink(el)) return false;
  const tag = el?.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || (el as HTMLElement | null)?.isContentEditable === true;
}

/** True when the focused element consumes arrow keys itself. Adds `select` to
 *  the text-entry set: a focused dropdown changes value on Up/Down, so a viewer
 *  must not also page. */
export function capturesArrowKeys(el: Element | null): boolean {
  return isTextEntryElement(el) || el?.tagName?.toLowerCase() === 'select';
}
