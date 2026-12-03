/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useUserProfile } from './UserProfileContext';
import { IS_E2E } from '@/e2e/seam';
import { e2eSeededGroups } from '@/e2e/groupsFixture';
import type { Group, GroupMember } from '@/types/group';
import {
  getUserGroups,
  createGroup as createGroupService,
  joinGroup as joinGroupService,
  leaveGroup as leaveGroupService,
  getGroupMembers,
  setLastUsedGroup as setLastUsedGroupService,
} from '@/services/groupService';
import { bandApi, type BandUnsharePreview } from '@/services/bandApi';
import { withTimeoutRefetch } from '@/services/bandApiLogic';

interface GroupsContextType {
  groups: Group[];
  /** True while a load is in flight and nothing has been loaded for the
   *  current user yet (the first load, or a switch of account). */
  loading: boolean;
  /** #818: true while a load is in flight for a user whose list is already
   *  loaded (a refetch after a create, join, leave, disband, evict or
   *  transfer). `groups` keeps the previous answer the whole time, so a
   *  consumer keeps rendering it rather than a loading or empty state. */
  refreshing: boolean;
  /** True once a groups snapshot has actually resolved for the current user.
   *  `groups.length === 0` cannot answer "does this user have bands" on its
   *  own — the array is empty for the whole first-sync window too (#334). */
  loaded: boolean;
  error: string | null;
  createGroup: (name: string) => Promise<Group>;
  joinGroup: (code: string) => Promise<Group>;
  leaveGroup: (groupId: string) => Promise<void>;
  disbandGroup: (groupId: string) => Promise<{ membersRemoved: number; setlistsDeleted: number }>;
  evictMember: (groupId: string, uid: string) => Promise<void>;
  transferOwnership: (groupId: string, toUid: string) => Promise<void>;
  getMembers: (groupId: string) => Promise<GroupMember[]>;
  getUnsharePreview: (groupId: string) => Promise<BandUnsharePreview>;
  setLastUsedGroup: (groupId: string) => Promise<void>;
  refreshGroups: () => Promise<void>;
}

const GroupsContext = createContext<GroupsContextType | null>(null);

export function GroupsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { profile } = useUserProfile();
  const [groups, setGroups] = useState<Group[]>([]);
  const [fetching, setFetching] = useState(true);
  const [loadedForUid, setLoadedForUid] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  // Whose groups the array currently describes, rather than a bare flag: a
  // refresh (a `profile.groups` change, a join, a leave) keeps the previous
  // answer valid, but a different account invalidates it in the same render
  // that swaps the user — no window where one account's emptiness is read
  // as another's. A failed read never claims an answer.
  const loaded = loadedForUid === (user?.uid ?? null);
  // One in-flight flag, read two ways: `loading` until this user has an
  // answer, `refreshing` once they have one (#818). Deriving both from
  // `loaded` means an account switch never reads as a refresh of the old
  // account's list: `loaded` is false from the render that swaps the user,
  // and the fetch the effect starts is then a load.
  const loading = fetching && !loaded;
  const refreshing = fetching && loaded;

  const loadGroups = useCallback(async () => {
    if (!user || IS_E2E) {
      setGroups(user && IS_E2E ? e2eSeededGroups() : []);
      setError(null);
      setFetching(false);
      setLoadedForUid(user?.uid ?? null);
      return;
    }

    try {
      setFetching(true);
      setError(null);
      const { groups: userGroups, failedIds } = await getUserGroups(user.uid);

      if (failedIds.length > 0 && userGroups.length === 0) {
        // Every group read failed, so `[]` is not an answer — claiming one here
        // would make a user who has bands read as band-less, which is the #334
        // class of bug `loaded` exists to prevent. Also leave `groups` alone:
        // whatever was already on screen (from a prior successful load) must
        // survive a failed refresh rather than being cleared to a false
        // empty state (B14 review).
        console.error('Failed to load any group:', failedIds);
        setError('Failed to load bands');
      } else {
        setGroups(userGroups);
        setLoadedForUid(user.uid);
        // A partial answer is still an answer: show the groups that loaded and
        // say the rest are missing, rather than discarding all of them (B14).
        setError(
          failedIds.length > 0
            ? `Some bands couldn't be loaded. ${userGroups.length} of ${
                userGroups.length + failedIds.length
              } are shown.`
            : null
        );
      }
    } catch (err) {
      console.error('Failed to load groups:', err);
      setError('Failed to load bands');
    } finally {
      setFetching(false);
    }
  }, [user]);

  // Load groups when user or profile changes
  useEffect(() => {
    loadGroups();
  }, [loadGroups, profile?.groups]);

  const createGroup = async (name: string): Promise<Group> => {
    if (!user) throw new Error('Must be signed in to create band');

    const group = await createGroupService(name);
    // Refresh groups list
    await loadGroups();
    return group;
  };

  const joinGroup = async (code: string): Promise<Group> => {
    if (!user) throw new Error('Must be signed in to join band');

    const group = await joinGroupService(code, user.uid);
    // Refresh groups list
    await loadGroups();
    return group;
  };

  const leaveGroup = async (groupId: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in to leave band');

    await leaveGroupService(groupId);
    // Refresh groups list
    await loadGroups();
  };

  const disbandGroup = async (
    groupId: string
  ): Promise<{ membersRemoved: number; setlistsDeleted: number }> => {
    if (!user) throw new Error('Must be signed in to delete band');

    // #822: a timeout refetches too — the backend may have deleted the band.
    const result = await withTimeoutRefetch(() => bandApi.disband(groupId), loadGroups);
    // #818: resolve as soon as the band is gone on the backend, so the
    // confirmation dialog that awaits this closes and the list is on screen,
    // under its "Updating…" line, for the refetch. loadGroups never rejects
    // (it catches into `error`), so nothing is lost by not awaiting it.
    void loadGroups();
    return result;
  };

  const evictMember = async (groupId: string, uid: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in to remove a member');

    await withTimeoutRefetch(() => bandApi.evict(groupId, uid), loadGroups);
    // Refresh groups list
    await loadGroups();
  };

  const transferOwnership = async (groupId: string, toUid: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in to transfer ownership');

    await withTimeoutRefetch(() => bandApi.transfer(groupId, toUid), loadGroups);
    // Refresh groups list
    await loadGroups();
  };

  const getMembers = async (groupId: string): Promise<GroupMember[]> => {
    return getGroupMembers(groupId);
  };

  const getUnsharePreview = async (groupId: string): Promise<BandUnsharePreview> => {
    if (!user) throw new Error('Must be signed in to delete a band');
    return bandApi.unsharePreview(groupId);
  };

  const setLastUsedGroup = async (groupId: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in');
    await setLastUsedGroupService(user.uid, groupId);
  };

  return (
    <GroupsContext.Provider
      value={{
        groups,
        loading,
        refreshing,
        loaded,
        error,
        createGroup,
        joinGroup,
        leaveGroup,
        disbandGroup,
        evictMember,
        transferOwnership,
        getMembers,
        getUnsharePreview,
        setLastUsedGroup,
        refreshGroups: loadGroups,
      }}
    >
      {children}
    </GroupsContext.Provider>
  );
}

export function useGroups() {
  const context = useContext(GroupsContext);
  if (!context) {
    throw new Error('useGroups must be used within a GroupsProvider');
  }
  return context;
}
