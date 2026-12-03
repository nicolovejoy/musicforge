/**
 * The "Setlist note" control's decisions (#290 band note; #742 shared by the
 * PDF viewer and the paged BarStock viewer).
 *
 * Pure. The viewers render the answers through `SetlistNoteSurface.tsx` and
 * wire the state through `useSetlistNotePanel`; nothing here reads the DOM or
 * a context, so the two viewers cannot drift on the gate, the label or the
 * icon state.
 */
import type { GigNoteState } from '@/hooks/useGigNote';
import { gigNoteFailureKey } from '@/services/gigNoteFailures';
import { gigNoteTargetKey } from '@/services/gigNotesLogic';
import type { NoteFailureQuery } from '@/services/noteFailures';

/**
 * #296: the private tier is hidden, so the icon speaks only for the band
 * note. Whether this song HAS one is unknown until the setlist can answer,
 * and the icon must not claim either way — saying "Add a note" to a screen
 * reader for a song that has one is the lie the loading gate exists to stop.
 */
export type SetlistNoteState = 'unknown' | 'has' | 'none';

export function setlistNoteState(loading: boolean, hasNote: boolean): SetlistNoteState {
  return loading ? 'unknown' : hasNote ? 'has' : 'none';
}

/**
 * #603 reader gate: the control shows when the reader can edit (owns the
 * setlist) or a note exists. A reader with no note sees nothing, and outside
 * a setlist (no target) there is nothing the panel could show.
 */
export function setlistNoteAvailable(note: Pick<GigNoteState, 'target' | 'canEdit' | 'hasNote'>): boolean {
  return !!note.target && (note.canEdit || note.hasNote);
}

const LABEL_BASE: Record<SetlistNoteState, string> = {
  unknown: 'Notes about this song — loading',
  has: 'Notes about this song',
  none: 'Add a note about this song',
};

/**
 * The warning mark is decorative (`aria-hidden`), so the unsaved-text fact
 * lives in the accessible name — a screen reader should not disagree with
 * a red glyph sitting on the same menu row. Appended rather than
 * replacing: what the button DOES is unchanged, and "not saved" is a fact
 * about the note, not a different affordance.
 */
export function setlistNoteLabel(state: SetlistNoteState, warning: boolean): string {
  return warning ? `${LABEL_BASE[state]} — not saved` : LABEL_BASE[state];
}

/**
 * What the chrome outside the editor asks the failure registry (decision N3):
 * whether the band note is holding text the store REFUSED. Owner only — a
 * reader's chrome never warns about an owner's unsaved draft. The query
 * carries what the store holds NOW, which is what voids a hold whose world
 * has moved on (a bandmate wrote since).
 */
export function setlistNoteWarningQueries(note: GigNoteState): NoteFailureQuery[] {
  if (!note.canEdit || !note.target) return [];
  return [
    {
      key: gigNoteFailureKey(gigNoteTargetKey(note.target.setlistId, note.target.itemId) ?? ''),
      stored: note.note,
    },
  ];
}

/**
 * Paging to the next setlist song reuses the viewer, so an open note panel
 * would otherwise stay up showing the new song's note in an editor the user
 * opened for the previous one. The panel closes when this key changes: the
 * song's id or its title (the PDF viewer's original two deps, as one string).
 */
export function setlistNoteResetKey(songID: string | null | undefined, songTitle: string | null | undefined): string {
  return `${songID ?? ''}\u0000${songTitle ?? ''}`;
}
