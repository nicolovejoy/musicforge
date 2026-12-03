import { useCallback, useEffect, useRef, useState, cloneElement, isValidElement } from 'react';
import type { ReactElement } from 'react';
import { focusArrivedByKeyboard, trackFocusArrival } from '@/utils/focusArrival';

/** Native `title=` tooltips wait on the browser's own (unadjustable) hover
 *  delay — too slow for toolbar icons Nico wants recognizable at a glance
 *  (2026-07-30 feedback). One shared delay constant so every icon feels
 *  consistent and a future tweak is a one-line change. */
export const TOOLTIP_DELAY_MS = 300;

interface TooltipProps {
  /** Tooltip text. Falsy (undefined/empty) renders children with no tooltip
   *  behavior — lets callers keep a conditional title-style expression
   *  (e.g. a reason shown only when a control is disabled) without a branch. */
  label?: string;
  children: ReactElement;
  /** Wrapper span classes. Defaults to `inline-flex` for icon buttons;
   *  pass `"flex w-full"` (or similar) when wrapping a block-level control
   *  so the tooltip doesn't shrink a full-width row down to content size. */
  wrapperClassName?: string;
}

/** Lightweight hover/focus tooltip — desktop-pointer behavior only. A real
 *  touchstart (which precedes the browser's synthetic mouseenter/focus on
 *  tap) permanently disables showing for that instance, so an iPad tap never
 *  gets a delayed popup fighting the actual tap-through. No preventDefault
 *  and no click handling here, so tap-to-activate is untouched. */
export function Tooltip({ label, children, wrapperClassName = 'inline-flex' }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState<'top' | 'bottom'>('bottom');
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const isTouchRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);
  useEffect(() => trackFocusArrival(), []);

  const scheduleShow = useCallback(() => {
    if (isTouchRef.current || !label) return;
    clearTimer();
    timeoutRef.current = setTimeout(() => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      const flip = rect != null && rect.bottom + 32 > window.innerHeight;
      setPosition(flip ? 'top' : 'bottom');
      setVisible(true);
    }, TOOLTIP_DELAY_MS);
  }, [clearTimer, label]);

  // #760: on focus, only a keyboard arrival (Tab, the ⋯ menu's arrows) shows
  // the tooltip. A dialog or menu handing focus back to its opener after a
  // mouse close is a programmatic focus, and its tooltip would sit under the
  // button until something blurred it.
  const handleFocus = useCallback(() => {
    if (focusArrivedByKeyboard()) scheduleShow();
  }, [scheduleShow]);

  const hide = useCallback(() => {
    clearTimer();
    setVisible(false);
  }, [clearTimer]);

  const handleTouchStart = useCallback(() => {
    isTouchRef.current = true;
    clearTimer();
    setVisible(false);
  }, [clearTimer]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, hide]);

  if (!isValidElement(children)) return children;

  const childProps = children.props as Record<string, unknown>;
  const child = label && !childProps['aria-label']
    ? cloneElement(children, { 'aria-label': label } as Record<string, unknown>)
    : children;

  return (
    <span
      ref={wrapperRef}
      className={`relative ${wrapperClassName}`}
      onMouseEnter={scheduleShow}
      onMouseLeave={hide}
      onFocus={handleFocus}
      onBlur={hide}
      onTouchStart={handleTouchStart}
    >
      {child}
      {visible && label && (
        // `text-ink-panel`, not `text-ink-strong` (#719): inside a viewer's
        // `.viewer-floating-ink` scope the strong tier is dark ink for the
        // white sheet beneath, while `bg-panel` stays the studio's opaque dark
        // panel — the Share with band tooltip was a black box. The panel ink
        // token is the one the floating scopes never re-point.
        <span
          role="tooltip"
          className={`pointer-events-none absolute left-1/2 z-[80] -translate-x-1/2 whitespace-nowrap rounded border border-line-strong bg-panel px-2 py-1 text-xs text-ink-panel shadow-xl ${
            position === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
          }`}
        >
          {label}
        </span>
      )}
    </span>
  );
}
