import { useCallback, useEffect, useRef, useState } from 'react';
import { navHideDelay } from '@/components/pdfViewerLogic';

export interface UseAutoHideOptions {
  /**
   * Extra ms granted on top of `delayMs` when `extend()` is called instead
   * of `show()` — e.g. the user touched the toolbar itself rather than
   * merely moving the mouse over the chart. Defaults to 0 (no extension).
   */
  extendMs?: number;
  /**
   * Checked when the hide timer fires. Returning false skips hiding this
   * cycle and leaves the element visible until the next interaction rearms
   * the timer (mirrors the toolbar's guard against hiding while an anchored
   * overlay — the metronome panel, a note editor — is open).
   *
   * Extracted from PDFViewer.tsx: pass a callback that reads live refs
   * rather than closed-over state. This hook's own effect that arms the
   * very first timer runs once on mount (`[]` deps, matching the original),
   * so a plain state value captured here would go stale exactly the way the
   * original bug did — see PDFViewer.tsx's comment on
   * `showMetronomeOverlayRef`/`showNotePanelRef` for the full story.
   */
  canHide?: () => boolean;
  /**
   * Start hidden, with no timer armed; the first `show()` brings it up as
   * usual. Read on mount only. Defaults to false (start visible).
   */
  startHidden?: boolean;
}

export interface UseAutoHideResult {
  /** Whether the hideable element should currently be shown. */
  visible: boolean;
  /** Show and (re)start the hide timer at the base delay. Call on any interaction. */
  show: () => void;
  /**
   * Show and grant `extendMs` beyond the base delay, measured from now. Call
   * when the interaction is with the hideable element itself (e.g. a tap on
   * the toolbar pill), as opposed to a generic page interaction.
   */
  extend: () => void;
  /**
   * Hide now and drop any pending timer or extension (#676: a tap on the
   * chart hides the toolbar at once). Unconditional — `canHide` guards the
   * timer, not an explicit ask. The next `show` starts fresh at the base delay.
   */
  hide: () => void;
  /**
   * Show and arm at the base delay, dropping any extension a toolbar touch
   * granted (#676: a panel opened from the toolbar should not linger for the
   * touch that opened it).
   */
  restart: () => void;
}

/**
 * Inactivity auto-hide with touch-extension, extracted from PDFViewer.tsx's
 * toolbar block (#469). Pure extraction — no behaviour change from the
 * original `inactivityTimerRef`/`resetInactivityTimer`/`extendNavLinger`
 * trio; `navHideDelay` (pdfViewerLogic.ts) still owns the actual timing math.
 */
export function useAutoHide(delayMs: number, options: UseAutoHideOptions = {}): UseAutoHideResult {
  const { extendMs = 0, canHide, startHidden = false } = options;

  const [visible, setVisible] = useState(!startHidden);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const extendedUntilRef = useRef<number | null>(null);
  // Keep the latest delayMs/canHide reachable from the setTimeout callback
  // without re-arming on every render (the callback itself is only ever
  // (re)created when `arm` below changes identity, which stays stable across
  // re-renders unless delayMs itself changes).
  const canHideRef = useRef(canHide);
  canHideRef.current = canHide;

  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const arm = useCallback(() => {
    clear();
    timerRef.current = setTimeout(() => {
      if (!canHideRef.current || canHideRef.current()) {
        setVisible(false);
        // Next appearance starts fresh at the base delay.
        extendedUntilRef.current = null;
      }
    }, navHideDelay(Date.now(), extendedUntilRef.current, delayMs));
  }, [clear, delayMs]);

  const show = useCallback(() => {
    setVisible(true);
    arm();
  }, [arm]);

  const extend = useCallback(() => {
    extendedUntilRef.current = Date.now() + delayMs + extendMs;
    show();
  }, [show, delayMs, extendMs]);

  const restart = useCallback(() => {
    extendedUntilRef.current = null;
    show();
  }, [show]);

  const hide = useCallback(() => {
    clear();
    extendedUntilRef.current = null;
    setVisible(false);
  }, [clear]);

  // Arm the initial timer on mount only, matching the original effect's `[]`
  // deps — re-running this on every delayMs change would restart the clock
  // any time an unrelated re-render happened to change props.
  useEffect(() => {
    if (!startHidden) arm();
    return clear;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { visible, show, extend, hide, restart };
}
