/**
 * SetlistNoteSurface (#742) — the "Setlist note" control and panel, shared by
 * the PDF viewer and the paged BarStock viewer. Extracted from PDFViewer.tsx
 * (#290, #296, #603, #611, #627, #676); the behaviour is the PDF viewer's.
 *
 * Two pieces, because the panel is not the control's child:
 *
 *   SetlistNoteMenuItem  the ⋯ row (the toolbar row no longer carries a
 *                        Setlist note button)
 *   SetlistNotePanel     the editor, portaled to <body>
 *
 * #611: the panel is a SIBLING of the menu item, never its child, so that it
 * stays rendered after the menu closes. The trigger keeps the #603 reader
 * gate (`canEdit || hasNote`); the panel itself needs only somewhere to
 * point, so that an already-open panel survives ownership being lost
 * mid-session (it says so, rather than vanishing).
 *
 * State comes in as one object from `useSetlistNotePanel`; the viewer owns
 * the open/close plumbing (`openSurface('note-panel')`, one floating surface
 * at a time).
 */
import { createPortal } from 'react-dom';
import { PiNotePencilBold, PiNotePencilFill, PiXBold } from 'react-icons/pi';
import { GigNote } from './GigNote';
import { NoteStack } from './NoteStack';
import { NoteWarningMark } from './NoteWarningMark';
import { floatingSurfaceHost } from './metronomeDismissLogic';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import type { SetlistNotePanelState } from '@/hooks/useSetlistNotePanel';
import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';

interface TriggerProps {
  note: SetlistNotePanelState;
  /** Open the panel through the viewer's `openSurface('note-panel')`. */
  onOpen: () => void;
}

/**
 * The ⋯ menu row. The note is menu-only: it has no toolbar-row button. A note
 * the store refused carries the N3 mark on the row's icon (#872); the label
 * says "not saved" for a screen reader.
 */
export function SetlistNoteMenuItem({ note, onOpen, className }: TriggerProps & { className: string }) {
  return (
    <button onClick={onOpen} className={className} aria-label={note.label}>
      <span className="relative inline-flex">
        {note.state === 'has' ? <PiNotePencilFill className="text-accent" /> : <PiNotePencilBold />}
        {note.warning && <NoteWarningMark />}
      </span>
      <span className="text-sm">Setlist note</span>
    </button>
  );
}

interface PanelProps {
  note: SetlistNotePanelState;
  /** Named in the panel: it is detached from the toolbar that shows the title. */
  songTitle: string | undefined;
}

/**
 * The note panel, portaled to <body> (the fullscreen element while fullscreen
 * is active, #627), not rendered where the button lives: both viewers' rows
 * carry `backdrop-blur-sm`, and a `backdrop-filter` ancestor becomes the
 * containing block for a `position: fixed` descendant (same rule as
 * `transform`) — so without the portal, "fixed" here meant "fixed to the
 * PILL", not the screen, and the sheet below rendered near the pill's own
 * (small) box instead of spanning the viewport. The portal escapes that.
 *
 * Below `sm` this is a bottom sheet pinned to the screen edges, not a
 * dropdown anchored to the button. The button is not the row's rightmost
 * element, so a fixed-width popover anchored via `right: 0` on the button's
 * own wrapper can and does run off the LEFT edge of a narrow screen — at
 * 390px this measured left:-64px, fully off-screen. A bottom sheet pins to
 * the viewport instead of the button, and `max-h-[75vh]` + `overflow-y-auto`
 * keeps it reachable even when its own content (or a keyboard eating the
 * bottom of the screen) would otherwise push part of it out of view.
 *
 * `sm:` switches to a small panel near the toolbar's own corner rather than
 * an exact per-button anchor: as a body-level sibling there is no CSS-only
 * way to anchor to the button's position without measuring it in JS.
 *
 * Translucent like every other panel over the chart (docs/decisions.md
 * 2026-09-18): the music reads through it. The ink is `viewer-floating-ink`
 * (dark) in both viewers — the panel sits over the white sheet in each (the
 * PDF page; the BarStock paged viewer's page), the ground the dark ink was
 * measured on. A contrast failure on either ground is fixed in the
 * foreground, never by deepening this backdrop.
 */
export function SetlistNotePanel({ note, songTitle }: PanelProps) {
  // Best-effort keyboard clearance for the mobile bottom sheet — see
  // useKeyboardInset for why this cannot be device-verified in this repo.
  const keyboardInset = useKeyboardInset();
  const { gigNote } = note;
  if (!note.open || !gigNote.target) return null;
  return createPortal(
    <div
      // `data-note-panel` is re-declared here (in addition to the button's
      // wrapper) because the portal breaks the DOM ancestry the outside-click
      // handler's `closest()` walks — without it, every click inside the
      // portaled panel would read as "outside" and close it immediately.
      data-note-panel
      data-ground="studio"
      className={`fixed inset-x-0 bottom-0 z-[80] max-h-[75vh] overflow-y-auto viewer-floating-ink ${VIEWER_CHROME_BACKDROP} border-t-2 border-line-strong rounded-t-2xl shadow-xl p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-auto sm:left-auto sm:right-4 sm:top-[calc(env(safe-area-inset-top,0px)+7.25rem)] sm:max-h-[70vh] sm:w-[320px] sm:max-w-[80vw] sm:rounded-none sm:border-2 sm:pb-3`}
      // 0/undefined everywhere this can be tested, so it can only help,
      // never regress, the covered behavior.
      style={keyboardInset ? { transform: `translateY(-${keyboardInset}px)` } : undefined}
    >
      {/* The panel stays open while a note autosaves — closing it is a
          separate act (the button, the X below, Escape, an outside tap, or
          paging to another song). Any pending write is flushed when the
          editor unmounts, so closing never discards typing.

          The setlist note does not open straight into its editor: readers
          need a safe read-only view, and even the owner should not get a
          caret merely by checking the note.

          A dedicated X sits in its own row rather than beside the title, so
          the title can still use the panel's full width to truncate long
          titles instead of competing with a fixed-width button for space. It
          is a plain setOpen(false) like every other dismissal path — no flush
          logic of its own, because GigNote's unmount cleanup already flushes
          any pending write. */}
      <div className="flex justify-end mb-1">
        <button
          type="button"
          onClick={() => note.setOpen(false)}
          className="p-1 -m-1 hover:bg-black/20 rounded-full transition-colors"
          aria-label="Close the note panel"
        >
          <PiXBold className="text-ink-muted text-sm" />
        </button>
      </div>
      {/* #296: the private ("Mine") tier is no longer rendered. */}
      <NoteStack
        songTitle={songTitle}
        band={
          <GigNote
            target={gigNote.target}
            note={gigNote.note}
            canEdit={gigNote.canEdit}
            loading={gigNote.loading}
            variant="panel"
            onDismiss={() => note.setOpen(false)}
          />
        }
        mine={null}
      />
    </div>,
    // #627: fullscreen promotes the viewer root into the top layer, where a
    // <body> child is hidden behind it. Host the panel in the fullscreen
    // element while one is active (the metronome's choice too). The viewers
    // re-render on `fullscreenchange`, so this is re-read — and the panel
    // re-hosted — on every transition.
    floatingSurfaceHost(document)
  );
}
