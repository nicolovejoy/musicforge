import type { GroupMember } from '@/types/group';
import { isBookBound, type Setlist } from '@/types/setlist';

export function isSetlistOwner(setlist: { ownerId?: string }, uid: string | null | undefined): boolean {
  return Boolean(uid) && setlist.ownerId === uid;
}

export function addToSetlistPermissions(
  setlist: Pick<Setlist, 'ownerId' | 'sourceBook'> & Partial<Pick<Setlist, 'shares'>>,
  uid: string | null | undefined,
): { bookBound: boolean; canAddDirectly: boolean; canCopyToAdd: boolean } {
  const bookBound = isBookBound(setlist);
  if (!uid || bookBound) {
    return { bookBound, canAddDirectly: false, canCopyToAdd: false };
  }
  const owner = isSetlistOwner(setlist, uid);
  return { bookBound, canAddDirectly: owner, canCopyToAdd: !owner };
}

/** How an Add to Setlist row behaves. `update` rewrites the item the chart was
 *  opened from (owned, non-book setlist only, and only while that item is
 *  still in the setlist: a deleted item falls back to `add`, so the tap is not
 *  a silent no-op write); `copy` needs two taps. */
export function addToSetlistRowMode(
  setlist: Pick<Setlist, 'id' | 'ownerId' | 'sourceBook'> & Partial<Pick<Setlist, 'shares' | 'items'>>,
  uid: string | null | undefined,
  currentSetlist: { setlistId: string; itemId: string } | null | undefined,
): 'add' | 'update' | 'copy' | 'book' {
  const { bookBound, canAddDirectly, canCopyToAdd } = addToSetlistPermissions(setlist, uid);
  if (bookBound) return 'book';
  if (canAddDirectly) {
    const isCurrent = currentSetlist?.setlistId === setlist.id;
    const itemGone = setlist.items !== undefined && !setlist.items.some((item) => item.id === currentSetlist?.itemId);
    return isCurrent && !itemGone ? 'update' : 'add';
  }
  return canCopyToAdd ? 'copy' : 'book';
}

/** Prefer the matching live document over the route's one-shot snapshot. */
export function setlistViewerOwnership(
  route: Pick<Setlist, 'id' | 'ownerId'>,
  live: Pick<Setlist, 'id' | 'ownerId'> | null,
  uid: string | null | undefined,
): { ownerId: string; isOwner: boolean } {
  const current = live?.id === route.id ? live : route;
  return { ownerId: current.ownerId, isOwner: isSetlistOwner(current, uid) };
}

export function partitionSetlists(setlists: Setlist[], uid: string): { mine: Setlist[]; shared: Setlist[] } {
  return setlists.reduce<{ mine: Setlist[]; shared: Setlist[] }>((result, setlist) => {
    (isSetlistOwner(setlist, uid) ? result.mine : result.shared).push(setlist);
    return result;
  }, { mine: [], shared: [] });
}

export function firstSharedGroup(setlist: Pick<Setlist, 'shares'>): string | null {
  return setlist.shares?.find((share) => share.kind === 'group')?.id ?? null;
}

export function transferTargets(members: GroupMember[], ownerId: string): GroupMember[] {
  return members.filter((member) => member.userId !== ownerId);
}
