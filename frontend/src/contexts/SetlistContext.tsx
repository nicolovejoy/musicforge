/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useUserProfile } from './UserProfileContext';
import { IS_E2E } from '@/e2e/seam';
import { e2eSeededSetlists } from '@/e2e/setlistsFixture';
import { E2E_SETLIST_LONG_ID, E2E_SETLIST_ROW_LAYOUT, e2eLongSetlist, E2E_SETLIST_ROW_LAYOUT_ID } from '@/e2e/setlistRowLayoutFixture';
import { e2eNoteSetlist, e2eUpdateItemNotes, isE2eNoteSetlist, subscribeE2eNoteSetlists } from '@/e2e/setlistNoteFixture';
import type { Setlist, SetlistItem, AddSetlistItemInput } from '@/types/setlist';
import type { ImportedSetlistItem } from '@/utils/setlistInterchange';
import {
  type RenditionPatch,
  subscribeToSetlists,
  subscribeToSetlist,
  createSetlist as createSetlistService,
  updateSetlist as updateSetlistService,
  deleteSetlist as deleteSetlistService,
  addItem as addItemService,
  removeItem as removeItemService,
  reorderItems as reorderItemsService,
  updateItem as updateItemService,
  updateItemNotes as updateItemNotesService,
  copySetlist as copySetlistService,
  importSetlist as importSetlistService,
} from '@/services/setlistFirestoreService';
import type { SetlistSubscriptionSlice } from '@/services/setlistSubscriptionLogic';
import { copiedSetlistName } from '@/utils/setlistNaming';

interface SetlistContextType {
  setlists: Setlist[];
  loading: boolean;
  /**
   * Set when one of the three setlist listeners errors (review item 2) —
   * `setlists` is then a PARTIAL list (the failed slice counts as empty), and
   * a caller should say so rather than present it as everything. `onSnapshot`
   * errors are terminal, so later emissions from the healthy listeners do NOT
   * clear it; only a fresh subscription (sign-in change, groups change) does.
   */
  subscriptionError: string | null;
  createSetlist: (name: string, groupId?: string) => Promise<string>;
  /** A personal setlist that starts with `items`, in ONE write (#943, Browse's
   *  "New setlist from these N songs"). A create, not an item write on an
   *  existing document, so it does not go through `mutateItems`. */
  createSetlistFromItems: (name: string, items: SetlistItem[]) => Promise<string>;
  /** Rename only. `items` is deliberately NOT reachable from here (#294): every
   *  item write goes through the transactional `mutateItems` chokepoint in
   *  setlistFirestoreService, and a whole-array setter next to it is an invitation
   *  to reintroduce the clobber. */
  updateSetlist: (id: string, data: Pick<Setlist, 'name'>) => Promise<void>;
  deleteSetlist: (id: string) => Promise<void>;
  addItem: (setlistId: string, input: AddSetlistItemInput) => Promise<void>;
  removeItem: (setlistId: string, itemId: string) => Promise<void>;
  reorderItems: (setlistId: string, items: SetlistItem[]) => Promise<void>;
  updateItem: (setlistId: string, itemId: string, patch: RenditionPatch) => Promise<void>;
  /** Band gig note on one setlist item (#290). `null` clears it. */
  updateItemNotes: (setlistId: string, itemId: string, notes: string | null) => Promise<void>;
  duplicateSetlist: (sourceId: string) => Promise<string>;
  importSetlist: (name: string, items: ImportedSetlistItem[], groupId?: string) => Promise<string>;
}

const SetlistContext = createContext<SetlistContextType | null>(null);

export function SetlistProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { profile, loading: profileLoading } = useUserProfile();

  const [setlists, setSetlists] = useState<Setlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [subscriptionError, setSubscriptionError] = useState<string | null>(null);

  // Stable string for dependency comparison (arrays don't compare by value) —
  // a profile write that doesn't touch `groups` (display name, a toggle, any
  // of the many unrelated prefs on the same doc) must not re-open the
  // subscription. `userGroupIds` is derived FROM the key (review item 8):
  // deriving it from `profile.groups` directly and putting both the array and
  // the key in the effect's deps defeated the key entirely, since Firestore
  // hands back a fresh array identity on every snapshot regardless of
  // content — every profile write re-subscribed anyway.
  const userGroupIdsKey = profile?.groups?.slice().sort().join(',') ?? '';
  const userGroupIds = useMemo<string[]>(
    () => (userGroupIdsKey === '' ? [] : userGroupIdsKey.split(',')),
    [userGroupIdsKey]
  );

  useEffect(() => {
    if (!user || IS_E2E) {
      setSetlists(user && IS_E2E ? e2eSeededSetlists(user.uid) : []); // eslint-disable-line react-hooks/set-state-in-effect -- reset on logout / e2e seed
      setLoading(false);
      setSubscriptionError(null);
      return;
    }

    // Groups aren't known yet — wait rather than opening a subscription with
    // none and immediately re-opening it once the profile arrives.
    if (profileLoading) {
      setLoading(true);
      return;
    }

    setLoading(true);
    setSubscriptionError(null);
    // #560: owned + shared-with-me, merged in the service. The groups are only
    // one of the share kinds now, not the whole query.
    const unsubscribe = subscribeToSetlists(
      (newSetlists) => {
        setSetlists(newSetlists);
        setLoading(false);
      },
      user.uid,
      userGroupIds,
      (err, slice: SetlistSubscriptionSlice) => {
        // Review item 2: one listener erroring must not spin forever. The
        // merger already marks that slice delivered-empty and the callback
        // above still fires; this unblocks `loading` and surfaces the failure
        // as `subscriptionError` so the list can say it is partial.
        console.error(`[SetlistContext] setlist subscription failed (${slice}):`, err);
        setSubscriptionError("Some setlists couldn't be loaded. Reload to try again.");
        setLoading(false);
      }
    );

    return unsubscribe;
  }, [user, profileLoading, userGroupIdsKey, userGroupIds]);

  const createSetlist = async (name: string, groupId?: string): Promise<string> => {
    if (!user) throw new Error('Must be signed in to create setlist');
    return createSetlistService(name, user.uid, groupId);
  };

  const createSetlistFromItems = async (name: string, items: SetlistItem[]): Promise<string> => {
    if (!user) throw new Error('Must be signed in to create setlist');
    return createSetlistService(name, user.uid, undefined, { items });
  };

  const updateSetlist = async (id: string, data: Pick<Setlist, 'name'>) => {
    if (!user) throw new Error('Must be signed in to update setlist');
    await updateSetlistService(id, data);
  };

  const deleteSetlist = async (id: string) => {
    if (!user) throw new Error('Must be signed in to delete setlist');
    await deleteSetlistService(id);
  };

  const addItem = async (setlistId: string, input: AddSetlistItemInput) => {
    if (!user) throw new Error('Must be signed in to add item');
    await addItemService(setlistId, input);
  };

  const removeItem = async (setlistId: string, itemId: string) => {
    if (!user) throw new Error('Must be signed in to remove item');
    await removeItemService(setlistId, itemId);
  };

  const reorderItems = async (setlistId: string, items: SetlistItem[]) => {
    if (!user) throw new Error('Must be signed in to reorder items');
    await reorderItemsService(setlistId, items);
  };

  const updateItem = async (
    setlistId: string,
    itemId: string,
    patch: RenditionPatch
  ) => {
    if (!user) throw new Error('Must be signed in to update item');
    await updateItemService(setlistId, itemId, patch);
  };

  /**
   * The band gig note (#290). Rejects rather than swallowing: the GigNote
   * editor autosaves, so a failure has to reach the surface holding the typed
   * text — which is the only copy of it — or the reader loses a sentence with
   * no signal at all.
   */
  const updateItemNotes = async (setlistId: string, itemId: string, notes: string | null) => {
    if (!user) throw new Error('Must be signed in to update a gig note');
    // #742 e2e: the note fixtures are an in-memory document (compile-stripped).
    if (IS_E2E && isE2eNoteSetlist(setlistId)) { e2eUpdateItemNotes(setlistId, itemId, notes); return; }
    await updateItemNotesService(setlistId, itemId, notes);
  };

  const importSetlist = async (name: string, items: ImportedSetlistItem[], groupId?: string): Promise<string> => {
    if (!user) throw new Error('Must be signed in to import setlist');
    return importSetlistService(name, user.uid, items, groupId);
  };

  const duplicateSetlist = async (sourceId: string): Promise<string> => {
    if (!user) throw new Error('Must be signed in to duplicate setlist');
    const source = setlists.find(s => s.id === sourceId);
    const newName = copiedSetlistName(source?.name);
    return copySetlistService(sourceId, newName, user.uid);
  };

  return (
    <SetlistContext.Provider
      value={{
        setlists,
        loading,
        subscriptionError,
        createSetlist,
        createSetlistFromItems,
        updateSetlist,
        deleteSetlist,
        addItem,
        removeItem,
        reorderItems,
        updateItem,
        updateItemNotes,
        duplicateSetlist,
        importSetlist,
      }}
    >
      {children}
    </SetlistContext.Provider>
  );
}

export function useSetlists() {
  const context = useContext(SetlistContext);
  if (!context) {
    throw new Error('useSetlists must be used within a SetlistProvider');
  }
  return context;
}

// Hook for subscribing to a single setlist with real-time updates
export function useSetlist(id: string | null) {
  const [setlist, setSetlist] = useState<Setlist | null>(null);
  const [loading, setLoading] = useState(true);

  // #742 e2e: the mutable note fixtures, read through a subscription so a
  // write made in the viewer is seen by every reader of the document. A
  // no-op subscription for any other id (and in every real build).
  const e2eNote = useSyncExternalStore(
    IS_E2E ? subscribeE2eNoteSetlists : noopSubscribe,
    () => (IS_E2E ? e2eNoteSetlist(id) : null),
  );

  useEffect(() => {
    if (IS_E2E && (id === E2E_SETLIST_ROW_LAYOUT_ID || id === E2E_SETLIST_LONG_ID || isE2eNoteSetlist(id))) return;
    if (!id) {
      setSetlist(null); // eslint-disable-line react-hooks/set-state-in-effect -- reset when no id
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubscribe = subscribeToSetlist(id, (newSetlist) => {
      setSetlist(newSetlist);
      setLoading(false);
    });

    return unsubscribe;
  }, [id]);

  if (IS_E2E && id === E2E_SETLIST_ROW_LAYOUT_ID) {
    return { setlist: E2E_SETLIST_ROW_LAYOUT, loading: false };
  }
  if (IS_E2E && id === E2E_SETLIST_LONG_ID) {
    return { setlist: e2eLongSetlist(), loading: false };
  }
  if (IS_E2E && e2eNote) {
    return { setlist: e2eNote, loading: false };
  }

  return { setlist, loading };
}

const noopSubscribe = () => () => {};
