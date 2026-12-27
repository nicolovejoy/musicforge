/**
 * The "this note did not save" mark (decision N3).
 *
 * ONE treatment, on every note affordance that survives the editor closing: a
 * small filled warning circle pinned to the icon's corner, in the danger token.
 *
 * Why an overlaid glyph rather than recolouring the icon. The app's accent
 * orange ALREADY means "this song has a note" — it is what the filled note icon
 * and the PDF badge are drawn in — so any tint of that same glyph would be read
 * as a shade of "has a note", which is the one thing it must not say. A separate
 * mark in the platform's danger colour is unambiguous at a glance, costs no
 * layout, and adds no words: at a gig nobody reads chrome, they notice that
 * something is red.
 *
 * `aria-hidden`, on purpose. The affordance it decorates carries the whole
 * statement in its own label ("… — not saved"), and a second announcement from
 * a decorative glyph would just make a screen reader say it twice.
 *
 * The retired iOS app drew the same thing with `exclamationmark.circle.fill` in `.red` on the
 * badge, the toolbar note button and the setlist row button — see
 * its `NoteWarningMark.swift`.
 */
import { PiWarningCircleFill } from 'react-icons/pi';

interface NoteWarningMarkProps {
  /** Tailwind position/size overrides for the affordance this sits on. */
  className?: string;
}

export function NoteWarningMark({ className }: NoteWarningMarkProps) {
  return (
    <PiWarningCircleFill
      aria-hidden="true"
      data-testid="note-warning-mark"
      // The drop shadow is not decoration: on the PDF viewer this sits over
      // white sheet music, where a small red glyph on white is exactly as
      // invisible as the toolbar's own icons would be without their pill.
      className={`pointer-events-none text-danger drop-shadow-[0_0_1px_rgba(0,0,0,0.55)] ${
        className ?? 'absolute -bottom-0.5 -right-0.5 text-[0.7rem]'
      }`}
    />
  );
}
