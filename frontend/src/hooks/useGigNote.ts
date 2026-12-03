/**
 * useGigNote (#290) — the band note for the setlist item a viewer is showing.
 *
 * One live single-document subscription per open viewer, feeding both the note
 * surface and whatever chrome needs to know a note exists (the PDF viewer's
 * toolbar icon). Subscribing here rather than inside the note component is what
 * keeps those two from opening two listeners on the same document, and it is
 * why SetlistViewer — which already holds the live setlist for its rows — does
 * not use this hook at all.
 *
 * A single-document subscription rather than a lookup in `useSetlists()`, for
 * two reasons: that list query is capped at 30 groups and ordered by
 * `updatedAt`, so a setlist reached by direct link is not guaranteed to be in
 * it, and the list is deliberately empty under the e2e seam, which would make
 * this surface untestable.
 */
import { useAuth } from '@/contexts/AuthContext';
import { useSetlist } from '@/contexts/SetlistContext';
import {
  canEditGigNote,
  hasGigNote,
  resolveGigNote,
  resolveGigNoteTarget,
  type GigNoteTarget,
} from '@/services/gigNotesLogic';

export interface GigNoteState {
  /** Null whenever this song was not opened from a setlist — no target, no surface. */
  target: GigNoteTarget | null;
  /** The stored note, trimmed. '' when there is none, or while loading. */
  note: string;
  /**
   * Whether a note exists. Only meaningful once `loading` is false: before the
   * first snapshot this is false because we have not looked, which is not the
   * same as "there is none" and must not be presented as it.
   */
  hasNote: boolean;
  /** True only when the authenticated viewer owns the setlist. */
  canEdit: boolean;
  /** The setlist has not answered yet — withhold every affordance. */
  loading: boolean;
}

const NO_GIG_NOTE: GigNoteState = {
  target: null,
  note: '',
  hasNote: false,
  canEdit: false,
  loading: false,
};

export function useGigNote(
  setlistId: string | null | undefined,
  itemId: string | null | undefined
): GigNoteState {
  const target = resolveGigNoteTarget(setlistId, itemId);
  const { user } = useAuth();
  // Called unconditionally with a null id when there is no setlist — the
  // subscription hook treats that as "nothing to watch" and settles
  // immediately, so the rule of hooks costs nothing here.
  const { setlist, loading } = useSetlist(target?.setlistId ?? null);

  if (!target) return NO_GIG_NOTE;

  // useSetlist retains its previous snapshot during a target change, including
  // one render before loading turns true. That document cannot authorize or
  // supply content for this target, even when its item IDs happen to match.
  if (setlist && setlist.id !== target.setlistId) {
    return { target, note: '', hasNote: false, canEdit: false, loading: true };
  }

  const item = setlist?.items.find((i) => i.id === target.itemId);

  // The setlist was deleted, or this item is no longer on it. Report it the
  // way "no setlist" is reported: there is nothing to write to, so an editor
  // could only fail.
  if (!loading && !item) return NO_GIG_NOTE;

  return {
    target,
    note: resolveGigNote(item),
    hasNote: hasGigNote(item),
    canEdit: canEditGigNote(setlist, user?.uid),
    loading,
  };
}
