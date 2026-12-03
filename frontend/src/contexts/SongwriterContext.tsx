/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useStorage } from './StorageContext';
import { IS_E2E } from '@/e2e/seam';
import type { SongwriterDraft } from '@/types/songwriter';
import type { StoredDraft } from '@/storage/driveTypes';
import {
  subscribeToDrafts,
  createDraft as createDraftService,
  updateDraftContent as updateDraftContentService,
  deleteDraft as deleteDraftService,
} from '@/services/songwriterFirestoreService';
import { mergeDrafts, mergeDriveDrafts } from './songwriterDraftsLogic';
import { resolveDraftDestination, DraftCreationBlocked } from '@/storage/draftDestination';
import { parseHeaderFields } from '@/lib/chartParser';

interface SongwriterContextType {
  drafts: SongwriterDraft[];
  loading: boolean;
  createDraft: (content: string) => Promise<string>;
  /** Where a draft id lives: Drive for any id ever seen as Drive-backed,
   *  Firestore otherwise. #727: the editor asks this right after a lazy
   *  create, before the drafts list has caught up. */
  sourceOf: (id: string) => SongwriterDraft['source'];
  updateContent: (id: string, content: string) => Promise<void>;
  deleteDraft: (id: string) => Promise<void>;
  refreshDriveDrafts: () => Promise<void>;
  /** #481: one-shot move of a Firestore draft into Drive. Create first, delete second; a failed create leaves Firestore untouched. */
  moveDraftToDrive: (id: string) => Promise<MoveToDriveResult>;
}

/**
 * #484 review: `id` is always the new Drive draft's id once the create has
 * succeeded — the caller should switch to it either way. `duplicateLeftBehind`
 * is true when the Firestore delete that follows the create failed, so the
 * old copy is still sitting there; the caller must not report this as a
 * plain success (nor as a full failure — the move did partly work).
 */
export interface MoveToDriveResult { id: string; duplicateLeftBehind: boolean }

const SongwriterContext = createContext<SongwriterContextType | null>(null);

export function SongwriterProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid;
  const { store, mutate, version, status: storageStatus, prepareDraftStorage } = useStorage();
  const [fsDrafts, setFsDrafts] = useState<SongwriterDraft[]>([]);
  const [driveDrafts, setDriveDrafts] = useState<StoredDraft[]>([]);
  const [loading, setLoading] = useState(true);

  // Every id ever seen as Drive-backed, independent of what `driveDrafts`
  // currently holds. `sourceOf` must survive a transient 'error' status
  // (token refresh failed) where `driveDrafts` may have been emptied by an
  // earlier disconnect/reconnect cycle but the draft is still Drive's, not
  // Firestore's — routing an autosave to the wrong service on that gap would
  // either fail loudly (store null) or silently write to a Firestore doc
  // that was never created for this id.
  const driveIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!uid || IS_E2E) {
      setFsDrafts([]); // eslint-disable-line react-hooks/set-state-in-effect -- reset on logout / e2e
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsubscribe = subscribeToDrafts(uid, (newDrafts) => { setFsDrafts(newDrafts); setLoading(false); });
    return unsubscribe;
  }, [uid]);

  // Guards against an out-of-order resolution: a re-list that started before
  // a later one (e.g. Task 11 saving a different draft bumped `version`
  // again) must not clobber the newer refresh's result with a stale one.
  const refreshRequestRef = useRef(0);

  const refreshDriveDrafts = useCallback(async () => {
    // Bump the counter BEFORE the store-null early return: a slow listDrafts
    // from a previous (connected) render can still be in flight when the
    // user disconnects, and without this bump its resolution would land
    // after the return above and repopulate drafts post-disconnect.
    const requestId = ++refreshRequestRef.current;
    if (!store) {
      // Same reasoning as useCatalog's driveCharts: a transient 'error'
      // status (token refresh failed) must not wipe out the last-known Drive
      // drafts, only an explicit disconnect/unconfigured should.
      if (storageStatus === 'disconnected' || storageStatus === 'unconfigured') setDriveDrafts([]);
      return;
    }
    try {
      const fetched = await store.listDrafts();
      if (requestId !== refreshRequestRef.current) return; // superseded by a newer refresh
      fetched.forEach((d) => driveIdsRef.current.add(d.id));
      // Merge by recency rather than replace: a local optimistic patch
      // (createDraft/updateContent write directly, bypassing `version`)
      // can land while this fetch was in flight, and must win over the
      // now-stale snapshot the fetch started from.
      setDriveDrafts((prev) => mergeDriveDrafts(prev, fetched));
    } catch (err) {
      if (requestId !== refreshRequestRef.current) return; // superseded by a newer refresh
      console.error('Failed to list Drive drafts:', err);
    }
  }, [store, storageStatus]);

  useEffect(() => { void refreshDriveDrafts(); }, [refreshDriveDrafts, version]); // eslint-disable-line react-hooks/set-state-in-effect -- (re)list Drive drafts on connect/mutate

  const drafts = useMemo(() => mergeDrafts(fsDrafts, driveDrafts, uid ?? ''), [fsDrafts, driveDrafts, uid]);

  // Consult the ref of every id ever seen as Drive-backed, not the live
  // `driveDrafts` list — the list can be legitimately empty (never fetched
  // yet) or momentarily behind (see refreshDriveDrafts) while the id is
  // still Drive's, and routing on the live list would misclassify it as a
  // Firestore draft in that gap.
  // Stable identity (#727 review): the editor's save callbacks list it as a
  // dependency, and a fresh function every provider render would rebuild them
  // (and re-run the editor's unmount flush) on every drafts-list tick.
  const sourceOf = useCallback((id: string): SongwriterDraft['source'] =>
    driveIdsRef.current.has(id) ? 'drive' : 'firestore', []);

  const createDraft = async (content: string): Promise<string> => {
    if (!user) throw new Error('Must be signed in to create draft');
    const snapshot = await prepareDraftStorage();
    const decision = resolveDraftDestination({
      signedIn: snapshot.ownerId === user.uid,
      status: snapshot.status, remembered: snapshot.remembered,
      hasConnectedBefore: snapshot.hasConnectedBefore, driveAvailable: snapshot.store !== null,
    });
    if (decision.kind === 'cannot-create') throw new DraftCreationBlocked(decision.reason);
    if (decision.destination === 'drive') {
      // The captured store is the only destination for this operation. Failures
      // propagate; they must never route this draft into Firestore.
      const destination = snapshot.store!;
      // Bypass mutate(): a version bump would trigger a full listDrafts()
      // re-list just to pick up the one draft we already have in hand.
      // Patch it into local state directly instead.
      const created = await destination.createDraft(content);
      driveIdsRef.current.add(created.id);
      setDriveDrafts((prev) => [created, ...prev]);
      return created.id;
    }
    return createDraftService(user.uid, content);
  };

  const updateContent = async (id: string, content: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in to update draft');
    if (sourceOf(id) === 'drive') {
      if (!store) throw new Error('Storage is not connected');
      // Same reasoning as createDraft: skip mutate()'s version bump so an
      // idle debounced autosave doesn't refetch the whole Drive folder.
      await store.updateDraftContent(id, content);
      setDriveDrafts((prev) => prev.map((d) => d.id === id
        ? { ...d, content, title: parseHeaderFields(content).title || 'Untitled', updatedAt: new Date().toISOString() }
        : d));
      return;
    }
    await updateDraftContentService(id, content);
  };

  const deleteDraft = async (id: string): Promise<void> => {
    if (!user) throw new Error('Must be signed in to delete draft');
    if (sourceOf(id) === 'drive') {
      await mutate((s) => s.deleteDraft(id));
      setDriveDrafts((prev) => prev.filter((d) => d.id !== id));
      return;
    }
    await deleteDraftService(id);
  };

  // #484 smoke: a second tap (or double tap) on "Move to Drive" while the
  // first call is still in flight must not run store.createDraft again — it
  // did, producing two identical Drive files while the Firestore original
  // was deleted once. In-flight calls for the same id share one promise;
  // once it settles successfully the result is kept so a call that lands
  // after the Firestore listener has already dropped the source draft still
  // resolves instead of throwing "Draft not found".
  const inFlightMovesRef = useRef<Map<string, Promise<MoveToDriveResult>>>(new Map());
  const completedMovesRef = useRef<Map<string, MoveToDriveResult>>(new Map());

  const moveDraftToDrive = async (id: string): Promise<MoveToDriveResult> => {
    if (!user) throw new Error('Must be signed in to move a draft');
    if (!store) throw new Error('Storage is not connected');
    if (sourceOf(id) === 'drive') return { id, duplicateLeftBehind: false };

    const inFlight = inFlightMovesRef.current.get(id);
    if (inFlight) return inFlight;

    const completed = completedMovesRef.current.get(id);
    if (completed) return completed;

    const source = fsDrafts.find((d) => d.id === id);
    if (!source) throw new Error('Draft not found');

    const run = (async (): Promise<MoveToDriveResult> => {
      // Order matters: the Drive copy must exist before the Firestore one
      // goes. If createDraft throws we never reach the delete, and the user
      // still has the draft where it was.
      const created = await store.createDraft(source.content);
      driveIdsRef.current.add(created.id);
      setDriveDrafts((prev) => [created, ...prev]);
      // #484 review: the create succeeded — the Drive draft is real and the
      // caller should switch to it regardless of what happens next. If the
      // Firestore delete throws (permissions blip, transient network error)
      // the draft now exists in both places; report that distinctly instead
      // of letting the rejection propagate and read as "the move failed" —
      // which would be false, since the Drive copy is sitting there.
      try {
        await deleteDraftService(id);
        return { id: created.id, duplicateLeftBehind: false };
      } catch (err) {
        console.error('Drive draft created, but deleting the old MusicForge copy failed:', err);
        return { id: created.id, duplicateLeftBehind: true };
      }
    })();

    inFlightMovesRef.current.set(id, run);
    try {
      const result = await run;
      completedMovesRef.current.set(id, result);
      return result;
    } finally {
      inFlightMovesRef.current.delete(id);
    }
  };

  return (
    <SongwriterContext.Provider value={{ drafts, loading, createDraft, sourceOf, updateContent, deleteDraft, refreshDriveDrafts, moveDraftToDrive }}>
      {children}
    </SongwriterContext.Provider>
  );
}

export function useSongwriter() {
  const context = useContext(SongwriterContext);
  if (!context) throw new Error('useSongwriter must be used within a SongwriterProvider');
  return context;
}
