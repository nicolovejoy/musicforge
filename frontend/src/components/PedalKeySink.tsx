import { useEffect, useRef } from 'react';
import { PEDAL_SINK_ATTR } from '@/utils/textEntry';
import { PEDAL_SINK_LABEL } from './pedalKeySinkCopy';
import { SINK_CARET, SINK_VALUE, sinkShouldHoldFocus, sinkShouldRelease } from './pedalKeySinkLogic';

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

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const sync = () => {
      const active = document.activeElement;
      const sinkHasFocus = active === el;
      if (sinkShouldRelease({ enabled, sinkHasFocus })) {
        el.blur();
        return;
      }
      const hold = sinkShouldHoldFocus({
        touchDevice: navigator.maxTouchPoints > 0,
        enabled,
        focusIsFree: !active || active === document.body || sinkHasFocus,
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
