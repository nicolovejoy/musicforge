/**
 * The pill toggle used by every settings row (#398 review finding 3).
 *
 * Previously copy-pasted as a bare `<div role="switch">` in five places
 * (Settings' metronome auto-start / notation / chart-toolbar rows, the
 * mailing-list rows, and the Metronome modal). A div is not focusable and
 * not labelable, so none of those toggles could be reached or operated from
 * a keyboard, and the surrounding `<label>` had no labelable child, so
 * clicking the row's text did nothing either.
 *
 * A real `<button>` fixes both at once: it is tab-reachable, Space/Enter
 * activate it natively, and it IS labelable, so a wrapping `<label>`
 * forwards a click on the row's text to it. The track/knob classes below are
 * the same ones every call site used, with the two color classes left
 * overridable for the Metronome modal's darker palette.
 *
 * `left-0` on the knob is load-bearing, not decoration. #398 originally
 * carried the classes over verbatim, on the assumption that the button would
 * render pixel-identically to the div — it does not. The knob is `absolute`
 * with no horizontal anchor, so it resolves to its static position: the
 * content-box origin. In a `<div>` that is x=0 and the translate-x math works
 * out; inside a `<button>` the UA centers the anonymous content box, moving
 * the origin to x=20 (the track's midpoint) and shifting both states 20px
 * right — the "on" knob landed at 40..56px in a 40px track, entirely outside
 * it. Measured, not guessed. Anchor the knob explicitly and the translate
 * offsets mean what they say.
 */
interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Accessible name. Omit only when a wrapping <label>'s text is the name. */
  ariaLabel?: string;
  /** Track color when on/off — defaults are the Settings palette. */
  onClass?: string;
  offClass?: string;
  /** Knob color when on. Defaults to `bg-ground` with the default ink track
   *  (the ink token is near-white in dark theme, so a white knob would vanish
   *  on it — the same inversion ChartOptionsModal's tracks use), and to
   *  `bg-white` when the caller supplies its own `onClass`. */
  knobOnClass?: string;
}

const DEFAULT_ON_CLASS = 'bg-ink-strong';

export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  onClass,
  offClass = 'bg-surface-active',
  knobOnClass,
}: ToggleSwitchProps) {
  const trackOn = onClass ?? DEFAULT_ON_CLASS;
  const knobOn = knobOnClass ?? (onClass === undefined ? 'bg-ground' : 'bg-white');
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5 shrink-0 rounded-full relative transition-colors ${
        checked ? trackOn : offClass
      }`}
    >
      <span
        className={`absolute left-0 top-0.5 w-4 h-4 rounded-full shadow transition-transform ${
          checked ? `translate-x-5 ${knobOn}` : 'translate-x-0.5 bg-white'
        }`}
      />
    </button>
  );
}
