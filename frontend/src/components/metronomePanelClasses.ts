/**
 * The metronome panel's shared control shapes (design:
 * docs/superpowers/specs/2026-12-27-metronome-redesign-design.md). Every one
 * is at least 44 px: the panel's rule for the sheet, the column and the modal.
 * Colours are appearance tokens, so the same classes read on the studio
 * ground (the chart viewers) and on paper (SongForge).
 */

/** A square bordered button with a word in it (Tap, Reset, Show more). */
export const PANEL_BTN =
  'min-h-11 min-w-11 px-3 border-2 border-line text-ink-strong rounded-none flex items-center justify-center';

/** A square bordered 44 px icon button (−, +, Mute, Full volume). */
export const PANEL_ICON_BTN =
  'h-11 w-11 shrink-0 border-2 border-line text-ink-strong rounded-none flex items-center justify-center';

/** The caption over a group of options. */
export const PANEL_LABEL = 'text-xs text-ink-muted mb-1.5 uppercase tracking-wide';

/** One option's shape; its colours come from `choiceClasses`. */
export const PANEL_CHOICE = 'min-h-11 px-1 text-sm rounded-none border-2 transition-all';

/** A switch and its words: the row is the 44 px target. */
export const PANEL_SWITCH_ROW = 'flex min-h-11 items-center gap-2.5 cursor-pointer select-none';
