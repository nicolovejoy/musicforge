/**
 * useSetlistNotePanel (#742) — the state behind a viewer's "Setlist note"
 * control and panel, shared by the PDF viewer and the paged BarStock viewer.
 *
 * Owns: whether the panel is open; its reset when the song changes (a
 * setlist page-through reuses the viewer); the outside-tap dismissal; the
 * N3 warning (text the store refused, with the editor closed); and a ref
 * mirror of `open` for closures the viewers build once (the auto-hide
 * hook's `canHide`). The viewer keeps: the `openSurface('note-panel')`
 * plumbing (one floating surface at a time, #626), `modalOpen` for the
 * keyboard router, and the badge's `suppressed` / `warned` props.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { GigNoteState } from './useGigNote';
import { useNoteFailureWarning } from './useNoteFailureWarning';
import { swallowNextClick } from '@/components/metronomeDismissLogic';
import {
  setlistNoteAvailable,
  setlistNoteLabel,
  setlistNoteState,
  setlistNoteWarningQueries,
  type SetlistNoteState,
} from '@/components/setlistNoteLogic';

export interface SetlistNotePanelState {
  gigNote: GigNoteState;
  /** Whether the panel is up. */
  open: boolean;
  setOpen: (open: boolean) => void;
  /**
   * Mirror of `open` for closures built once. useAutoHide arms its first
   * timer on mount (`[]` deps internally), so a `canHide` closure that read
   * the boolean directly would close over its INITIAL-render value (false)
   * forever — exactly the bug this used to be: open the note panel, stop
   * touching the screen (typing on a software keyboard fires no mousemove /
   * touchstart / click on the page), and NAV_HIDE_MS later the toolbar
   * silently opacity-0'd out from under a still-open editor. Reading
   * `.current` always sees the latest value no matter when the closure that
   * reads it was created.
   */
  openRef: RefObject<boolean>;
  /** #603 reader gate: whether the control renders at all. */
  available: boolean;
  state: SetlistNoteState;
  /** N3: the band note is holding text the store refused. */
  warning: boolean;
  /** The control's accessible name. */
  label: string;
}

export function useSetlistNotePanel(gigNote: GigNoteState, resetKey: string): SetlistNotePanelState {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  // Keep the ref current every render so a timer armed by a handler that is
  // itself only ever (re)created once reads live state.
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Paging to the next setlist song reuses the viewer, so an open note panel
  // would otherwise stay up showing the new song's note in an editor the user
  // opened for the previous one.
  useEffect(() => {
    setOpen(false); // eslint-disable-line react-hooks/set-state-in-effect -- reset on song change (setlist page-through reuses this viewer)
  }, [resetKey]);

  // Tapping the sheet dismisses the note panel — the ordinary gesture for
  // "done reading this". It needs its own handler because the panel does not
  // close on blur (#288 autosave: saving is not leaving, and closing on blur
  // would tear the editor down the moment you reach for Undo).
  // `data-note-panel` covers BOTH the toolbar button and the popover, so
  // pressing the button is a toggle rather than a close-then-reopen. #676:
  // the dismissing tap is spent on the dismissal — its click must not reach
  // the window listener as a chart tap and hide the toolbar too (one action
  // per tap), so it is swallowed, as the metronome's is.
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-note-panel]')) {
        swallowNextClick(document);
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const state = setlistNoteState(gigNote.loading, gigNote.hasNote);
  const warning = useNoteFailureWarning(setlistNoteWarningQueries(gigNote));

  return {
    gigNote,
    open,
    setOpen,
    openRef,
    available: setlistNoteAvailable(gigNote),
    state,
    warning,
    label: setlistNoteLabel(state, warning),
  };
}
