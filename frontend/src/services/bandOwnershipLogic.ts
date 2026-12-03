import type { Group, GroupMember } from '../types/group';

export function isBandOwner(group: Pick<Group, 'ownerId'>, uid: string | null | undefined): boolean {
  return !!uid && !!group.ownerId && group.ownerId === uid;
}

export function memberBadge(
  group: Pick<Group, 'ownerId'>,
  member: Pick<GroupMember, 'userId' | 'role'>,
): 'owner' | 'admin' | null {
  if (isBandOwner(group, member.userId)) return 'owner';
  return member.role === 'admin' ? 'admin' : null;
}

export function leaveBlockedReason(
  group: Pick<Group, 'ownerId'>,
  members: GroupMember[],
  uid: string,
): string | null {
  if (!isBandOwner(group, uid)) return null;
  return members.length > 1
    ? 'Transfer ownership to another member before leaving.'
    : 'Delete the band instead — you are its only member.';
}

/**
 * Resolves which group id to treat as "active" given a profile's stored
 * lastUsedGroupId and the ids of groups the user actually belongs to.
 *
 * A stored id can be stale — it survives eviction from or disbanding of a
 * band on profiles the server-side clear (#442) never touched, including
 * cached profiles on devices from before that fix shipped. Never trust it
 * blindly: only honor it when it's still in the caller's list, otherwise
 * fall back to the first group, or null when there is none.
 */
export function resolveActiveGroupId(
  lastUsedGroupId: string | null | undefined,
  groupIds: string[],
): string | null {
  if (lastUsedGroupId && groupIds.includes(lastUsedGroupId)) return lastUsedGroupId;
  return groupIds[0] ?? null;
}
