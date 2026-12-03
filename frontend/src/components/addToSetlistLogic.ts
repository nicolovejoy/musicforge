/**
 * Add to Setlist modal decisions (#548), pure so they test without React or
 * Firebase.
 */
import type { Setlist } from '@/types/setlist';

/** What `onAdded` reports: the setlist the song landed in. */
export type AddedSetlist = Pick<Setlist, 'id' | 'name'>;

/**
 * The setlist to report after a successful add. A setlist the modal just
 * wrote (inline create, Copy to add) is not in the `setlists` snapshot yet —
 * the subscription delivers it later — so its id + name pass straight
 * through. Anything else is looked up in the snapshot; `null` when it is in
 * neither, and the caller skips `onAdded`.
 */
export function resolveAddedSetlist(
  setlistId: string,
  setlists: readonly Setlist[],
  justCreated?: AddedSetlist,
): AddedSetlist | null {
  if (justCreated && justCreated.id === setlistId) return justCreated;
  const found = setlists.find(s => s.id === setlistId);
  return found ? { id: found.id, name: found.name } : null;
}

