import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useAutoHide, type UseAutoHideOptions, type UseAutoHideResult } from './useAutoHide';
import { classifyViewerTap, isInViewerToolbar, toolbarTapAction } from '@/components/toolbarVisibilityLogic';
import { focusArrivedByKeyboard, trackFocusArrival } from '@/utils/focusArrival';

export interface UseViewerChromeOptions extends UseAutoHideOptions {
  /**
   * True while the viewer sits under another surface (the Groove Sync follower
   * view): its chrome then ignores clicks and focus. Read at event time.
   */
  covered?: () => boolean;
  /**
   * Whether a click on a `[data-measure-start]` row is the row's own action
   * (BarStock arms, jumps or scrolls the metronome) rather than a chart click.
   * Read at click time. Defaults to never (the PDF viewer has no rows).
   */
  rowsAreActions?: () => boolean;
}

/**
 * The chart viewers' toolbar chrome (#853): the one copy of the wiring both
 * PDFViewer and BarstockViewer call, on top of useAutoHide's idle timer.
 *
 * - A click on the chart toggles the chrome: hidden → show and arm the timer,
 *   visible → hide now (classifyViewerTap / toolbarTapAction, #676). A click on
 *   the toolbar, a panel, Close or a row that acts is not a chart click.
 * - Mouse movement over the chart does nothing. It used to reveal, so a desktop
 *   click moved the pointer first (show) and then toggled (hide) and read
 *   inverted (#853). With nothing revealing on mousemove, the compatibility
 *   mousemove a touch tap fires needs no guard either.
 * - A mouse pointer resting on the visible toolbar (or a menu nested in it)
 *   holds it up; the base delay runs from when the pointer leaves. It keys on
 *   pointer events with `pointerType === 'mouse'`, never on mouseover or
 *   mousemove, which a touch tap fires too. It never reveals a hidden toolbar.
 * - No key press reveals. Paging stays keyboard (desktop) and swipe (touch),
 *   and neither touches the chrome. A keyboard user reaches it by Tab: focus
 *   arriving on a toolbar control by a navigation key (focusArrival) shows it
 *   and keeps it up while focus stays inside; it fades the base delay after
 *   focus leaves. A pointer press drops that keep, so a clicked button that
 *   keeps focus does not pin the toolbar.
 *
 * The caller's `canHide` still guards the timer (menus, the note panel), and
 * the menu-dismiss `swallowNextClick` and the docked Chart Options capture
 * listener stay in the viewers: both stop the click before it reaches this
 * hook's bubble-phase listener.
 */
export function useViewerChrome(delayMs: number, options: UseViewerChromeOptions = {}): UseAutoHideResult {
  const { extendMs, canHide, covered, rowsAreActions, startHidden } = options;

  const canHideRef = useRef(canHide);
  const coveredRef = useRef(covered);
  const rowsAreActionsRef = useRef(rowsAreActions);

  // Set when a Tab (or menu arrow) lands focus in the toolbar; cleared when
  // focus leaves it or on any pointer press.
  const keyboardFocusInToolbarRef = useRef(false);
  // The toolbar element a mouse pointer is resting on; cleared when the pointer
  // leaves it or presses elsewhere.
  const mouseOverToolbarRef = useRef<Element | null>(null);

  const canHideChrome = useCallback(() => {
    // Checked against the live focus too, in case the focused control was
    // removed without a focusout.
    if (keyboardFocusInToolbarRef.current && isInViewerToolbar(document.activeElement)) return false;
    // Not while covered, or after the toolbar left the document under the pointer.
    const resting = mouseOverToolbarRef.current;
    if (resting?.isConnected && !coveredRef.current?.()) return false;
    return !canHideRef.current || canHideRef.current();
  }, []);

  const chrome = useAutoHide(delayMs, { extendMs, canHide: canHideChrome, startHidden });

  // Read by the timer's guard and the listeners below, whose closures are
  // built once; refreshed after every render, before any input can land.
  const visibleRef = useRef(chrome.visible);
  const showRef = useRef(chrome.show);
  const hideRef = useRef(chrome.hide);
  useLayoutEffect(() => {
    canHideRef.current = canHide;
    coveredRef.current = covered;
    rowsAreActionsRef.current = rowsAreActions;
    visibleRef.current = chrome.visible;
    showRef.current = chrome.show;
    hideRef.current = chrome.hide;
  });

  useEffect(() => {
    trackFocusArrival();
    const isCovered = () => !!coveredRef.current?.();

    const handleClick = (e: MouseEvent) => {
      if (isCovered()) return;
      const target = classifyViewerTap(e.target, { rowsAreActions: rowsAreActionsRef.current?.() ?? false });
      const action = toolbarTapAction(visibleRef.current, target);
      if (action === 'hide') hideRef.current();
      else if (action === 'show') showRef.current();
    };
    const handleFocusIn = (e: FocusEvent) => {
      if (isCovered()) return;
      if (!isInViewerToolbar(e.target) || !focusArrivedByKeyboard()) return;
      keyboardFocusInToolbarRef.current = true;
      showRef.current();
    };
    const handleFocusOut = (e: FocusEvent) => {
      if (!keyboardFocusInToolbarRef.current) return;
      if (isInViewerToolbar(e.relatedTarget)) return;
      keyboardFocusInToolbarRef.current = false;
      // The base delay runs from when focus leaves.
      showRef.current();
    };
    const handlePointerDown = (e: PointerEvent) => {
      keyboardFocusInToolbarRef.current = false;
      // A press outside the toolbar means the pointer is not resting on it.
      if (!isInViewerToolbar(e.target)) mouseOverToolbarRef.current = null;
    };
    const handlePointerOver = (e: PointerEvent) => {
      if (isCovered() || e.pointerType !== 'mouse' || !isInViewerToolbar(e.target)) return;
      mouseOverToolbarRef.current = e.target as Element;
    };
    const handlePointerOut = (e: PointerEvent) => {
      if (!mouseOverToolbarRef.current || e.pointerType !== 'mouse') return;
      if (isInViewerToolbar(e.relatedTarget)) return;
      mouseOverToolbarRef.current = null;
      // The base delay runs from when the pointer leaves, but only on a toolbar
      // that is still up: one that faded under the pointer (a stale hold) stays
      // hidden. A mouse never reveals it.
      if (visibleRef.current) showRef.current();
    };

    window.addEventListener('click', handleClick);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointerover', handlePointerOver);
    document.addEventListener('pointerout', handlePointerOut);
    return () => {
      window.removeEventListener('click', handleClick);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
    };
  }, []);

  return chrome;
}
