import { useEffect, useRef } from 'react';
import { PEDAL_SINK_ATTR, capturesArrowKeys } from '@/utils/textEntry';
import { PEDAL_SINK_LABEL } from './pedalKeySinkCopy';
import { SINK_CARET, SINK_VALUE, sinkMayTakeFromControl, sinkShouldHoldFocus, sinkShouldRelease } from './pedalKeySinkLogic';

const SINK_STYLE: React.CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  width: 1,
  height: 1,
  opacity: 0,
  pointerEvents: 'none',
  caretColor: 'transparent',
  fontSize: 16, // below 16px iOS zooms the page on focus
};

const sinkAttrs = { [PEDAL_SINK_ATTR]: '' };

function park(el: HTMLInputElement) {
  if (el.value !== SINK_VALUE) el.value = SINK_VALUE;
  el.setSelectionRange(SINK_CARET, SINK_CARET);
}

/** A hidden text field that holds focus when nothing else does, so a
 *  gamepad-class page-turner pedal (which a web page hears only while a text
 *  field has focus) reaches the viewer's window key listener. Routes nothing
 *  itself: no keydown handler, no preventDefault. */
export function PedalKeySink({ enabled }: { enabled: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  // Was `enabled` false at the last effect run? Starts at the first render's
  // value, so a mount is not a transition.
  const wasEnabled = useRef(enabled);
  // Whether the last user input was a pointer press. useFocusModality cannot say:
  // it stamps an element at focusin, and a programmatic refocus after Escape
  // reads as 'pointer'. Capture phase, so nothing can stop it.
  const lastInputWasPointer = useRef(false);

  useEffect(() => {
    const onPointerDown = () => { lastInputWasPointer.current = true; };
    const onKeyDown = () => { lastInputWasPointer.current = false; };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Only the first sync after `enabled` turns true may take focus from a
    // control (useMenuKeyboard's cleanup has just refocused the ⋯ trigger).
    let justEnabled = enabled && !wasEnabled.current;
    wasEnabled.current = enabled;

    const sync = () => {
      const active = document.activeElement;
      const mayTake = sinkMayTakeFromControl({
        justEnabled,
        lastInputWasPointer: lastInputWasPointer.current,
        activeCapturesArrowKeys: capturesArrowKeys(active),
      });
      justEnabled = false;
      const sinkHasFocus = active === el;
      if (sinkShouldRelease({ enabled, sinkHasFocus })) {
        el.blur();
        return;
      }
      const hold = sinkShouldHoldFocus({
        touchDevice: navigator.maxTouchPoints > 0,
        enabled,
        focusIsFree: !active || active === document.body || sinkHasFocus || mayTake,
        pageVisible: document.visibilityState === 'visible',
      });
      if (hold && !sinkHasFocus) {
        park(el);
        el.focus({ preventScroll: true });
        park(el);
      }
    };

    const onFocusOut = () => {
      clearTimeout(timer);
      timer = setTimeout(sync, 0);
    };

    sync();
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
      document.removeEventListener('focusout', onFocusOut);
      clearTimeout(timer);
    };
  }, [enabled]);

  return (
    <input
      ref={ref}
      type="text"
      inputMode="none"
      tabIndex={-1}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      aria-label={PEDAL_SINK_LABEL}
      defaultValue={SINK_VALUE}
      style={SINK_STYLE}
      onInput={e => park(e.currentTarget)}
      onKeyUp={e => park(e.currentTarget)}
      {...sinkAttrs}
    />
  );
}
