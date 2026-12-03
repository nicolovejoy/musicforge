import { useCallback, useEffect, useRef } from 'react';
import type { InputModality } from '@/components/focusModalityLogic';
import { NAVIGATION_KEYS } from '@/utils/focusArrival';

/**
 * #309 C1: records how focus reached each element — the last input before
 * the `focusin` was a pointerdown or a keydown (both capture phase on
 * `document`, so they run before anything can stop them). The stamp is taken
 * at focusin and never refreshed by a later key press, which is the whole
 * point: reading `:focus-visible` at Space keydown time is wrong in Chromium.
 *
 * Only Tab / Shift+Tab (and, #760, ArrowDown / ArrowUp, which move focus
 * through the open ⋯ menu) is keyboard ARRIVAL (final review I-2). A focus that
 * follows any other key — useDialogChrome restoring the opener after Escape,
 * or a modal's initial focus after Space opened it — is not the user
 * navigating there, so it keeps the element's existing stamp ('pointer' if it
 * has none). Stamping it 'keyboard' made Space re-open a mouse-opened modal
 * on every press instead of pausing the metronome. A pointer arrival always
 * stamps 'pointer'.
 *
 * Returns a stable reader: `focusArrivedBy(el)` → 'keyboard' | 'pointer' |
 * null (focused before this hook was listening, or never focused).
 */
export function useFocusModality(): (el: Element | null) => InputModality | null {
  const stamps = useRef(new WeakMap<Element, InputModality>());

  useEffect(() => {
    // 'other': a non-navigation key, or no input yet since mount.
    let last: InputModality | 'other' = 'other';
    const onPointerDown = (e: PointerEvent) => {
      last = 'pointer';
      // Clicking the element that already has focus fires no focusin, so a
      // Tab-then-click button would otherwise keep its keyboard stamp.
      const active = document.activeElement;
      if (active && e.target instanceof Node && active.contains(e.target)) stamps.current.set(active, 'pointer');
    };
    const onKeyDown = (e: KeyboardEvent) => { last = NAVIGATION_KEYS.has(e.key) ? 'keyboard' : 'other'; };
    const onFocusIn = (e: FocusEvent) => {
      if (!(e.target instanceof Element)) return;
      if (last !== 'other') stamps.current.set(e.target, last);
      else if (!stamps.current.has(e.target)) stamps.current.set(e.target, 'pointer');
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, []);

  return useCallback((el: Element | null) => (el ? stamps.current.get(el) ?? null : null), []);
}
