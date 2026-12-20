import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useDialogChrome } from '@/hooks/useDialogChrome';
import { CHART_OPTIONS_MODAL_LAYER } from '@/utils/viewerToolbarLogic';

interface ChartOptionsFrameProps {
  songTitle: string;
  isGenerating: boolean;
  error: string | null;
  onClose: () => void;
  /** #660: docked in a landscape split — a full-height column on the right
   *  beside the chart, with no scrim. Closes by its X, Escape, the viewer
   *  Close, or a tap on the chart (#752; the viewers handle that tap). Default: the centred modal over a scrim. */
  docked?: boolean;
  children: ReactNode;
}

/**
 * The Chart Options shell: scrim, panel, header, live-apply status and the
 * error strip. The controls are the children; their state stays in
 * ChartOptionsModal.
 *
 * #301: clicking the backdrop dismisses, same as the barstock viewer's key
 * picker and iOS light-dismiss. Every change is already applied, so an
 * outside click just closes — nothing is discarded. While a re-render is in
 * flight, dismissal is suppressed (matching the disabled close button) so a
 * failure still has somewhere to surface. Clicks inside the panel stop
 * propagation so they never reach the backdrop.
 *
 * Docked, there is no backdrop: the chart sits beside the panel. A tap on the
 * chart closes the panel and is spent on that (#752, chartTapAction; the
 * viewers intercept it, so this frame needs no onClick). The panel is opaque (the app's normal panel
 * surface) because nothing is under it, so the translucency rule for chrome
 * over a chart (docs/decisions.md 2026-09-18) does not reach it.
 *
 * #760 focus: the modal is a real modal dialog (useDialogChrome): focus moves
 * to its first control on open, Tab and Shift+Tab cycle inside, Escape closes
 * it through the modal stack (dialogStack, the one Escape owner for dialogs;
 * the viewers' routers never see that press), and focus returns to the key
 * chip on close. Docked, it is a side panel, not a modal: focus still moves in
 * on open and back on close, so Tab from the chip lands in the panel first,
 * but nothing is trapped and Escape stays with the viewer's router. Its
 * accessible name is "Chart Options panel" (#770): the exact name "Chart
 * Options" is the key chip's, and nothing else may take it.
 */
export function ChartOptionsFrame({ songTitle, isGenerating, error, onClose, docked = false, children }: ChartOptionsFrameProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogChrome(panelRef, onClose, { modal: !docked });
  return (
    <div
      data-chart-options-frame
      data-docked={docked ? 'true' : undefined}
      role={docked ? 'complementary' : undefined}
      aria-label={docked ? 'Chart Options panel' : undefined}
      className={docked
        ? 'fixed inset-y-0 right-0 z-50 flex'
        // The padding keeps the panel clear of a phone's status bar, home
        // indicator and landscape notch (the page is viewport-fit=cover), and
        // the panel's height is a share of this box, which follows the browser's
        // toolbars where `vh` does not. The layer is over the viewer's toolbar
        // (CHART_OPTIONS_MODAL_LAYER says why).
        : `fixed inset-0 bg-black/80 backdrop-blur-sm ${CHART_OPTIONS_MODAL_LAYER} flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]`}
      onClick={docked ? undefined : () => {
        if (!isGenerating) onClose();
      }}
    >
      <div
        ref={panelRef}
        role={docked ? undefined : 'dialog'}
        aria-modal={docked ? undefined : true}
        aria-labelledby={docked ? undefined : titleId}
        className={docked
          ? 'bg-panel border-l-2 border-line-strong p-6 w-[420px] max-w-[95vw] h-full overflow-y-auto'
          : 'bg-panel rounded-none border-2 border-line-strong p-6 max-w-xl w-full max-h-full overflow-y-auto'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — iOS parity: the song title is the headline (in landscape
            2-up two songs can be on screen; the sheet must say which one).
            It stays at the top while the controls scroll, so the X is always
            in reach on a phone. */}
        <div
          data-chart-options-header
          className="sticky top-0 z-10 bg-panel flex justify-between items-start gap-3 -mx-6 -mt-6 px-6 pt-6 pb-3 mb-1"
        >
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-ink-strong">{songTitle}</h2>
            <p className="text-sm text-ink-muted mt-1">Chart Options</p>
          </div>
          <button
            onClick={onClose}
            // Docked, the X closes during a re-render too, like a chart tap
            // and a key tap (#302, #752); the modal keeps its guard.
            disabled={!docked && isGenerating}
            className="shrink-0 -m-2 p-2 text-ink-muted hover:text-ink-strong transition-colors disabled:opacity-50"
            aria-label="Close"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Live-apply status — light treatment: the form stays visible and
            interactive; further changes coalesce onto the in-flight render. */}
        <div className="mb-4 min-h-[20px]" role="status">
          {isGenerating && (
            <div className="flex items-center gap-3">
              <div className="h-1 flex-1 bg-surface-raised rounded-full overflow-hidden">
                <div className="h-full w-1/2 bg-accent-strong animate-pulse" />
              </div>
              <span className="text-sm text-ink-muted">Updating...</span>
            </div>
          )}
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-500/20 border-2 border-red-500/50 rounded-none text-red-300 text-sm">
            {error}
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
