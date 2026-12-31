/**
 * #883, #1021: a brief "Page 1 of N" toast when a chart opens with more pages
 * than the viewer shows at once, so the reader knows there is another page.
 * Every such open shows it, whatever the chart before had (ruled 2026-11-20;
 * until then it showed only when the count differed from the previous
 * chart's). BarStock shows one page in every orientation, the PDF viewer two
 * side by side in landscape. Shared by PDFViewer and BarstockViewer through
 * usePageCountToast; this file holds the pure decisions.
 */

/** How long the toast stays fully visible before it starts to fade. */
export const PAGE_COUNT_TOAST_HOLD_MS = 1500;
/** The fade-out, matched by the component's opacity transition. */
export const PAGE_COUNT_TOAST_FADE_MS = 400;

/** What the toast remembers across chart opens. */
export interface PageCountMemo {
  /** The chart whose open has been decided, so a re-layout is not a new open. */
  decidedKey: string | null;
}

export const INITIAL_PAGE_COUNT_MEMO: PageCountMemo = { decidedKey: null };

export interface PageCountInput {
  /** Identifies one chart open; null while nothing is open. */
  chartKey: string | null;
  /** The open chart's page count; 0 while it is not known yet. */
  numPages: number;
  /** How many pages the viewer shows at once (1, or 2 for a PDF pair in landscape). */
  visiblePages: number;
  /** The chart is on its first page. Default true. An arrival at the last page shows no "Page 1 of N". */
  onFirstPage?: boolean;
}

/**
 * Whether this input opens the toast, and the memo to keep. A chart is
 * decided once, when its page count is first known: it shows when the chart
 * has more pages than the viewer shows at once. Later counts for the same
 * chart (a re-layout) are not a new open.
 */
export function decidePageCountToast(
  memo: PageCountMemo,
  { chartKey, numPages, visiblePages, onFirstPage }: PageCountInput,
): { memo: PageCountMemo; show: boolean } {
  if (chartKey === null || numPages <= 0 || chartKey === memo.decidedKey) return { memo, show: false };
  return { memo: { decidedKey: chartKey }, show: numPages > visiblePages && (onFirstPage ?? true) };
}

export type PageCountToastPhase = 'hidden' | 'shown' | 'fading';
export type PageCountToastEvent = 'show' | 'hold-elapsed' | 'fade-elapsed' | 'dismiss';

/** The toast's life: shown → fading after the hold → hidden after the fade; a tap or page change hides it at once. */
export function pageCountToastPhase(phase: PageCountToastPhase, event: PageCountToastEvent): PageCountToastPhase {
  switch (event) {
    case 'show': return 'shown';
    case 'hold-elapsed': return phase === 'shown' ? 'fading' : phase;
    case 'fade-elapsed': return phase === 'fading' ? 'hidden' : phase;
    case 'dismiss': return 'hidden';
  }
}
