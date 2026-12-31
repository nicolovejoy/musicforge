import { useEffect, useReducer, useRef, useState } from 'react';
import {
  decidePageCountToast,
  INITIAL_PAGE_COUNT_MEMO,
  PAGE_COUNT_TOAST_FADE_MS,
  PAGE_COUNT_TOAST_HOLD_MS,
  pageCountToastPhase,
  type PageCountInput,
  type PageCountToastPhase,
} from '@/components/pageCountToastLogic';

export interface UsePageCountToastInput extends PageCountInput {
  /** The page on screen, in the viewer's own numbering. Any change dismisses the toast. */
  page: number;
}

export interface UsePageCountToastResult {
  phase: PageCountToastPhase;
  /** The page count the toast names; meaningful while `phase` is not 'hidden'. */
  numPages: number;
}

/**
 * #883, #1021: the "Page 1 of N" toast, shared by PDFViewer and BarstockViewer.
 * Every chart open with pages off screen shows it (decidePageCountToast). The
 * memo of which open has been decided is this viewer's own, so closing a
 * chart and opening it again is a new open. Once shown it holds, fades and goes; a page change,
 * a chart change, any tap (a pointerdown anywhere) or a re-layout that leaves
 * every page on screen hides it at once; a re-layout that still leaves pages
 * off screen updates the count it names. The
 * toast itself takes no pointer events, so the tap still reaches the chart.
 */
export function usePageCountToast({ chartKey, numPages, visiblePages, onFirstPage, page }: UsePageCountToastInput): UsePageCountToastResult {
  const [phase, dispatch] = useReducer(pageCountToastPhase, 'hidden');
  // The open the toast is for. A new object per show, so the hold restarts
  // even when one toast replaces another in the same commit.
  const [shown, setShown] = useState<{ chartKey: string; numPages: number } | null>(null);
  const shownKey = shown?.chartKey ?? null;

  // A page change or a chart change dismisses. Declared before the decision
  // below, so a chart that shows on its first render is not dismissed by its own arrival.
  const lastSeenRef = useRef({ chartKey, page });
  useEffect(() => {
    const last = lastSeenRef.current;
    lastSeenRef.current = { chartKey, page };
    if (last.chartKey !== chartKey || last.page !== page) dispatch('dismiss');
  }, [chartKey, page]);

  const memoRef = useRef(INITIAL_PAGE_COUNT_MEMO);
  useEffect(() => {
    const { memo, show } = decidePageCountToast(memoRef.current, { chartKey, numPages, visiblePages, onFirstPage });
    memoRef.current = memo;
    if (show && chartKey !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the decision needs the memo across renders; it runs once per chart open
      setShown({ chartKey, numPages });
      dispatch('show');
    } else if (chartKey === shownKey && numPages > 0 && numPages <= visiblePages) {
      // A re-layout of the chart it is for left every page on screen.
      dispatch('dismiss');
    }
    // onFirstPage is left out on purpose: the decision is made once, at the render where the count is first known.
  }, [chartKey, numPages, visiblePages, shownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase === 'hidden') return;
    const [event, ms] = phase === 'shown'
      ? ['hold-elapsed', PAGE_COUNT_TOAST_HOLD_MS] as const
      : ['fade-elapsed', PAGE_COUNT_TOAST_FADE_MS] as const;
    const timer = setTimeout(() => dispatch(event), ms);
    return () => clearTimeout(timer);
  }, [phase, shown]);

  useEffect(() => {
    if (phase === 'hidden') return;
    const dismiss = () => dispatch('dismiss');
    window.addEventListener('pointerdown', dismiss, true);
    return () => window.removeEventListener('pointerdown', dismiss, true);
  }, [phase]);

  // While it shows, a re-layout of the same chart re-counts what it names.
  const named = shownKey !== null && chartKey === shownKey && numPages > 0 ? numPages : shown?.numPages ?? 0;
  return { phase, numPages: named };
}
