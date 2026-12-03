/** Shared focus guards for global key handlers (#269).
 *  Single definition so Browse, the viewers and any future list view agree on
 *  what "the user is typing, keep your hands off" means. */

/** True when focus is in a text-entry element — keys must behave natively
 *  there (typing, caret movement), never hijacked into navigation. */
export function isTextEntryElement(el: Element | null): boolean {
  const tag = el?.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || (el as HTMLElement | null)?.isContentEditable === true;
}

/** True when the focused element consumes arrow keys itself. Adds `select` to
 *  the text-entry set: a focused dropdown changes value on Up/Down, so a viewer
 *  must not also page. */
export function capturesArrowKeys(el: Element | null): boolean {
  return isTextEntryElement(el) || el?.tagName?.toLowerCase() === 'select';
}
