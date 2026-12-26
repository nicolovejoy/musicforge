/** Roving-highlight keyboard navigation for the catalog song grid (#269).
 *  Mirrors SetlistViewer's arrow-key pattern, plus an input-focus guard
 *  the catalog needs that SetlistViewer doesn't (Home's search box autofocuses
 *  on wide Home and must keep taking normal typed input/caret-arrow behavior). */

import { isTextEntryElement } from '@/utils/textEntry';

export type BrowseNavAction =
  | { type: 'move'; index: number }
  | { type: 'open' }
  | { type: 'clear' };

/** Re-exported so existing importers keep working; the definition moved to
 *  utils/textEntry.ts once the viewers needed the same guard (#269). */
export { isTextEntryElement };

/** Next highlighted index for a move in `direction`, clamped to [0, count-1].
 *  Unselected (null) always lands on the first row regardless of direction —
 *  simpler than the "Up wraps to the end" convention and matches Enter/Down
 *  already selecting row 0 first. Clamping (rather than adding then bailing)
 *  also self-heals a stale index left over from a shorter, pre-filter list. */
export function computeNextHighlightIndex(current: number | null, direction: 1 | -1, count: number): number {
  if (current === null) return 0;
  return Math.min(Math.max(current + direction, 0), count - 1);
}

/** Decide what a keydown should do to Browse's roving highlight, or null for no-op.
 *  #981: with Cmd, Ctrl or Alt held (`commandModifier`) the key belongs to the
 *  browser (Cmd-Down scrolls to the bottom, Alt-Left goes back), so it is a no-op.
 *  #1019: only while focus is on the page itself (null, body, html) or inside
 *  `listRoot`; a focused control elsewhere on the page (a Home card, a toggle) keeps its keys.
 *  `chartOpen`: a chart or the Groove Sync follower view is up over the list, and the keys are
 *  its viewer's (Up/Down turn pages there, ruled 2026-12-26), so one press never does two things. */
export function getBrowseNavAction(
  key: string,
  activeElement: Element | null,
  highlightedIndex: number | null,
  count: number,
  commandModifier = false,
  listRoot: Element | null = null,
  chartOpen = false,
): BrowseNavAction | null {
  if (chartOpen || commandModifier || count === 0 || isTextEntryElement(activeElement)) return null;
  if (activeElement) {
    const doc = activeElement.ownerDocument;
    const onPage = activeElement === doc.body || activeElement === doc.documentElement;
    if (!onPage && !listRoot?.contains(activeElement)) return null;
  }

  if (key === 'ArrowDown') return { type: 'move', index: computeNextHighlightIndex(highlightedIndex, 1, count) };
  if (key === 'ArrowUp') return { type: 'move', index: computeNextHighlightIndex(highlightedIndex, -1, count) };
  // A focused button or link inside the list (a card's "N versions", its key chip) takes its own Enter.
  if (key === 'Enter' && activeElement && listRoot?.contains(activeElement) && activeElement.matches('button, a')) return null;
  if (key === 'Enter' && highlightedIndex !== null) return { type: 'open' };
  if (key === 'Escape' && highlightedIndex !== null) return { type: 'clear' };
  return null;
}
