import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';
import { PAGE_COUNT_TOAST_FADE_MS, type PageCountToastPhase } from './pageCountToastLogic';
import { pageCountToastText } from './pageCountToastCopy';

interface PageCountToastProps {
  phase: PageCountToastPhase;
  numPages: number;
}

/**
 * #883: "Page 1 of N", large and centred over the chart, for a moment after a
 * multi-page chart opens (usePageCountToast decides and times it). Chart
 * chrome, so the surface is the translucent viewer wash (docs/decisions.md
 * 2026-09-18) and legibility comes from the foreground: the dark floating ink
 * (the centre of either viewer is the white sheet) with its halo. Takes no
 * pointer events. The live region stays mounted so the text is announced.
 */
export function PageCountToast({ phase, numPages }: PageCountToastProps) {
  return (
    <div aria-live="polite" className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none print:hidden">
      {phase !== 'hidden' && (
        <div
          data-testid="page-count-toast"
          data-phase={phase}
          className={`viewer-floating-ink ${VIEWER_CHROME_BACKDROP} viewer-floating-halo rounded-2xl border-2 border-line px-8 py-4 text-4xl sm:text-5xl font-semibold text-ink-strong tabular-nums transition-opacity ease-out ${
            phase === 'fading' ? 'opacity-0' : 'opacity-100'
          }`}
          style={{ transitionDuration: `${PAGE_COUNT_TOAST_FADE_MS}ms` }}
        >
          {pageCountToastText(numPages)}
        </div>
      )}
    </div>
  );
}
