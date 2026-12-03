import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  Group,
  GroupData,
  GroupMember,
  GroupMemberData,
} from '@/types/group';
import { runWithLookupRetry } from './groupLookupLogic';
import { bandApi, bandJsonToGroup } from './bandApi';
import { isTimeout } from './fetchWithTimeout';
import { withLookupTimeout } from './groupLookupLogic';
import {
  GROUP_JOIN_CONFIRM_TIMEOUT_MS,
  JoinUnconfirmedError,
  confirmMembership,
} from './groupJoinLogic';

const GROUPS_COLLECTION = 'groups';
const MEMBERS_SUBCOLLECTION = 'members';

// Exported so callers (e.g. JoinBandModal) can treat "already joined" as a
// no-op success rather than an error — matches #252's join-link semantics.
// The constant lives in bandApi.ts now (join/lookup moved server-side, #429);
// re-exported here so every existing importer keeps working unchanged.
export { ALREADY_MEMBER_ERROR } from './bandApi';

// --- Converters ---

function toGroup(id: string, data: GroupData): Group {
  return {
    id,
    name: data.name,
    code: data.code,
    createdAt: data.createdAt?.toDate?.() || new Date(),
    updatedAt: data.updatedAt?.toDate?.() || new Date(),
    ...(data.ownerId && { ownerId: data.ownerId }),
  };
}

function toGroupMember(userId: string, data: GroupMemberData): GroupMember {
  return {
    userId,
    role: data.role,
    joinedAt: data.joinedAt?.toDate?.() || new Date(),
  };
}

// --- Group CRUD ---

export async function createGroup(name: string): Promise<Group> {
  return bandJsonToGroup(await bandApi.create(name));
}

export async function getGroup(groupId: string): Promise<Group | null> {
  const docRef = doc(db, GROUPS_COLLECTION, groupId);
  const docSnap = await getDoc(docRef);

  if (!docSnap.exists()) {
    return null;
  }

  return toGroup(docSnap.id, docSnap.data() as GroupData);
}

async function fetchGroupByCode(code: string): Promise<Group | null> {
  const b = await bandApi.lookup(code);
  return b ? bandJsonToGroup(b) : null;
}

/**
 * Resolve a band from its join code. `null` means the code answered and there
 * is no such band; a `GroupLookupFailedError` means the lookup never answered
 * and is worth retrying — see groupLookupLogic.ts for why the bare `getDocs`
 * had to be bounded.
 */
export async function getGroupByCode(code: string): Promise<Group | null> {
  return runWithLookupRetry(() => fetchGroupByCode(code));
}

export function subscribeToGroup(
  groupId: string,
  callback: (group: Group | null) => void
): Unsubscribe {
  const docRef = doc(db, GROUPS_COLLECTION, groupId);

  return onSnapshot(docRef, (docSnap) => {
    if (!docSnap.exists()) {
      callback(null);
      return;
    }
    callback(toGroup(docSnap.id, docSnap.data() as GroupData));
  });
}

// --- Membership ---

export async function getGroupMembers(groupId: string): Promise<GroupMember[]> {
  const membersRef = collection(db, GROUPS_COLLECTION, groupId, MEMBERS_SUBCOLLECTION);
  const snapshot = await getDocs(membersRef);

  return snapshot.docs.map((doc) =>
    toGroupMember(doc.id, doc.data() as GroupMemberData)
  );
}

export function subscribeToGroupMembers(
  groupId: string,
  callback: (members: GroupMember[]) => void
): Unsubscribe {
  const membersRef = collection(db, GROUPS_COLLECTION, groupId, MEMBERS_SUBCOLLECTION);

  return onSnapshot(membersRef, (snapshot) => {
    const members = snapshot.docs.map((doc) =>
      toGroupMember(doc.id, doc.data() as GroupMemberData)
    );
    // Sort by joinedAt (most senior first)
    members.sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
    callback(members);
  });
}

/**
 * The join POST is bounded (#339). A timeout says nothing about whether the
 * server finished, so ask: re-resolve the group id from the code (the join
 * never returned it), then read the caller's own member doc — the rules allow
 * that read. Only an existing doc counts as joined; an absent doc or a failed
 * check throws JoinUnconfirmedError, and a retry is safe (409 already-member).
 */
async function recoverTimedOutJoin(code: string, uid: string): Promise<Group> {
  let group: Group | null;
  try {
    const band = await withLookupTimeout(() => bandApi.lookup(code), GROUP_JOIN_CONFIRM_TIMEOUT_MS);
    group = band ? bandJsonToGroup(band) : null;
  } catch {
    throw new JoinUnconfirmedError('unknown');
  }
  if (!group) throw new JoinUnconfirmedError('unknown');
  const groupId = group.id;
  const state = await confirmMembership(async () =>
    (await getDoc(doc(db, GROUPS_COLLECTION, groupId, MEMBERS_SUBCOLLECTION, uid))).exists()
  );
  if (state !== 'joined') throw new JoinUnconfirmedError(state);
  return group;
}

export async function joinGroup(code: string, uid: string): Promise<Group> {
  // Server-granted membership (#429): the backend verifies the code and writes
  // the member doc, the profile's groups[] and the audit entry. The client
  // asserts nothing about its own authority.
  try {
    return bandJsonToGroup(await bandApi.join(code));
  } catch (err) {
    if (!isTimeout(err)) throw err;
    return recoverTimedOutJoin(code, uid);
  }
}

export async function leaveGroup(groupId: string): Promise<void> {
  await bandApi.leave(groupId);
}


// TODO: Implement removeMember when needed
// export async function removeMember(
//   groupId: string,
//   targetUserId: string,
//   actorId: string
// ): Promise<void> {
//   // Placeholder for admin remove functionality
// }

// --- User's Groups ---

export interface UserGroupsResult {
  /** Every group that actually read back. */
  groups: Group[];
  /**
   * Ids the profile points at whose read was denied or failed. Distinct from a
   * group that simply no longer exists, which reads back as `null` and is not a
   * failure — there is nothing to show and nothing went wrong.
   */
  failedIds: string[];
  /**
   * The rejection each `failedIds` entry produced, in the same order — so a
   * caller can say *why* a group is missing, not just which one (B14 review:
   * the reason used to be discarded entirely, and nothing logged it).
   */
  failures: unknown[];
}

/** `code: message`, or whatever we can salvage from a non-Error rejection. */
function describeFailure(reason: unknown): string {
  const code = reason && typeof reason === 'object' && 'code' in reason
    ? String((reason as { code?: unknown }).code)
    : undefined;
  const message = reason instanceof Error ? reason.message : undefined;
  if (code && message) return `${code}: ${message}`;
  return code ?? message ?? String(reason);
}

/**
 * Read the groups a user's profile points at, per group and settled.
 *
 * Settled rather than `Promise.all` (B14): once #429 step 5 closes group reads
 * to members-only, one stale `users/{uid}.groups` pointer — a group the user
 * was evicted from, or one that was deleted — rejects, and under `Promise.all`
 * that single rejection discards every healthy group too. The caller then shows
 * no groups at all, so Share offers no targets and the user looks band-less.
 * The failing pointer is data to repair (Query B at merge-day step 6); it must
 * not be able to take the working groups down with it.
 */
export async function getUserGroups(userId: string): Promise<UserGroupsResult> {
  const empty: UserGroupsResult = { groups: [], failedIds: [], failures: [] };

  const userRef = doc(db, 'users', userId);
  const userSnap = await getDoc(userRef);

  if (!userSnap.exists()) {
    return empty;
  }

  const groupIds = userSnap.data().groups as string[] | undefined;
  if (!groupIds || groupIds.length === 0) {
    return empty;
  }

  // A duplicated pointer would otherwise read the same group twice and list it
  // twice — same reason #581 deduped its ids.
  const uniqueIds = Array.from(new Set(groupIds));
  const results = await Promise.allSettled(uniqueIds.map((id) => getGroup(id)));

  const groups: Group[] = [];
  const failedIds: string[] = [];
  const failures: unknown[] = [];

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      failedIds.push(uniqueIds[index]);
      failures.push(result.reason);
      return;
    }
    if (result.value !== null) {
      groups.push(result.value);
    }
  });

  if (failedIds.length > 0) {
    console.error(
      '[groupService] getUserGroups: failed to read',
      failedIds.map((id, i) => `${id} (${describeFailure(failures[i])})`).join(', ')
    );
  }

  return { groups, failedIds, failures };
}

export async function setLastUsedGroup(
  userId: string,
  groupId: string
): Promise<void> {
  const userRef = doc(db, 'users', userId);
  await updateDoc(userRef, {
    lastUsedGroupId: groupId,
    updatedAt: serverTimestamp(),
  });
}
